'use strict';

module.exports.id = 'rename-authentication-fields';

const authenticationsCollectionName = 'authentications';
const usersCollectionName = 'users';
const identityProvidersCollectionName = 'identity_providers';
const localAccountsCollectionName = 'local-idp.accounts';

/**
 * Rename the fields of authentication documents to match the `UserIdentity` entity.
 *
 * | legacy authentication           | authentication  |
 * | ------------------------------- | --------------- |
 * | `id`                            | `idpAccountId`  |
 * | `authenticationConfigurationId` | `idpId`         |
 *
 * The legacy `id` is the identifier of the account native to the identity provider, such as the profile ID from an
 * OAuth provider, or the `_id` of a local identity provider account.  Every authentication of a user must have an
 * `idpAccountId`, so for an authentication without `id`, assign the `_id` of the local account with the user's
 * username if the authentication references the local identity provider, or otherwise, the user's username.  An
 * authentication that no user references remains without `idpAccountId`, and the next migration moves it to the
 * unmatched authentications collection.
 */
module.exports.up = async function (done) {
  try {
    const authsCol = this.db.collection(authenticationsCollectionName);
    const renamedAccountIds = await authsCol.updateMany({ id: { $exists: true } }, { $rename: { id: 'idpAccountId' } });
    const renamedIdpIds = await authsCol.updateMany({ authenticationConfigurationId: { $exists: true } }, { $rename: { authenticationConfigurationId: 'idpId' } });
    this.log(`renamed id to idpAccountId on ${renamedAccountIds.modifiedCount} authentications, and authenticationConfigurationId to idpId on ${renamedIdpIds.modifiedCount} authentications`);

    const usersCol = this.db.collection(usersCollectionName);
    const localAccountsCol = this.db.collection(localAccountsCollectionName);
    const localIdps = await this.db.collection(identityProvidersCollectionName).find({ type: 'local' }, { projection: { _id: 1 } }).toArray();
    const localIdpIds = new Set(localIdps.map(x => x._id.toHexString()));
    // iterate users rather than authentications, because users.authenticationId is not indexed
    const users = usersCol.find(
      { authenticationId: { $exists: true } },
      { projection: { username: 1, authenticationId: 1 }, batchSize }
    );
    let assignedCount = 0;
    for await (const userBatch of batchesOf(users, batchSize)) {
      assignedCount += await assignAccountIdsBatch(userBatch, authsCol, localAccountsCol, localIdpIds, this.log);
    }
    for await (const auth of authsCol.find({ idpAccountId: { $exists: false } }, { projection: { _id: 1 } })) {
      this.log(`authentication ${auth._id} has no account id and no user references it`);
    }
    this.log(`assigned account ids to ${assignedCount} authentications without id`);
    done();
  }
  catch (err) {
    this.log('error renaming authentication fields', err);
    done(err);
  }
};

const batchSize = 1000;

async function assignAccountIdsBatch(userBatch, authsCol, localAccountsCol, localIdpIds, log) {
  const usernameByAuthId = new Map(userBatch.map(user => [ String(user.authenticationId), String(user.username).toLowerCase() ]));
  const auths = await authsCol.find(
    { _id: { $in: userBatch.map(user => user.authenticationId) }, idpAccountId: { $exists: false } },
    { projection: { _id: 1, idpId: 1 } }
  ).toArray();
  if (!auths.length) {
    return 0;
  }
  const isLocal = auth => !!auth.idpId && localIdpIds.has(auth.idpId.toHexString());
  const localUsernames = auths.filter(isLocal).map(auth => usernameByAuthId.get(String(auth._id)));
  const localAccounts = localUsernames.length ?
    await localAccountsCol.find({ username: { $in: localUsernames } }, { projection: { _id: 1, username: 1 } }).toArray() :
    [];
  const localAccountIdByUsername = new Map(localAccounts.map(x => [ x.username, x._id.toHexString() ]));
  const updates = auths.map(auth => {
    const username = usernameByAuthId.get(String(auth._id));
    const localAccountId = isLocal(auth) ? localAccountIdByUsername.get(username) : null;
    const idpAccountId = localAccountId || username;
    log(`assigned account id ${idpAccountId} to authentication ${auth._id} of user ${username}`);
    return { updateOne: { filter: { _id: auth._id }, update: { $set: { idpAccountId } } } };
  });
  await authsCol.bulkWrite(updates, { ordered: false });
  return updates.length;
}

/**
 * Collect the documents of the given cursor into arrays of at most the given size.
 */
async function* batchesOf(cursor, size) {
  let batch = [];
  for await (const doc of cursor) {
    batch.push(doc);
    if (batch.length === size) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) {
    yield batch;
  }
}

/**
 * Rename the fields back.  Authentications that had no `id` before migrating up retain the account ID that migrating
 * up assigned as their `id`.
 */
module.exports.down = async function (done) {
  try {
    const authsCol = this.db.collection(authenticationsCollectionName);
    const renamedAccountIds = await authsCol.updateMany({ idpAccountId: { $exists: true } }, { $rename: { idpAccountId: 'id' } });
    const renamedIdpIds = await authsCol.updateMany({ idpId: { $exists: true } }, { $rename: { idpId: 'authenticationConfigurationId' } });
    this.log(`renamed idpAccountId to id on ${renamedAccountIds.modifiedCount} authentications, and idpId to authenticationConfigurationId on ${renamedIdpIds.modifiedCount} authentications`);
    done();
  }
  catch (err) {
    this.log('error reverting authentication field names', err);
    done(err);
  }
};
