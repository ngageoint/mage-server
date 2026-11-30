'use strict';

module.exports.id = 'identity-providers';

const legacyCollectionName = 'authenticationconfigurations';
const collectionName = 'identity_providers';
const legacyIndexKey = { name: 1, type: 1 };
const indexKey = { name: 1 };

/**
 * Rename the `authenticationconfigurations` collection to `identity_providers`, and replace the unique index on
 * `name` and `type` with a unique index on only `name`.
 *
 * Mongoose may create the empty `identity_providers` collection and its indexes before migrations run, because the
 * legacy authentication configuration model references the new collection, so an empty `identity_providers` collection
 * may already exist.
 */
module.exports.up = async function (done) {
  try {
    const legacyCollection = await findCollection(this.db, legacyCollectionName);
    if (legacyCollection) {
      await ensureUniqueNames(legacyCollection);
      await dropIfEmpty(this.db, collectionName, legacyCollectionName);
      await legacyCollection.rename(collectionName);
      this.log(`renamed collection ${legacyCollectionName} to ${collectionName}`);
    }
    else {
      this.log(`collection ${legacyCollectionName} does not exist to rename`);
    }
    const collection = this.db.collection(collectionName);
    await collection.createIndex(indexKey, { unique: true });
    await dropIndexWithKey(collection, legacyIndexKey, this.log);
    done();
  }
  catch (err) {
    this.log(`error migrating ${legacyCollectionName} to ${collectionName}`, err);
    done(err);
  }
};

module.exports.down = async function (done) {
  try {
    const collection = await findCollection(this.db, collectionName);
    if (collection) {
      await dropIfEmpty(this.db, legacyCollectionName, collectionName);
      await collection.rename(legacyCollectionName);
      this.log(`renamed collection ${collectionName} to ${legacyCollectionName}`);
    }
    else {
      this.log(`collection ${collectionName} does not exist to rename`);
    }
    const legacyCollection = this.db.collection(legacyCollectionName);
    await legacyCollection.createIndex(legacyIndexKey, { unique: true });
    await dropIndexWithKey(legacyCollection, indexKey, this.log);
    done();
  }
  catch (err) {
    this.log(`error reverting ${collectionName} to ${legacyCollectionName}`, err);
    done(err);
  }
};

async function findCollection(db, name) {
  const collections = await db.listCollections({ name }, { nameOnly: true }).toArray();
  return collections.length ? db.collection(name) : null;
}

/**
 * Fail before modifying anything if multiple documents have the same name, because the new unique index would fail.
 */
async function ensureUniqueNames(collection) {
  const duplicates = await collection.aggregate([
    { $group: { _id: '$name', count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
  ]).toArray();
  if (duplicates.length) {
    const names = duplicates.map(x => x._id).join(', ');
    throw new Error(`cannot create unique index on ${collectionName} name because multiple ${collectionName} have the same name: ${names}`);
  }
}

/**
 * Drop the target collection of a rename if it exists and is empty, or fail if it contains documents.
 */
async function dropIfEmpty(db, targetName, sourceName) {
  const target = await findCollection(db, targetName);
  if (!target) {
    return;
  }
  const count = await target.countDocuments();
  if (count > 0) {
    throw new Error(`cannot rename ${sourceName} to ${targetName} because ${targetName} already contains ${count} documents`);
  }
  await target.drop();
}

async function dropIndexWithKey(collection, key, log) {
  const indexes = await collection.indexes();
  const keyJson = JSON.stringify(key);
  const index = indexes.find(x => JSON.stringify(x.key) === keyJson);
  if (index) {
    await collection.dropIndex(index.name);
    log(`dropped index ${index.name} from ${collection.collectionName}`);
  }
}
