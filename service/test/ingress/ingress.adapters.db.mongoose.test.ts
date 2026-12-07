import { expect } from 'chai'
import mongoose from 'mongoose'
import assert from 'node:assert'
import sinon from 'sinon'
import {
  LegacyAuthenticationConfigurationModel, LegacyAuthenticationModel, MongooseAuthenticationBindingRepository,
  MongooseIdentityProviderRepository
} from '../../lib/ingress/ingress.adapters.db.mongoose'
import * as LegacyAuthentication from '../../lib/models/authentication'
import * as LegacyAuthenticationConfiguration from '../../lib/models/authenticationconfiguration'
import * as LegacyUser from '../../lib/models/user'
import { UserDocument } from '../../lib/adapters/users/adapters.users.db.mongoose'
import { AuthenticationProtocolId, IdentityProvider } from '../../lib/ingress/ingress.entities'
import { mongoTestAfterAllHook, mongoTestBeforeAllHook, MongoTestContext } from '../mongo.test'

describe('mongoose identity provider repository', function() {

  let conn: mongoose.Connection
  let idpModel: LegacyAuthenticationConfigurationModel
  let repo: MongooseIdentityProviderRepository

  before(mongoTestBeforeAllHook())

  before(function() {
    conn = (this.mongo as MongoTestContext).conn
    // the legacy module registers its model on the default connection, so register the legacy schema on the test connection
    idpModel = conn.model(LegacyAuthenticationConfiguration.Model.modelName, LegacyAuthenticationConfiguration.Schema) as LegacyAuthenticationConfigurationModel
    repo = new MongooseIdentityProviderRepository(idpModel)
  })

  afterEach(async function() {
    await idpModel.deleteMany({})
  })

  after(mongoTestAfterAllHook())

  const roleId = new mongoose.Types.ObjectId()

  /**
   * Insert the given document directly into the collection to simulate a document the legacy model saved and the
   * user enrollment policy migration updated.  Include a valid user enrollment policy unless the given document has a
   * `userEnrollmentPolicy` key.
   */
  async function insertLegacyIdp(doc: Record<string, any>): Promise<mongoose.Types.ObjectId> {
    const _id = new mongoose.Types.ObjectId()
    const userEnrollmentPolicy = { accountApprovalRequired: true, assignRole: roleId, assignToTeams: [], assignToEvents: [] }
    await idpModel.collection.insertOne({ _id, enabled: true, userEnrollmentPolicy, ...doc })
    return _id
  }

  describe('finding by name', function() {

    it('maps a legacy document to an identity provider', async function() {

      const teamId = new mongoose.Types.ObjectId()
      const _id = await insertLegacyIdp({
        name: 'google',
        type: 'openidconnect',
        title: 'Google',
        textColor: '#ffffff',
        buttonColor: '#4285f4',
        icon: Buffer.from('icon'),
        lastUpdated: new Date(),
        settings: {
          clientID: 'abc123',
          devicesReqAdmin: { enabled: true },
        },
        userEnrollmentPolicy: {
          accountApprovalRequired: false,
          assignRole: roleId,
          assignToTeams: [ teamId ],
          assignToEvents: [ 3, 5 ],
        }
      })

      const idp = await repo.findIdpByName('google')

      expect(idp).to.deep.equal({
        id: _id.toHexString(),
        name: 'google',
        title: 'Google',
        protocol: AuthenticationProtocolId.OIDC,
        userEnrollmentPolicy: {
          accountApprovalRequired: false,
          assignRole: roleId.toHexString(),
          assignToTeams: [ teamId.toHexString() ],
          assignToEvents: [ 3, 5 ],
        }
      } satisfies IdentityProvider)
    })

    const legacyTypes: [ string, AuthenticationProtocolId ][] = [
      [ 'local', AuthenticationProtocolId.Local ],
      [ 'ldap', AuthenticationProtocolId.LDAP ],
      [ 'oauth', AuthenticationProtocolId.OAuth ],
      [ 'openidconnect', AuthenticationProtocolId.OIDC ],
      [ 'saml', AuthenticationProtocolId.SAML ],
    ]
    for (const [ legacyType, protocol ] of legacyTypes) {

      it(`maps legacy type ${legacyType} to protocol ${protocol}`, async function() {

        await insertLegacyIdp({ name: 'test', type: legacyType, title: 'Test', settings: {} })

        const idp = await repo.findIdpByName('test')

        expect(idp?.protocol).to.equal(protocol)
      })
    }

    it('returns null for an unknown legacy type', async function() {

      await insertLegacyIdp({ name: 'mystery', type: 'kerberos', title: 'Mystery', settings: {} })

      const idp = await repo.findIdpByName('mystery')

      expect(idp).to.be.null
    })

    it('returns null when no identity provider has the name', async function() {

      await insertLegacyIdp({ name: 'local', type: 'local', title: 'Local', settings: {} })

      const idp = await repo.findIdpByName('nope')

      expect(idp).to.be.null
    })

    it('uses the name as the title when the title is absent', async function() {

      await insertLegacyIdp({ name: 'untitled', type: 'oauth', settings: {} })

      const idp = await repo.findIdpByName('untitled')

      expect(idp?.title).to.equal('untitled')
    })

    describe('user enrollment policy', function() {

      it('returns null when the user enrollment policy is absent', async function() {

        await insertLegacyIdp({ name: 'unmigrated', type: 'local', title: 'Unmigrated', settings: { usersReqAdmin: { enabled: true } }, userEnrollmentPolicy: undefined })

        const idp = await repo.findIdpByName('unmigrated')

        expect(idp).to.be.null
      })

      it('returns null when the user enrollment policy has no role to assign', async function() {

        // as when the legacy admin web app creates a new authentication configuration
        await insertLegacyIdp({
          name: 'roleless',
          type: 'oauth',
          title: 'Roleless',
          userEnrollmentPolicy: { accountApprovalRequired: true, assignToTeams: [], assignToEvents: [] }
        })

        const idp = await repo.findIdpByName('roleless')

        expect(idp).to.be.null
      })
    })
  })

  describe('finding by id', function() {

    it('finds the identity provider with the id', async function() {

      await insertLegacyIdp({ name: 'other', type: 'local', title: 'Other', settings: {} })
      const _id = await insertLegacyIdp({ name: 'target', type: 'saml', title: 'Target', settings: {} })

      const idp = await repo.findIdpById(_id.toHexString())

      expect(idp).to.deep.equal({
        id: _id.toHexString(),
        name: 'target',
        title: 'Target',
        protocol: AuthenticationProtocolId.SAML,
        userEnrollmentPolicy: {
          accountApprovalRequired: true,
          assignRole: roleId.toHexString(),
          assignToTeams: [],
          assignToEvents: [],
        }
      } satisfies IdentityProvider)
    })

    it('returns null when no identity provider has the id', async function() {

      await insertLegacyIdp({ name: 'local', type: 'local', title: 'Local', settings: {} })

      const idp = await repo.findIdpById(new mongoose.Types.ObjectId().toHexString())

      expect(idp).to.be.null
    })

    it('returns null for an invalid id', async function() {

      const idp = await repo.findIdpById('not an object id')

      expect(idp).to.be.null
    })
  })
})

