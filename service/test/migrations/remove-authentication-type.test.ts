import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { Db, Document, ObjectId } from 'mongodb'
import * as mongoTest from '../mongo.test'
import * as migration from '../../lib/migrations/037-remove-authentication-type'

describe('remove authentication type migration', function() {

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
  const unmatched = () => db.collection('unmatched_authentications')

  let localIdpId: ObjectId
  let oauthIdpId: ObjectId
  let oidcIdpId: ObjectId

  beforeEach(async function() {
    localIdpId = (await idps().insertOne({ name: 'local', type: 'local', title: 'Local' })).insertedId
    oauthIdpId = (await idps().insertOne({ name: 'github', type: 'oauth', title: 'GitHub' })).insertedId
    oidcIdpId = (await idps().insertOne({ name: 'google', type: 'openidconnect', title: 'Google' })).insertedId
  })

  afterEach(async function() {
    await Promise.all([ auths(), users(), idps() ].map(x => x.deleteMany({})))
    await unmatched().drop().catch(() => {})
    await auths().dropIndexes().catch(() => {})
  })

  async function indexKeys(collection: ReturnType<Db['collection']>): Promise<Document[]> {
    const indexes = await collection.indexes().catch(() => [])
    return indexes.filter(x => x.name !== '_id_').map(x => x.key)
  }

  /**
   * Insert an authentication with the given attributes and a user that references it, and return their IDs.
   */
  async function insertUserWithAuth(username: string, auth: Document): Promise<{ authId: ObjectId, userId: ObjectId }> {
    const authId = (await auths().insertOne({ ...auth })).insertedId
    const userId = (await users().insertOne({ username, authenticationId: authId })).insertedId
    return { authId, userId }
  }

  async function unmatchedCollectionExists(): Promise<boolean> {
    const collections = await db.listCollections({ name: 'unmatched_authentications' }).toArray()
    return collections.length > 0
  }

  it('has a migration id', function() {
    expect(migration.id).to.equal('remove-authentication-type')
  })

  describe('migrate up', function() {

    it('removes the type from authentications that reference an identity provider', async function() {

      const local = await insertUserWithAuth('local', { type: 'local', idpAccountId: 'local1', idpId: localIdpId })
      const oidc = await insertUserWithAuth('oidc', { type: 'google', idpAccountId: 'oidc1', idpId: oidcIdpId })

      await migrateUp()

      const localAuth = await auths().findOne({ _id: local.authId })
      expect(localAuth).to.deep.equal({ _id: local.authId, idpAccountId: 'local1', idpId: localIdpId })
      const oidcAuth = await auths().findOne({ _id: oidc.authId })
      expect(oidcAuth).to.deep.equal({ _id: oidc.authId, idpAccountId: 'oidc1', idpId: oidcIdpId })
      expect(await unmatchedCollectionExists()).to.be.false
    })

    it('moves an authentication that references no identity provider', async function() {

      const { authId, userId } = await insertUserWithAuth('oidc', { type: 'google', idpAccountId: 'oidc1', idpId: null })

      await migrateUp()

      expect(await auths().findOne({ _id: authId })).to.be.null
      expect(await unmatched().findOne({ _id: authId })).to.deep.equal({
        _id: authId,
        type: 'google',
        idpAccountId: 'oidc1',
        idpId: null,
        unmatched: { reason: 'no-identity-provider', userId },
      })
      expect((await users().findOne({ _id: userId }))?.authenticationId).to.be.null
    })

    it('moves an authentication without an identity provider reference', async function() {

      const { authId, userId } = await insertUserWithAuth('oauth', { type: 'oauth', idpAccountId: 'oauth1' })

      await migrateUp()

      expect(await auths().countDocuments()).to.equal(0)
      expect(await unmatched().findOne({ _id: authId })).to.deep.include({ type: 'oauth', unmatched: { reason: 'no-identity-provider', userId } })
      expect((await users().findOne({ _id: userId }))?.authenticationId).to.be.null
    })

    it('moves an authentication that references an identity provider that does not exist', async function() {

      const missingIdpId = new ObjectId()
      const { authId, userId } = await insertUserWithAuth('local', { type: 'local', idpAccountId: 'local1', idpId: missingIdpId })

      await migrateUp()

      expect(await auths().countDocuments()).to.equal(0)
      expect(await unmatched().findOne({ _id: authId })).to.deep.include({ idpId: missingIdpId, unmatched: { reason: 'no-identity-provider', userId } })
      expect((await users().findOne({ _id: userId }))?.authenticationId).to.be.null
    })

    it('moves an authentication that no user references', async function() {

      const authId = (await auths().insertOne({ type: 'oauth', idpAccountId: 'oauth1', idpId: oauthIdpId })).insertedId
      const linked = await insertUserWithAuth('oauth', { type: 'oauth', idpAccountId: 'oauth1', idpId: oauthIdpId })

      await migrateUp()

      expect(await unmatched().findOne({ _id: authId })).to.deep.include({ type: 'oauth', unmatched: { reason: 'no-user', userId: null } })
      expect(await auths().find().toArray()).to.deep.equal([ { _id: linked.authId, idpAccountId: 'oauth1', idpId: oauthIdpId } ])
    })

    it('does not change users with authentications that reference an identity provider', async function() {

      const { authId, userId } = await insertUserWithAuth('oauth', { type: 'oauth', idpAccountId: 'oauth1', idpId: oauthIdpId })
      await insertUserWithAuth('saml', { type: 'deleted-saml', idpAccountId: 'saml1' })

      await migrateUp()

      expect((await users().findOne({ _id: userId }))?.authenticationId).to.deep.equal(authId)
    })

    it('moves authentications that reference the same identity provider account', async function() {

      const first = await insertUserWithAuth('first', { type: 'oauth', idpAccountId: 'shared', idpId: oauthIdpId })
      const second = await insertUserWithAuth('second', { type: 'oauth', idpAccountId: 'shared', idpId: oauthIdpId })
      const other = await insertUserWithAuth('other', { type: 'google', idpAccountId: 'shared', idpId: oidcIdpId })

      await migrateUp()

      expect(await auths().find().toArray()).to.deep.equal([ { _id: other.authId, idpAccountId: 'shared', idpId: oidcIdpId } ])
      for (const { authId, userId } of [ first, second ]) {
        expect(await unmatched().findOne({ _id: authId })).to.deep.include({ type: 'oauth', unmatched: { reason: 'duplicate-identity', userId } })
        expect((await users().findOne({ _id: userId }))?.authenticationId).to.be.null
      }
    })

    it('moves the authentication again when running again after a failure', async function() {

      const { authId, userId } = await insertUserWithAuth('saml', { type: 'deleted-saml', idpAccountId: 'saml1' })
      // a previous run copied the authentication but failed before removing it
      await unmatched().insertOne({ _id: authId, type: 'deleted-saml', idpAccountId: 'saml1', unmatched: { reason: 'no-identity-provider', userId } })

      await migrateUp()

      expect(await auths().countDocuments()).to.equal(0)
      expect(await unmatched().countDocuments()).to.equal(1)
    })
  })

  describe('index', function() {

    it('allows only one authentication for an identity provider account', async function() {

      await insertUserWithAuth('first', { type: 'oauth', idpAccountId: 'oauth1', idpId: oauthIdpId })
      await migrateUp()

      const duplicate = await auths().insertOne({ idpAccountId: 'oauth1', idpId: oauthIdpId }).catch(err => err)

      expect(duplicate).to.have.property('code', 11000)
    })

    it('adds an index to find authentications by identity provider account', async function() {

      await insertUserWithAuth('local', { type: 'local', idpAccountId: 'local1', idpId: localIdpId })

      await migrateUp()

      expect(await indexKeys(auths())).to.deep.equal([ { idpId: 1, idpAccountId: 1 } ])
      expect(await indexKeys(users())).to.be.empty
    })

    it('uses the index to find an authentication by identity provider account and count users of an identity provider', async function() {

      await insertUserWithAuth('oidc', { type: 'google', idpAccountId: 'oidc1', idpId: oidcIdpId })
      await migrateUp()

      const authPlan = await auths().find({ idpAccountId: 'oidc1', idpId: oidcIdpId }).explain('queryPlanner')
      expect(JSON.stringify(authPlan.queryPlanner.winningPlan)).to.include('idpId_1_idpAccountId_1')
      const countPlan = await auths().find({ idpId: oidcIdpId }).explain('queryPlanner')
      expect(JSON.stringify(countPlan.queryPlanner.winningPlan)).to.include('idpId_1_idpAccountId_1')
    })

    it('drops the index', async function() {

      await insertUserWithAuth('local', { type: 'local', idpAccountId: 'local1', idpId: localIdpId })
      await migrateUp()

      await migrateDown()

      expect(await indexKeys(auths())).to.be.empty
    })

    it('migrates down without the index', async function() {

      await insertUserWithAuth('local', { idpAccountId: 'local1', idpId: localIdpId })

      await migrateDown()

      expect(await auths().findOne()).to.have.property('type', 'local')
    })
  })

  describe('migrate down', function() {

    it('restores the legacy type from the identity provider', async function() {

      const local = await insertUserWithAuth('local', { idpAccountId: 'local1', idpId: localIdpId })
      const oauth = await insertUserWithAuth('oauth', { idpAccountId: 'oauth1', idpId: oauthIdpId })
      const oidc = await insertUserWithAuth('oidc', { idpAccountId: 'oidc1', idpId: oidcIdpId })

      await migrateDown()

      expect((await auths().findOne({ _id: local.authId }))?.type).to.equal('local')
      expect((await auths().findOne({ _id: oauth.authId }))?.type).to.equal('oauth')
      // openidconnect, saml, and ldap authentications stored the name of the identity provider
      expect((await auths().findOne({ _id: oidc.authId }))?.type).to.equal('google')
    })

    it('restores the unmatched authentications and the user references, and drops the collection', async function() {

      const unlinked = { type: 'oauth', idpAccountId: 'oauth1', idpId: null }
      const { authId, userId } = await insertUserWithAuth('oauth', unlinked)
      const orphan = { type: 'google', idpAccountId: 'oidc1', idpId: oidcIdpId }
      const orphanId = (await auths().insertOne({ ...orphan })).insertedId
      await migrateUp()

      await migrateDown()

      expect(await auths().findOne({ _id: authId })).to.deep.equal({ _id: authId, ...unlinked })
      expect(await auths().findOne({ _id: orphanId })).to.deep.equal({ _id: orphanId, ...orphan })
      expect((await users().findOne({ _id: userId }))?.authenticationId).to.deep.equal(authId)
      expect(await unmatchedCollectionExists()).to.be.false
    })
  })
})
