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
    let assignedCount = 0;
    for await (const auth of authsCol.find({ idpAccountId: { $exists: false } })) {
      const user = await usersCol.findOne({ authenticationId: auth._id }, { projection: { username: 1 } });
      if (!user) {
        this.log(`authentication ${auth._id} has no account id and no user references it`);
        continue;
      }
      const username = String(user.username).toLowerCase();
      const isLocal = !!auth.idpId && localIdpIds.has(auth.idpId.toHexString());
      const localAccount = isLocal ? await localAccountsCol.findOne({ username }, { projection: { _id: 1 } }) : null;
      const idpAccountId = localAccount ? localAccount._id.toHexString() : username;
      await authsCol.updateOne({ _id: auth._id }, { $set: { idpAccountId } });
      assignedCount++;
      this.log(`assigned account id ${idpAccountId} to authentication ${auth._id} of user ${username}`);
    }
    this.log(`assigned account ids to ${assignedCount} authentications without id`);
    done();
  }
  catch (err) {
    this.log('error renaming authentication fields', err);
    done(err);
  }
};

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
