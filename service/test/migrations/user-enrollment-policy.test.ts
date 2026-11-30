import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { Db, Document, ObjectId, WithId } from 'mongodb'
import * as mongoTest from '../mongo.test'
import * as migration from '../../lib/migrations/033-user-enrollment-policy'

const collectionName = 'authenticationconfigurations'

describe('user enrollment policy migration', function() {

  before(mongoTest.mongoTestBeforeAllHook())

  let db: Db
  before(function() {
    db = this.mongo?.conn.db! as unknown as Db
  })

  after(mongoTest.mongoTestAfterAllHook())

  function migrateWith(migrationFn: (this: any, done: (err?: any) => void) => void): () => Promise<void> {
    return () => new Promise((resolve, reject) => {
      const done = (err?: any) => err ? reject(err) : resolve()
      migrationFn.call({ db, log: () => {} }, done)
    })
  }
  const migrateUp = migrateWith(migration.up)
  const migrateDown = migrateWith(migration.down)

  let userRoleId: ObjectId

  beforeEach(async function() {
    const roles = db.collection('roles')
    await roles.insertOne({ name: 'ADMIN_ROLE', permissions: [] })
    userRoleId = (await roles.insertOne({ name: 'USER_ROLE', permissions: [] })).insertedId
    await roles.insertOne({ name: 'EVENT_MANAGER_ROLE', permissions: [] })
  })

  afterEach(async function() {
    await Promise.all([
      db.collection(collectionName).deleteMany({}),
      db.collection('roles').deleteMany({}),
    ])
  })

  async function insertAuthConfigs(...docs: Document[]): Promise<ObjectId[]> {
    const docsWithIds = docs.map(doc => ({ _id: new ObjectId(), enabled: true, ...doc }))
    await db.collection(collectionName).insertMany(docsWithIds)
    return docsWithIds.map(x => x._id)
  }

  async function findAuthConfig(_id: ObjectId): Promise<WithId<Document>> {
    const doc = await db.collection(collectionName).findOne({ _id })
    expect(doc).to.not.be.null
    return doc!
  }

  it('has a migration id', function() {
    expect(migration.id).to.equal('user-enrollment-policy')
  })

  describe('migrate up', function() {

    it('moves enrollment settings to the user enrollment policy', async function() {

      const teamIds = [ new ObjectId(), new ObjectId() ]
      const [ localId, oidcId ] = await insertAuthConfigs(
        {
          name: 'local',
          type: 'local',
          title: 'Mage Username/Password',
          settings: {
            usersReqAdmin: { enabled: true },
            devicesReqAdmin: { enabled: true },
            newUserTeams: [],
            newUserEvents: [],
            accountLock: { enabled: false },
          }
        },
        {
          name: 'google',
          type: 'openidconnect',
          title: 'Google',
          settings: {
            clientID: 'abc123',
            scope: [ 'openid', 'profile' ],
            usersReqAdmin: { enabled: false },
            devicesReqAdmin: { enabled: false },
            newUserTeams: teamIds.map(x => x.toHexString()),
            newUserEvents: [ 3, 5 ],
          }
        },
      )

      await migrateUp()

      const local = await findAuthConfig(localId)
      expect(local.userEnrollmentPolicy).to.deep.equal({
        accountApprovalRequired: true,
        assignRole: userRoleId,
        assignToTeams: [],
        assignToEvents: [],
      })
      expect(local.settings).to.deep.equal({
        devicesReqAdmin: { enabled: true },
        accountLock: { enabled: false },
      })
      const oidc = await findAuthConfig(oidcId)
      expect(oidc.userEnrollmentPolicy).to.deep.equal({
        accountApprovalRequired: false,
        assignRole: userRoleId,
        assignToTeams: teamIds,
        assignToEvents: [ 3, 5 ],
      })
      expect(oidc.settings).to.deep.equal({
        clientID: 'abc123',
        scope: [ 'openid', 'profile' ],
        devicesReqAdmin: { enabled: false },
      })
    })

    it('does not modify other properties', async function() {

      const icon = Buffer.from('icon')
      const [ _id ] = await insertAuthConfigs({
        name: 'corporate',
        type: 'ldap',
        title: 'Corporate',
        textColor: '#000000',
        buttonColor: '#ffffff',
        icon,
        enabled: false,
        settings: { usersReqAdmin: { enabled: false } },
      })
      const before = await findAuthConfig(_id)

      await migrateUp()

      const after = await findAuthConfig(_id)
      const { userEnrollmentPolicy, settings, ...afterOther } = after
      const { settings: beforeSettings, ...beforeOther } = before
      expect(afterOther).to.deep.equal(beforeOther)
      expect(settings).to.deep.equal({})
    })

    it('requires account approval when the approval setting is absent', async function() {

      const [ _id ] = await insertAuthConfigs({ name: 'saml', type: 'saml', settings: { newUserTeams: [], newUserEvents: [] } })

      await migrateUp()

      const authConfig = await findAuthConfig(_id)
      expect(authConfig.userEnrollmentPolicy.accountApprovalRequired).to.be.true
    })

    it('does not require account approval when the approval setting has no enabled flag', async function() {

      // matches the legacy evaluation of `usersReqAdmin.enabled`
      const [ _id ] = await insertAuthConfigs({ name: 'saml', type: 'saml', settings: { usersReqAdmin: {} } })

      await migrateUp()

      const authConfig = await findAuthConfig(_id)
      expect(authConfig.userEnrollmentPolicy.accountApprovalRequired).to.be.false
      expect(authConfig.settings).to.deep.equal({})
    })

    it('uses legacy defaults when settings are absent', async function() {

      const [ _id ] = await insertAuthConfigs({ name: 'oauth', type: 'oauth' })

      await migrateUp()

      const authConfig = await findAuthConfig(_id)
      expect(authConfig.userEnrollmentPolicy).to.deep.equal({
        accountApprovalRequired: true,
        assignRole: userRoleId,
        assignToTeams: [],
        assignToEvents: [],
      })
      expect(authConfig).to.not.have.property('settings')
    })

    it('converts valid team and event ids and omits invalid ids', async function() {

      const teamId1 = new ObjectId()
      const teamId2 = new ObjectId()
      const [ _id ] = await insertAuthConfigs({
        name: 'local',
        type: 'local',
        settings: {
          newUserTeams: [ teamId1.toHexString(), teamId2, 'not a team id', 'twelve chars', null ],
          newUserEvents: [ 1, '2', 'three', 4.5, null, ' ' ],
        }
      })

      await migrateUp()

      const authConfig = await findAuthConfig(_id)
      expect(authConfig.userEnrollmentPolicy.assignToTeams).to.deep.equal([ teamId1, teamId2 ])
      expect(authConfig.userEnrollmentPolicy.assignToEvents).to.deep.equal([ 1, 2 ])
    })

    it('does not modify authentication configurations that already have a user enrollment policy', async function() {

      const roleId = new ObjectId()
      const existingPolicy = { accountApprovalRequired: false, assignRole: roleId, assignToTeams: [], assignToEvents: [ 7 ] }
      const [ _id ] = await insertAuthConfigs({
        name: 'local',
        type: 'local',
        settings: { usersReqAdmin: { enabled: true }, newUserEvents: [ 8 ] },
        userEnrollmentPolicy: existingPolicy,
      })
      const before = await findAuthConfig(_id)

      await migrateUp()

      expect(await findAuthConfig(_id)).to.deep.equal(before)
    })

    it('fails without modifying authentication configurations when the user role does not exist', async function() {

      await db.collection('roles').deleteMany({ name: 'USER_ROLE' })
      const [ _id ] = await insertAuthConfigs({ name: 'local', type: 'local', settings: { usersReqAdmin: { enabled: true } } })
      const before = await findAuthConfig(_id)

      let caught: unknown = null
      await migrateUp().catch(err => caught = err)

      expect(caught).to.be.instanceOf(Error)
      expect((caught as Error).message).to.contain('USER_ROLE')
      expect(await findAuthConfig(_id)).to.deep.equal(before)
    })

    it('succeeds when no authentication configurations exist', async function() {

      await migrateUp()

      expect(await db.collection(collectionName).countDocuments()).to.equal(0)
    })
  })

  describe('migrate down', function() {

    it('moves the user enrollment policy to the legacy enrollment settings', async function() {

      const teamId = new ObjectId()
      const [ _id ] = await insertAuthConfigs({
        name: 'google',
        type: 'openidconnect',
        settings: { clientID: 'abc123', devicesReqAdmin: { enabled: true } },
        userEnrollmentPolicy: {
          accountApprovalRequired: false,
          assignRole: userRoleId,
          assignToTeams: [ teamId ],
          assignToEvents: [ 3 ],
        }
      })

      await migrateDown()

      const authConfig = await findAuthConfig(_id)
      expect(authConfig).to.not.have.property('userEnrollmentPolicy')
      expect(authConfig.settings).to.deep.equal({
        clientID: 'abc123',
        devicesReqAdmin: { enabled: true },
        usersReqAdmin: { enabled: false },
        newUserTeams: [ teamId.toHexString() ],
        newUserEvents: [ 3 ],
      })
    })

    it('restores the original settings after migrating up', async function() {

      const teamId = new ObjectId()
      const [ _id ] = await insertAuthConfigs({
        name: 'local',
        type: 'local',
        settings: {
          usersReqAdmin: { enabled: true },
          devicesReqAdmin: { enabled: true },
          newUserTeams: [ teamId.toHexString() ],
          newUserEvents: [ 1, 2 ],
        }
      })
      const before = await findAuthConfig(_id)

      await migrateUp()
      await migrateDown()

      const after = await findAuthConfig(_id)
      expect(after).to.deep.equal(before)
    })
  })
})
