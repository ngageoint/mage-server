'use strict';

module.exports.id = 'remove-authentication-type';

const authenticationsCollectionName = 'authentications';
const unmatchedCollectionName = 'unmatched_authentications';
const usersCollectionName = 'users';
const identityProvidersCollectionName = 'identity_providers';

/**
 * Sign-in finds the authentication by identity provider and account ID.  Counting the users of an identity provider uses
 * the prefix of the index.  The index is unique, so only one user can authenticate with a given identity provider
 * account.
 */
const authenticationIndex = Object.freeze({ key: { idpId: 1, idpAccountId: 1 }, name: 'idpId_1_idpAccountId_1' });

const UnmatchedReason = Object.freeze({
  /**
   * The authentication references no identity provider, or references one that does not exist.
   */
  NoIdentityProvider: 'no-identity-provider',
  /**
   * No user references the authentication.  Previous versions could leave such authentications behind.
   */
  NoUser: 'no-user',
  /**
   * Another authentication references the same identity provider account, so the migration cannot determine which user
   * the account belongs to.
   */
  DuplicateIdentity: 'duplicate-identity',
});

/**
 * Previous versions copied a `type` to each authentication.  For OAuth and local authentications the `type` is the type
 * of the identity provider, while for OpenID Connect, SAML, and LDAP authentications the `type` is the name of the
 * identity provider.  The application now reads the type from the identity provider the authentication references, so
 * the stored `type` is no longer necessary.
 *
 * Move the authentications that reference no existing identity provider, e.g., because an admin deleted the provider,
 * to the `unmatched_authentications` collection, along with authentications that no user references, and
 * authentications that reference the same identity provider account as another authentication, so an admin can examine
 * them.  The documents in that collection retain their original `_id` and `type`, and add an `unmatched` object with the
 * `reason` and the `userId` of the user that referenced the authentication, if any.  The migration removes the reference
 * from the user, so the user has no authentication and cannot sign in until an admin links the user to an identity
 * provider.  The migration creates the collection only if it finds authentications to move.
 *
 * Finally, add a unique index that supports finding authentications by identity provider account, and counting the
 * users of an identity provider.
 */
