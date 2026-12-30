import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { Db, Document, ObjectId } from 'mongodb'
import * as mongoTest from '../mongo.test'
import * as migration from '../../lib/migrations/035-local-idp'

describe('local idp migration', function() {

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

  afterEach(async function() {
    await Promise.all([
      db.collection('authentications').deleteMany({}),
      db.collection('users').deleteMany({}),
      db.collection('identity_providers').deleteMany({}),
      db.collection('local-idp.accounts').deleteMany({}),
      db.collection('local-idp.policy').deleteMany({}),
    ])
  })

  async function insertLocalUser(username: string, auth: Document): Promise<{ userId: ObjectId, authId: ObjectId }> {
    const authId = new ObjectId()
    await db.collection('authentications').insertOne({ _id: authId, type: 'local', ...auth })
    const userId = (await db.collection('users').insertOne({ username, displayName: username, authenticationId: authId })).insertedId
    return { userId, authId }
  }

  async function findAccountForAuth(authId: ObjectId): Promise<Document | null> {
    const auth = await db.collection('authentications').findOne({ _id: authId })
    expect(auth?.id).to.be.a('string')
    return await db.collection('local-idp.accounts').findOne({ _id: new ObjectId(auth?.id as string) })
  }

  it('has a migration id', function() {
    expect(migration.id).to.equal('local-idp')
  })

  describe('migrate up', function() {

    it('moves local credentials and security status to local idp accounts', async function() {

      const createdAt = new Date(Date.now() - 100_000)
      const lastUpdated = new Date(Date.now() - 50_000)
      const lockedUntil = new Date(Date.now() + 60_000)
      const { authId } = await insertLocalUser('locked.user', {
        authenticationConfigurationId: new ObjectId(),
        password: 'current',
        previousPasswords: [ 'current', 'previous1', 'previous2' ],
        security: { locked: true, lockedUntil, invalidLoginAttempts: 3, numberOfTimesLocked: 1 },
        createdAt,
        lastUpdated,
      })
      const { authId: otherAuthId } = await insertLocalUser('other.user', {
        password: 'other',
        previousPasswords: [ 'other' ],
        security: {},
      })
      const samlAuthId = (await db.collection('authentications').insertOne({ type: 'saml', id: 'saml.user' })).insertedId

      await migrateUp()

      const account = await findAccountForAuth(authId)
      expect(account?._id).to.not.deep.equal(authId)
      expect(account).to.deep.equal({
        _id: account?._id,
        username: 'locked.user',
        password: 'current',
        previousPasswords: [ 'previous1', 'previous2' ],
        security: { locked: true, lockedUntil, invalidLoginAttempts: 3, numberOfTimesLocked: 1 },
        createdAt,
        lastUpdated,
        version: 0,
      })
      const otherAccount = await findAccountForAuth(otherAuthId)
      expect(otherAccount).to.deep.include({
        username: 'other.user',
        password: 'other',
        previousPasswords: [],
        security: { locked: false, lockedUntil: null, invalidLoginAttempts: 0, numberOfTimesLocked: 0 },
      })
      const auth = await db.collection('authentications').findOne({ _id: authId })
      expect(auth).to.not.have.any.keys('password', 'previousPasswords', 'security')
      expect(auth).to.include({ type: 'local', id: account?._id.toHexString() })
      const samlAuth = await db.collection('authentications').findOne({ _id: samlAuthId })
      expect(samlAuth).to.deep.equal({ _id: samlAuthId, type: 'saml', id: 'saml.user' })
    })

    it('does not lock accounts that legacy authentication did not consider locked', async function() {

      const { authId } = await insertLocalUser('test', {
        password: 'current',
        security: { locked: true, invalidLoginAttempts: 2, numberOfTimesLocked: 1 },
      })

      await migrateUp()

      const account = await findAccountForAuth(authId)
      expect(account?.security).to.deep.equal({ locked: false, lockedUntil: null, invalidLoginAttempts: 2, numberOfTimesLocked: 1 })
    })

    it('skips orphaned local authentications and existing local accounts', async function() {

      const orphanId = (await db.collection('authentications').insertOne({ type: 'local', password: 'orphan' })).insertedId
      const { authId } = await insertLocalUser('existing', { password: 'legacy' })
      const existingAccountId = (await db.collection('local-idp.accounts').insertOne({ username: 'existing', password: 'new' })).insertedId

      await migrateUp()

      const accounts = await db.collection('local-idp.accounts').find().toArray()
      expect(accounts).to.have.length(1)
      expect(accounts[0]._id).to.deep.equal(existingAccountId)
      expect(await db.collection('authentications').findOne({ _id: orphanId })).to.include({ password: 'orphan' })
      expect(await db.collection('authentications').findOne({ _id: authId })).to.include({ password: 'legacy' })
    })

    it('migrates the legacy local password policy and account lock settings to the security policy', async function() {

      await db.collection('identity_providers').insertOne({
        name: 'local',
        type: 'local',
        settings: {
          accountLock: { enabled: true, threshold: 4, interval: 300, max: 2 },
          passwordPolicy: {
            passwordMinLengthEnabled: true,
            passwordMinLength: 12,
            passwordHistoryCountEnabled: true,
            passwordHistoryCount: 3,
            customizeHelpText: true,
            helpText: 'help',
            helpTextTemplate: { passwordMinLength: 'be at least # characters' },
          }
        }
      })

      await migrateUp()

      const policy = await db.collection('local-idp.policy').findOne({ _id: 1 as any })
      expect(policy).to.deep.equal({
        _id: 1,
        accountLock: { enabled: true, lockAfterInvalidLoginCount: 4, lockDurationSeconds: 300, disableAfterLockCount: 2 },
        passwordRequirements: {
          passwordMinLengthEnabled: true,
          passwordMinLength: 12,
          passwordHistoryCountEnabled: true,
          passwordHistoryCount: 3,
          customizeHelpText: true,
          helpText: 'help',
        }
      })
      const localConfig = await db.collection('identity_providers').findOne({ name: 'local' })
      expect(localConfig?.settings).to.deep.equal({})
    })

    it('migrates legacy help text that the legacy policy did not customize as disabled', async function() {

      // the default legacy policy that migrations 018 and 023 seeded
      await db.collection('identity_providers').insertOne({
        name: 'local',
        type: 'local',
        settings: {
          accountLock: { enabled: false, threshold: 3, interval: 300, max: 3 },
          passwordPolicy: {
            passwordMinLengthEnabled: true,
            passwordMinLength: 14,
            customizeHelpText: false,
            helpText: 'Your password is invalid and must be at least 14 characters in length.',
            helpTextTemplate: { passwordMinLength: 'have at least # characters' },
          }
        }
      })

      await migrateUp()

      const policy = await db.collection('local-idp.policy').findOne({ _id: 1 as any })
      expect(policy?.passwordRequirements).to.deep.equal({
        passwordMinLengthEnabled: true,
        passwordMinLength: 14,
        customizeHelpText: false,
        helpText: 'Your password is invalid and must be at least 14 characters in length.',
      })
    })

    it('removes legacy security settings from the local configuration when the security policy already exists', async function() {

      await db.collection('local-idp.policy').insertOne({ _id: 1 as any, accountLock: { enabled: true }, passwordRequirements: {} })
      await db.collection('identity_providers').insertOne({
        name: 'local',
        type: 'local',
        settings: { devicesReqAdmin: { enabled: true }, accountLock: { enabled: false }, passwordPolicy: { minChars: 2 } }
      })

      await migrateUp()

      const localConfig = await db.collection('identity_providers').findOne({ name: 'local' })
      expect(localConfig?.settings).to.deep.equal({ devicesReqAdmin: { enabled: true } })
    })

    it('uses default account lock values for invalid legacy settings', async function() {

      await db.collection('identity_providers').insertOne({
        name: 'local',
        type: 'local',
        settings: { accountLock: { enabled: false } }
      })

      await migrateUp()

      const policy = await db.collection('local-idp.policy').findOne({ _id: 1 as any })
      expect(policy?.accountLock).to.deep.equal({ enabled: false, lockAfterInvalidLoginCount: 5, lockDurationSeconds: 120, disableAfterLockCount: 3 })
      expect(policy?.passwordRequirements).to.deep.equal({ customizeHelpText: false })
    })

    it('does not replace an existing security policy', async function() {

      const existing = { _id: 1 as any, accountLock: { enabled: true }, passwordRequirements: { minChars: 1 } }
      await db.collection('local-idp.policy').insertOne(existing)
      await db.collection('identity_providers').insertOne({ name: 'local', type: 'local', settings: { accountLock: { enabled: false } } })

      await migrateUp()

      expect(await db.collection('local-idp.policy').findOne({ _id: 1 as any })).to.deep.equal(existing)
    })
  })

  describe('migrate down', function() {

    it('restores legacy security settings to the local configuration from the security policy', async function() {

      await db.collection('identity_providers').insertOne({
        name: 'local',
        type: 'local',
        settings: {
          devicesReqAdmin: { enabled: true },
          accountLock: { enabled: true, threshold: 4, interval: 300, max: 2 },
          passwordPolicy: { minCharsEnabled: true, minChars: 6, customizeHelpText: true, helpText: 'help' },
        }
      })

      await migrateUp()
      await migrateDown()

      const localConfig = await db.collection('identity_providers').findOne({ name: 'local' })
      expect(localConfig?.settings).to.deep.equal({
        devicesReqAdmin: { enabled: true },
        accountLock: { enabled: true, threshold: 4, interval: 300, max: 2 },
        passwordPolicy: { minCharsEnabled: true, minChars: 6, customizeHelpText: true, helpText: 'help' },
      })
      expect(await db.collection('local-idp.policy').countDocuments()).to.equal(1)
    })

    it('restores legacy security settings without help text when the security policy has none', async function() {

      await db.collection('identity_providers').insertOne({ name: 'local', type: 'local' })
      await db.collection('local-idp.policy').insertOne({
        _id: 1 as any,
        accountLock: { enabled: false, lockAfterInvalidLoginCount: 5, lockDurationSeconds: 120, disableAfterLockCount: 3 },
        passwordRequirements: { numbersEnabled: true, numbers: 1 },
      })

      await migrateDown()

      const localConfig = await db.collection('identity_providers').findOne({ name: 'local' })
      expect(localConfig?.settings).to.deep.equal({
        accountLock: { enabled: false, threshold: 5, interval: 120, max: 3 },
        passwordPolicy: { customizeHelpText: false, numbersEnabled: true, numbers: 1 },
      })
    })

    it('restores disabled custom help text to legacy security settings', async function() {

      const passwordPolicy = { minCharsEnabled: true, minChars: 6, customizeHelpText: false, helpText: 'help' }
      await db.collection('identity_providers').insertOne({ name: 'local', type: 'local', settings: { passwordPolicy } })

      await migrateUp()
      await migrateDown()

      const localConfig = await db.collection('identity_providers').findOne({ name: 'local' })
      expect(localConfig?.settings.passwordPolicy).to.deep.equal(passwordPolicy)
    })

    it('restores local credentials and security status to local authentications', async function() {

      const lockedUntil = new Date(Date.now() + 60_000)
      const security = { locked: true, lockedUntil, invalidLoginAttempts: 3, numberOfTimesLocked: 1 }
      const { authId } = await insertLocalUser('test', {
        password: 'current',
        previousPasswords: [ 'current', 'previous' ],
        security,
      })
      const enrolledAccountId = (await db.collection('local-idp.accounts').insertOne({ username: 'enrolled', password: 'enrolled' })).insertedId

      await migrateUp()
      await migrateDown()

      const auth = await db.collection('authentications').findOne({ _id: authId })
      expect(auth).to.deep.equal({
        _id: authId,
        type: 'local',
        password: 'current',
        previousPasswords: [ 'current', 'previous' ],
        security,
      })
      const accounts = await db.collection('local-idp.accounts').find().toArray()
      expect(accounts.map(x => x._id)).to.deep.equal([ enrolledAccountId ])
    })

    it('restores local accounts that local authentications reference by idp account id', async function() {

      const accountId = new ObjectId()
      await db.collection('local-idp.accounts').insertOne({
        _id: accountId,
        username: 'signup',
        password: 'current',
        previousPasswords: [],
        security: { locked: false, lockedUntil: null, invalidLoginAttempts: 0, numberOfTimesLocked: 0 },
      })
      const { authId } = await insertLocalUser('signup', { id: accountId.toHexString() })

      await migrateDown()

      const auth = await db.collection('authentications').findOne({ _id: authId })
      expect(auth).to.not.have.property('id')
      expect(auth).to.include({ password: 'current' })
      expect(auth?.previousPasswords).to.deep.equal([ 'current' ])
      expect(await db.collection('local-idp.accounts').countDocuments()).to.equal(0)
    })
  })
})