describe('mongoose authentication binding repository', function() {

  let authModel: LegacyAuthenticationModel
  let userModel: mongoose.Model<UserDocument>
  let repo: MongooseAuthenticationBindingRepository
  let userId: string

  before(mongoTestBeforeAllHook())

  before(function() {
    const { conn } = this.mongo as MongoTestContext
    // the legacy modules register models on the default connection, so register the schemas on the test connection
    authModel = conn.model(LegacyAuthentication.Model.modelName, LegacyAuthentication.Model.schema) as LegacyAuthenticationModel
    userModel = conn.model<UserDocument>(LegacyUser.Model.modelName, LegacyUser.Model.schema)
    repo = new MongooseAuthenticationBindingRepository(authModel, userModel)
  })

  beforeEach(async function() {
    userId = await createUser('squidward')
  })

  afterEach(async function() {
    sinon.restore()
    await authModel.deleteMany({})
    await userModel.deleteMany({})
  })

  after(mongoTestAfterAllHook())

  const localIdp = { id: new mongoose.Types.ObjectId().toHexString(), protocol: AuthenticationProtocolId.Local }
  const oidcIdp = { id: new mongoose.Types.ObjectId().toHexString(), protocol: AuthenticationProtocolId.OIDC }
  const now = new Date()

  async function createUser(username: string): Promise<string> {
    const user = await userModel.create({
      username, displayName: username, active: true, enabled: true, roleId: new mongoose.Types.ObjectId(), authenticationId: null
    })
    return user.id
  }

  async function authenticationIdOfUser(id: string): Promise<string | null> {
    const user = await userModel.findById(id)
    assert(user)
    return user.authenticationId ? String(user.authenticationId) : null
  }

  describe('saving the first binding of a user', function() {

    it('saves an authentication and references it from the user', async function() {

      const binding = await repo.saveBindingIdentity(userId, localIdp, { idpAccountId: 'account1', created: now, updated: now })

      const auths = await authModel.find().lean<any[]>()
      expect(auths).to.have.length(1)
      const [ auth ] = auths
      expect(auth).not.to.have.property('type')
      expect(auth.idpAccountId).to.equal('account1')
      expect(auth.idpId.toHexString()).to.equal(localIdp.id)
      expect(await authenticationIdOfUser(userId)).to.equal(auth._id.toHexString())
      expect(binding).to.deep.equal({
        userId,
        identities: new Map([
          [ localIdp.id, { idpId: localIdp.id, idpAccountId: 'account1', created: auth.createdAt, updated: auth.lastUpdated } ]
        ])
      })
    })

    it('returns an error and saves nothing when another user has a binding to the same account', async function() {

      await authModel.init()
      const otherUserId = await createUser('patrick')
      await repo.saveBindingIdentity(otherUserId, oidcIdp, { idpAccountId: 'shared', created: now, updated: now })

      const binding = await repo.saveBindingIdentity(userId, oidcIdp, { idpAccountId: 'shared', created: now, updated: now })

      expect(binding).to.be.instanceOf(Error)
      expect(await authModel.countDocuments()).to.equal(1)
      expect(await authenticationIdOfUser(userId)).to.be.null
    })

    it('saves the same account id for different identity providers', async function() {

      await authModel.init()
      const otherUserId = await createUser('patrick')
      await repo.saveBindingIdentity(otherUserId, oidcIdp, { idpAccountId: 'shared', created: now, updated: now })

      const binding = await repo.saveBindingIdentity(userId, localIdp, { idpAccountId: 'shared', created: now, updated: now })

      expect(binding).not.to.be.instanceOf(Error)
      expect(await authModel.countDocuments()).to.equal(2)
    })

    it('does not change other users', async function() {

      const otherUserId = await createUser('patrick')
      await repo.saveBindingIdentity(otherUserId, localIdp, { idpAccountId: 'patrick1', created: now, updated: now })
      const otherAuthId = await authenticationIdOfUser(otherUserId)

      await repo.saveBindingIdentity(userId, localIdp, { idpAccountId: 'squidward1', created: now, updated: now })

      expect(await authenticationIdOfUser(otherUserId)).to.equal(otherAuthId)
      expect(await authenticationIdOfUser(userId)).to.be.a('string').that.does.not.equal(otherAuthId)
      expect((await authModel.findById(otherAuthId))?.idpAccountId).to.equal('patrick1')
    })

    it('replaces a reference to an authentication that no longer exists', async function() {

      const missingAuthId = new mongoose.Types.ObjectId()
      await userModel.updateOne({ _id: userId }, { authenticationId: missingAuthId })

      const binding = await repo.saveBindingIdentity(userId, localIdp, { idpAccountId: 'account1', created: now, updated: now })

      expect(binding).not.to.be.instanceOf(Error)
      const auth = await authModel.findOne()
      assert(auth)
      expect(String(auth._id)).not.to.equal(missingAuthId.toHexString())
      expect(await authenticationIdOfUser(userId)).to.equal(String(auth._id))
    })
  })

  describe('saving a binding for a user that already has one', function() {

    let authId: string | null

    beforeEach(async function() {
      await repo.saveBindingIdentity(userId, localIdp, { idpAccountId: 'account1', created: now, updated: now })
      authId = await authenticationIdOfUser(userId)
    })

    it('updates the account id for the same identity provider', async function() {

      const binding = await repo.saveBindingIdentity(userId, localIdp, { idpAccountId: 'account2', created: now, updated: now })

      assert(!(binding instanceof Error))
      expect(binding.userId).to.equal(userId)
      expect(binding.identities.get(localIdp.id)?.idpAccountId).to.equal('account2')
      expect(await authenticationIdOfUser(userId)).to.equal(authId)
      expect(await authModel.countDocuments()).to.equal(1)
      expect((await authModel.findById(authId))?.idpAccountId).to.equal('account2')
    })

    it('returns an error and keeps the binding for a different identity provider', async function() {

      const binding = await repo.saveBindingIdentity(userId, oidcIdp, { idpAccountId: 'account2', created: now, updated: now })

      expect(binding).to.be.instanceOf(Error)
      expect(await authenticationIdOfUser(userId)).to.equal(authId)
      expect(await authModel.countDocuments()).to.equal(1)
      const auth = await authModel.findById(authId)
      expect(auth?.idpAccountId).to.equal('account1')
      expect(String(auth?.idpId)).to.equal(localIdp.id)
    })

    it('returns an error when the authentication does not reference an identity provider', async function() {

      // as when an admin deleted the identity provider
      await authModel.updateOne({ _id: authId }, { idpId: null })

      const binding = await repo.saveBindingIdentity(userId, localIdp, { idpAccountId: 'account2', created: now, updated: now })

      expect(binding).to.be.instanceOf(Error)
      expect(await authModel.countDocuments()).to.equal(1)
      expect((await authModel.findById(authId))?.idpAccountId).to.equal('account1')
    })
  })

  describe('failing to save a binding', function() {

    it('returns an error and saves nothing when the user does not exist', async function() {

      const missingId = new mongoose.Types.ObjectId().toHexString()

      const binding = await repo.saveBindingIdentity(missingId, localIdp, { idpAccountId: 'account1', created: now, updated: now })

      expect(binding).to.be.instanceOf(Error)
      expect(await authModel.countDocuments()).to.equal(0)
    })

    it('removes the new authentication when updating the user fails', async function() {

      const failure = new Error('update failed')
      sinon.stub(userModel, 'updateOne').rejects(failure)

      const result = await repo.saveBindingIdentity(userId, localIdp, { idpAccountId: 'account1', created: now, updated: now }).catch(err => ({ thrown: err }))

      expect(result).to.deep.equal({ thrown: failure })
      expect(await authModel.countDocuments()).to.equal(0)
      expect(await authenticationIdOfUser(userId)).to.be.null
    })

    it('removes the new authentication when the user disappears before the update', async function() {

      const createAuth = authModel.create.bind(authModel) as (doc: any) => Promise<any>
      const create = sinon.stub(authModel, 'create').callsFake((async (doc: any) => {
        const auth = await createAuth(doc)
        await userModel.deleteOne({ _id: userId })
        return auth
      }) as any)

      const binding = await repo.saveBindingIdentity(userId, localIdp, { idpAccountId: 'account1', created: now, updated: now })

      expect(create.calledOnce).to.be.true
      expect(binding).to.be.instanceOf(Error)
      expect(await authModel.countDocuments()).to.equal(0)
    })
  })
})