module.exports.up = async function (done) {
  try {
    const authsCol = this.db.collection(authenticationsCollectionName);
    const unmatchedCol = this.db.collection(unmatchedCollectionName);
    const usersCol = this.db.collection(usersCollectionName);
    const idps = await this.db.collection(identityProvidersCollectionName).find({}, { projection: { _id: 1 } }).toArray();
    const idpIds = new Set(idps.map(x => x._id.toHexString()));
    const userIdsByAuthId = new Map();
    const users = usersCol.find({ authenticationId: { $ne: null } }, { projection: { authenticationId: 1 } });
    const unmatchedCounts = { [UnmatchedReason.NoIdentityProvider]: 0, [UnmatchedReason.NoUser]: 0, [UnmatchedReason.DuplicateIdentity]: 0 };

    /**
     * Insert before deleting, and replace any existing document, so running the migration again after a failure does
     * not lose the authentication.
     */
    const moveToUnmatched = async (auth, reason, userId) => {
      await unmatchedCol.replaceOne({ _id: auth._id }, { ...auth, unmatched: { reason, userId } }, { upsert: true });
      await authsCol.deleteOne({ _id: auth._id });
      if (userId) {
        await usersCol.updateOne({ _id: userId, authenticationId: auth._id }, { $set: { authenticationId: null } });
      }
      unmatchedCounts[reason]++;
    }

    for await (const user of users) {
      userIdsByAuthId.set(user.authenticationId.toHexString(), user._id);
    }

    const auths = authsCol.find({});
    for await (const auth of auths) {
      const userId = userIdsByAuthId.get(auth._id.toHexString()) || null;
      if (!userId) {
        await moveToUnmatched(auth, UnmatchedReason.NoUser, null);
        continue;
      }
      if (auth.idpId && idpIds.has(auth.idpId.toHexString())) {
        continue;
      }
      await moveToUnmatched(auth, UnmatchedReason.NoIdentityProvider, userId);
      this.log(`moved authentication ${auth._id} of type ${auth.type} for user ${userId} to ${unmatchedCollectionName} because it references no identity provider`);
    }

    const duplicates = authsCol.aggregate([
      { $group: { _id: { idpId: '$idpId', idpAccountId: '$idpAccountId' }, authIds: { $push: '$_id' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
    ]);
    for await (const duplicate of duplicates) {
      for (const authId of duplicate.authIds) {
        const auth = await authsCol.findOne({ _id: authId });
        const userId = userIdsByAuthId.get(authId.toHexString()) || null;
        await moveToUnmatched(auth, UnmatchedReason.DuplicateIdentity, userId);
        this.log(`moved authentication ${authId} for user ${userId} to ${unmatchedCollectionName} because ${duplicate.count} authentications reference account ${duplicate._id.idpAccountId} of identity provider ${duplicate._id.idpId}`);
      }
    }

    const removed = await authsCol.updateMany({ type: { $exists: true } }, { $unset: { type: '' } });
    await authsCol.createIndex(authenticationIndex.key, { name: authenticationIndex.name, unique: true });
    this.log(`removed type from ${removed.modifiedCount} authentications, and moved ${unmatchedCounts[UnmatchedReason.NoIdentityProvider]} authentications with no identity provider, ` +
      `${unmatchedCounts[UnmatchedReason.NoUser]} authentications with no user, and ${unmatchedCounts[UnmatchedReason.DuplicateIdentity]} authentications with duplicate identities to ${unmatchedCollectionName}`);
    done();
  }
  catch (err) {
    this.log('error removing type from authentications', err);
    done(err);
  }
};

/**
 * Move the unmatched authentications back, restore the references from their users, and restore the `type` of each
 * authentication from the identity provider it references, as previous versions stored it.  Down migrations of earlier
 * migrations, e.g., `035-local-idp`, find local authentications by `type`.
 */
module.exports.down = async function (done) {
  try {
    const authsCol = this.db.collection(authenticationsCollectionName);
    const usersCol = this.db.collection(usersCollectionName);
    const unmatchedCol = this.db.collection(unmatchedCollectionName);
    const idps = await this.db.collection(identityProvidersCollectionName).find({}, { projection: { name: 1, type: 1 } }).toArray();

    await dropIndexIfExists(authsCol, authenticationIndex.name);

    let restoredCount = 0;
    for await (const { unmatched, ...auth } of unmatchedCol.find({})) {
      await authsCol.replaceOne({ _id: auth._id }, auth, { upsert: true });
      if (unmatched && unmatched.userId) {
        await usersCol.updateOne({ _id: unmatched.userId, authenticationId: null }, { $set: { authenticationId: auth._id } });
      }
      await unmatchedCol.deleteOne({ _id: auth._id });
      restoredCount++;
    }
    if (restoredCount) {
      await unmatchedCol.drop();
    }

    let typedCount = 0;
    for (const idp of idps) {
      const result = await authsCol.updateMany(
        { idpId: idp._id, type: { $exists: false } },
        { $set: { type: legacyTypeForIdentityProvider(idp) } });
      typedCount += result.modifiedCount;
    }
    const untyped = await authsCol.countDocuments({ type: { $exists: false } });
    if (untyped) {
      this.log(`${untyped} authentications reference no identity provider, so they have no type`);
    }
    this.log(`restored ${restoredCount} authentications from ${unmatchedCollectionName} and restored type to ${typedCount} authentications`);
    done();
  }
  catch (err) {
    this.log('error restoring type to authentications', err);
    done(err);
  }
};

async function dropIndexIfExists(collection, name) {
  if (await collection.indexExists(name)) {
    await collection.dropIndex(name);
  }
}

function legacyTypeForIdentityProvider(idp) {
  return idp.type === 'local' || idp.type === 'oauth' ? idp.type : idp.name;
}
