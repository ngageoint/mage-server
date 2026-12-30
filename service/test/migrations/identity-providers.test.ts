import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { Collection, Db, Document, ObjectId } from 'mongodb'
import * as mongoTest from '../mongo.test'
import * as migration from '../../lib/migrations/033-identity-providers'

const legacyCollectionName = 'authenticationconfigurations'
const collectionName = 'identity_providers'

describe('identity providers migration', function() {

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

  async function collectionExists(name: string): Promise<boolean> {
    return (await db.listCollections({ name }).toArray()).length > 0
  }

  async function indexKeys(collection: Collection): Promise<{ key: Document, unique: boolean }[]> {
    const indexes = await collection.indexes()
    return indexes.filter(x => x.name !== '_id_').map(x => ({ key: x.key, unique: !!x.unique }))
  }

  /**
   * Create the legacy collection with the unique index the legacy model defined.
   */
  async function createLegacyCollection(...docs: Document[]): Promise<Document[]> {
    const legacyCollection = await db.createCollection(legacyCollectionName)
    await legacyCollection.createIndex({ name: 1, type: 1 }, { unique: true })
    const docsWithIds = docs.map(doc => ({ _id: new ObjectId(), ...doc }))
    if (docsWithIds.length) {
      await legacyCollection.insertMany(docsWithIds)
    }
    return docsWithIds
  }

  afterEach(async function() {
    for (const name of [ legacyCollectionName, collectionName ]) {
      if (await collectionExists(name)) {
        await db.dropCollection(name)
      }
    }
  })

  it('has a migration id', function() {
    expect(migration.id).to.equal('identity-providers')
  })

  describe('migrate up', function() {

    const legacyDocs = [
      { name: 'local', type: 'local', title: 'Mage Username/Password', settings: { devicesReqAdmin: { enabled: true } } },
      { name: 'google', type: 'openidconnect', title: 'Google', settings: { clientID: 'abc123' } },
      { name: 'corporate', type: 'ldap', title: 'Corporate', enabled: false },
    ]

    it('renames the collection and retains all documents', async function() {

      const expectedDocs = await createLegacyCollection(...legacyDocs)

      await migrateUp()

      expect(await collectionExists(legacyCollectionName)).to.be.false
      const docs = await db.collection(collectionName).find().sort({ _id: 1 }).toArray()
      expect(docs).to.deep.equal(expectedDocs)
    })

    it('replaces the unique name and type index with a unique name index', async function() {

      await createLegacyCollection(...legacyDocs)

      await migrateUp()

      const collection = db.collection(collectionName)
      expect(await indexKeys(collection)).to.deep.equal([ { key: { name: 1 }, unique: true } ])
      let caught: any = null
      await collection.insertOne({ name: 'local', type: 'saml' }).catch(err => caught = err)
      expect(caught?.code).to.equal(11000)
    })

    it('replaces an empty collection mongoose created before migrating', async function() {

      const expectedDocs = await createLegacyCollection(...legacyDocs)
      const preCreated = await db.createCollection(collectionName)
      await preCreated.createIndex({ name: 1 }, { unique: true })

      await migrateUp()

      const docs = await db.collection(collectionName).find().sort({ _id: 1 }).toArray()
      expect(docs).to.deep.equal(expectedDocs)
      expect(await indexKeys(db.collection(collectionName))).to.deep.equal([ { key: { name: 1 }, unique: true } ])
    })

    it('fails without modifying collections when the new collection has documents', async function() {

      const expectedDocs = await createLegacyCollection(...legacyDocs)
      await db.collection(collectionName).insertOne({ name: 'unexpected', type: 'local' })

      let caught: unknown = null
      await migrateUp().catch(err => caught = err)

      expect(caught).to.be.instanceOf(Error)
      expect((caught as Error).message).to.contain('already contains 1 documents')
      expect(await db.collection(legacyCollectionName).find().sort({ _id: 1 }).toArray()).to.deep.equal(expectedDocs)
      expect(await indexKeys(db.collection(legacyCollectionName))).to.deep.equal([ { key: { name: 1, type: 1 }, unique: true } ])
      expect(await db.collection(collectionName).countDocuments()).to.equal(1)
    })

    it('fails without modifying collections when multiple documents have the same name', async function() {

      const expectedDocs = await createLegacyCollection(
        { name: 'corporate', type: 'ldap' },
        { name: 'corporate', type: 'saml' },
        { name: 'local', type: 'local' },
      )

      let caught: unknown = null
      await migrateUp().catch(err => caught = err)

      expect(caught).to.be.instanceOf(Error)
      expect((caught as Error).message).to.contain('corporate')
      expect(await collectionExists(collectionName)).to.be.false
      expect(await db.collection(legacyCollectionName).find().sort({ _id: 1 }).toArray()).to.deep.equal(expectedDocs)
      expect(await indexKeys(db.collection(legacyCollectionName))).to.deep.equal([ { key: { name: 1, type: 1 }, unique: true } ])
    })

    it('creates the unique name index when the legacy collection does not exist', async function() {

      await migrateUp()

      expect(await collectionExists(legacyCollectionName)).to.be.false
      expect(await indexKeys(db.collection(collectionName))).to.deep.equal([ { key: { name: 1 }, unique: true } ])
    })
  })

  describe('migrate down', function() {

    it('restores the legacy collection and index', async function() {

      const expectedDocs = await createLegacyCollection(
        { name: 'local', type: 'local', title: 'Mage Username/Password' },
        { name: 'google', type: 'openidconnect', title: 'Google' },
      )

      await migrateUp()
      await migrateDown()

      expect(await collectionExists(collectionName)).to.be.false
      const legacyCollection = db.collection(legacyCollectionName)
      expect(await legacyCollection.find().sort({ _id: 1 }).toArray()).to.deep.equal(expectedDocs)
      expect(await indexKeys(legacyCollection)).to.deep.equal([ { key: { name: 1, type: 1 }, unique: true } ])
    })
  })
})
