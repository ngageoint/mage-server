import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { Db, Document, ObjectId } from 'mongodb'
import * as mongoTest from '../mongo.test'
import * as migration from '../../lib/migrations/036-rename-authentication-fields'

describe('rename authentication fields migration', function() {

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

  const auths = () => db.collection('authentications')
  const users = () => db.collection('users')
  const idps = () => db.collection('identity_providers')
  const localAccounts = () => db.collection('local-idp.accounts')

  let localIdpId: ObjectId
  let oidcIdpId: ObjectId

  beforeEach(async function() {
    localIdpId = (await idps().insertOne({ name: 'local', type: 'local', title: 'Local' })).insertedId
    oidcIdpId = (await idps().insertOne({ name: 'google', type: 'openidconnect', title: 'Google' })).insertedId
  })

  afterEach(async function() {
    await Promise.all([ auths(), users(), idps(), localAccounts() ].map(x => x.deleteMany({})))
  })

  async function insertUserWithAuth(username: string, auth: Document): Promise<{ authId: ObjectId, userId: ObjectId }> {
    const authId = (await auths().insertOne({ ...auth })).insertedId
    const userId = (await users().insertOne({ username, authenticationId: authId })).insertedId
    return { authId, userId }
  }

  it('has a migration id', function() {
    expect(migration.id).to.equal('rename-authentication-fields')
  })

  describe('migrate up', function() {

    it('renames id to idpAccountId and authenticationConfigurationId to idpId', async function() {

      const localAccountId = new ObjectId().toHexString()
      const local = await insertUserWithAuth('squidward', { type: 'local', id: localAccountId, authenticationConfigurationId: localIdpId })
      const oidc = await insertUserWithAuth('patrick', { type: 'google', id: 'oidc1', authenticationConfigurationId: oidcIdpId })

      await migrateUp()

      expect(await auths().findOne({ _id: local.authId })).to.deep.equal({ _id: local.authId, type: 'local', idpAccountId: localAccountId, idpId: localIdpId })
      expect(await auths().findOne({ _id: oidc.authId })).to.deep.equal({ _id: oidc.authId, type: 'google', idpAccountId: 'oidc1', idpId: oidcIdpId })
    })

    it('renames the fields of authentications without an identity provider and authentications no user references', async function() {

      const unlinked = await insertUserWithAuth('patrick', { type: 'saml', id: 'saml1', authenticationConfigurationId: null })
      const orphanId = (await auths().insertOne({ type: 'google', id: 'oidc1', authenticationConfigurationId: oidcIdpId })).insertedId

      await migrateUp()

      expect(await auths().findOne({ _id: unlinked.authId })).to.deep.equal({ _id: unlinked.authId, type: 'saml', idpAccountId: 'saml1', idpId: null })
      expect(await auths().findOne({ _id: orphanId })).to.deep.equal({ _id: orphanId, type: 'google', idpAccountId: 'oidc1', idpId: oidcIdpId })
    })

    it('assigns the local account id to a local authentication without id', async function() {

      const localAccountId = (await localAccounts().insertOne({ username: 'squidward' })).insertedId
      const { authId } = await insertUserWithAuth('Squidward', { type: 'local', authenticationConfigurationId: localIdpId })

      await migrateUp()

      expect((await auths().findOne({ _id: authId }))?.idpAccountId).to.equal(localAccountId.toHexString())
    })

    it('assigns the username to a local authentication without id or local account', async function() {

      const { authId } = await insertUserWithAuth('squidward', { type: 'local', authenticationConfigurationId: localIdpId })

      await migrateUp()

      expect((await auths().findOne({ _id: authId }))?.idpAccountId).to.equal('squidward')
    })

    it('assigns the username to an authentication of another identity provider without id', async function() {

      await localAccounts().insertOne({ username: 'patrick' })
      const { authId } = await insertUserWithAuth('patrick', { type: 'google', authenticationConfigurationId: oidcIdpId })

      await migrateUp()

      expect((await auths().findOne({ _id: authId }))?.idpAccountId).to.equal('patrick')
    })

    it('does not assign an account id to an authentication without id that no user references', async function() {

      const authId = (await auths().insertOne({ type: 'google', authenticationConfigurationId: oidcIdpId })).insertedId

      await migrateUp()

      expect(await auths().findOne({ _id: authId })).to.deep.equal({ _id: authId, type: 'google', idpId: oidcIdpId })
    })
  })

  describe('migrate down', function() {

    it('renames the fields back', async function() {

      const { authId } = await insertUserWithAuth('patrick', { type: 'google', id: 'oidc1', authenticationConfigurationId: oidcIdpId })
      await migrateUp()

      await migrateDown()

      expect(await auths().findOne({ _id: authId })).to.deep.equal({ _id: authId, type: 'google', id: 'oidc1', authenticationConfigurationId: oidcIdpId })
    })
  })
})
