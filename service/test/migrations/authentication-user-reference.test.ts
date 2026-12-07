import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { Db, Document, ObjectId } from 'mongodb'
import * as mongoTest from '../mongo.test'
import * as migration from '../../lib/migrations/038-authentication-user-reference'

describe('authentication user reference migration', function() {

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
  const unmatched = () => db.collection('unmatched_authentications')

  const idpId = new ObjectId()

  afterEach(async function() {
    await Promise.all([ auths(), users() ].map(x => x.deleteMany({})))
    await unmatched().drop().catch(() => {})
    await auths().dropIndexes().catch(() => {})
  })

  async function insertUserWithAuth(username: string, auth: Document = {}): Promise<{ authId: ObjectId, userId: ObjectId }> {
    const authId = (await auths().insertOne({ idpId, idpAccountId: username, ...auth })).insertedId
    const userId = (await users().insertOne({ username, authenticationId: authId })).insertedId
    return { authId, userId }
  }

  async function unmatchedCollectionExists(): Promise<boolean> {
    const collections = await db.listCollections({ name: 'unmatched_authentications' }).toArray()
    return collections.length > 0
  }

  it('has a migration id', function() {
    expect(migration.id).to.equal('authentication-user-reference')
  })

  describe('migrate up', function() {

    it('references the user from the authentication and removes the reference from the user', async function() {

      const squidward = await insertUserWithAuth('squidward')
      const patrick = await insertUserWithAuth('patrick')

      await migrateUp()

      expect(await auths().findOne({ _id: squidward.authId })).to.deep.equal({ _id: squidward.authId, idpId, idpAccountId: 'squidward', userId: squidward.userId })
      expect(await auths().findOne({ _id: patrick.authId })).to.deep.equal({ _id: patrick.authId, idpId, idpAccountId: 'patrick', userId: patrick.userId })
      expect(await users().findOne({ _id: squidward.userId })).to.deep.equal({ _id: squidward.userId, username: 'squidward' })
      expect(await users().findOne({ _id: patrick.userId })).to.deep.equal({ _id: patrick.userId, username: 'patrick' })
      expect(await unmatchedCollectionExists()).to.be.false
    })

    it('removes a null or dangling reference from the user', async function() {

      const unbound = (await users().insertOne({ username: 'unbound', authenticationId: null })).insertedId
      const dangling = (await users().insertOne({ username: 'dangling', authenticationId: new ObjectId() })).insertedId

      await migrateUp()

      expect(await users().findOne({ _id: unbound })).to.deep.equal({ _id: unbound, username: 'unbound' })
      expect(await users().findOne({ _id: dangling })).to.deep.equal({ _id: dangling, username: 'dangling' })
      expect(await auths().countDocuments()).to.equal(0)
    })

    it('moves an authentication that multiple users reference', async function() {

      const { authId, userId } = await insertUserWithAuth('squidward')
      const otherUserId = (await users().insertOne({ username: 'patrick', authenticationId: authId })).insertedId

      await migrateUp()

      expect(await auths().countDocuments()).to.equal(0)
      expect(await unmatched().findOne({ _id: authId })).to.deep.equal({
        _id: authId, idpId, idpAccountId: 'squidward', unmatched: { reason: 'shared-authentication', userIds: [ userId, otherUserId ] }
      })
      expect(await users().countDocuments({ authenticationId: { $exists: true } })).to.equal(0)
    })

    it('moves an authentication that no user references', async function() {

      const authId = (await auths().insertOne({ idpId, idpAccountId: 'orphan' })).insertedId

      await migrateUp()

      expect(await auths().countDocuments()).to.equal(0)
      expect(await unmatched().findOne({ _id: authId })).to.deep.include({ unmatched: { reason: 'no-user', userId: null } })
    })

    it('allows only one authentication for a user', async function() {

      const { userId } = await insertUserWithAuth('squidward')
      await migrateUp()

      const duplicate = await auths().insertOne({ idpId: new ObjectId(), idpAccountId: 'squidward', userId }).catch(err => err)

      expect(duplicate).to.have.property('code', 11000)
    })

    it('uses the index to find the authentication of a user', async function() {

      const { userId } = await insertUserWithAuth('squidward')
      await migrateUp()

      const plan = await auths().find({ userId }).explain('queryPlanner')

      expect(JSON.stringify(plan.queryPlanner.winningPlan)).to.include('userId_1')
    })
  })

  describe('migrate down', function() {

    it('restores the reference from the user and removes the reference from the authentication', async function() {

      const squidward = await insertUserWithAuth('squidward')
      const unbound = (await users().insertOne({ username: 'unbound' })).insertedId
      await migrateUp()

      await migrateDown()

      expect(await users().findOne({ _id: squidward.userId })).to.deep.equal({ _id: squidward.userId, username: 'squidward', authenticationId: squidward.authId })
      expect(await users().findOne({ _id: unbound })).to.deep.equal({ _id: unbound, username: 'unbound', authenticationId: null })
      expect(await auths().findOne({ _id: squidward.authId })).to.deep.equal({ _id: squidward.authId, idpId, idpAccountId: 'squidward' })
      expect((await auths().indexes()).map(x => x.name)).to.deep.equal([ '_id_' ])
    })

    it('restores a shared authentication and the references from its users', async function() {

      const { authId, userId } = await insertUserWithAuth('squidward')
      const otherUserId = (await users().insertOne({ username: 'patrick', authenticationId: authId })).insertedId
      await migrateUp()

      await migrateDown()

      expect(await auths().findOne({ _id: authId })).to.deep.equal({ _id: authId, idpId, idpAccountId: 'squidward' })
      expect((await users().findOne({ _id: userId }))?.authenticationId).to.deep.equal(authId)
      expect((await users().findOne({ _id: otherUserId }))?.authenticationId).to.deep.equal(authId)
      expect(await unmatchedCollectionExists()).to.be.false
    })

    it('leaves authentications without users for the previous migration to restore', async function() {

      const authId = (await auths().insertOne({ idpId, idpAccountId: 'orphan' })).insertedId
      await migrateUp()

      await migrateDown()

      expect(await unmatched().findOne({ _id: authId })).to.deep.include({ unmatched: { reason: 'no-user', userId: null } })
      expect(await auths().countDocuments()).to.equal(0)
    })
  })
})
