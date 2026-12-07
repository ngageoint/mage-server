'use strict';

module.exports.id = 'authentication-user-reference';

const authenticationsCollectionName = 'authentications';
const unmatchedCollectionName = 'unmatched_authentications';
const usersCollectionName = 'users';

/**
 * Each user has at most one authentication.  Relax the index to `{ userId: 1, idpId: 1 }` to allow a user to have an
 * authentication for each of multiple identity providers.
 */
const userIndex = Object.freeze({ key: { userId: 1 }, name: 'userId_1' });

const UnmatchedReason = Object.freeze({
  /**
   * No user references the authentication.
   */
  NoUser: 'no-user',
  /**
   * Multiple users reference the authentication, so the migration cannot determine which user the authentication
   * belongs to.
   */
  SharedAuthentication: 'shared-authentication',
});

/**
 * Reverse the reference between users and authentications, so each authentication references its user by `userId`,
 * and remove `authenticationId` from users.  This keeps authentication details out of the user document.
 *
 * Move authentications that multiple users reference, and authentications that no user references, to the
 * `unmatched_authentications` collection, as the migration `037-remove-authentication-type` does.  The `unmatched`
 * object of a shared authentication has the `userIds` of the users that referenced it.  Finally, add a unique index on
 * `userId`, so each user has at most one authentication.
 */
module.exports.up = async function (done) {
  try {
    const authsCol = this.db.collection(authenticationsCollectionName);
    const usersCol = this.db.collection(usersCollectionName);
    const unmatchedCol = this.db.collection(unmatchedCollectionName);

    const moveToUnmatched = async (auth, unmatched) => {
      await unmatchedCol.replaceOne({ _id: auth._id }, { ...auth, unmatched }, { upsert: true });
      await authsCol.deleteOne({ _id: auth._id });
    };

    const references = usersCol.aggregate([
      { $match: { authenticationId: { $ne: null } } },
      { $group: { _id: '$authenticationId', userIds: { $push: '$_id' } } },
    ]);
    let linkedCount = 0;
    let sharedCount = 0;
    for await (const { _id: authId, userIds } of references) {
      if (userIds.length > 1) {
        const auth = await authsCol.findOne({ _id: authId });
        if (auth) {
          await moveToUnmatched(auth, { reason: UnmatchedReason.SharedAuthentication, userIds });
          sharedCount++;
          this.log(`moved authentication ${authId} to ${unmatchedCollectionName} because users ${userIds.join(', ')} reference it`);
        }
        continue;
      }
      const linked = await authsCol.updateOne({ _id: authId }, { $set: { userId: userIds[0] } });
      if (linked.matchedCount) {
        linkedCount++;
      }
      else {
        this.log(`user ${userIds[0]} references authentication ${authId}, which does not exist`);
      }
    }

    let noUserCount = 0;
    for await (const auth of authsCol.find({ userId: { $exists: false } })) {
      await moveToUnmatched(auth, { reason: UnmatchedReason.NoUser, userId: null });
      noUserCount++;
      this.log(`moved authentication ${auth._id} to ${unmatchedCollectionName} because no user references it`);
    }

    await authsCol.createIndex(userIndex.key, { name: userIndex.name, unique: true });
    const unlinked = await usersCol.updateMany({ authenticationId: { $exists: true } }, { $unset: { authenticationId: '' } });
    this.log(`linked ${linkedCount} authentications to users, removed authenticationId from ${unlinked.modifiedCount} users, and moved ` +
      `${sharedCount} shared authentications and ${noUserCount} authentications with no user to ${unmatchedCollectionName}`);
    done();
  }
  catch (err) {
    this.log('error reversing the reference between users and authentications', err);
    done(err);
  }
};

/**
 * Restore `authenticationId` to users from the `userId` of authentications, and restore the shared authentications
 * this migration moved.  Leave the authentications without users in the unmatched collection, where the down
 * migration of `037-remove-authentication-type` restores them.
 */
module.exports.down = async function (done) {
  try {
    const authsCol = this.db.collection(authenticationsCollectionName);
    const usersCol = this.db.collection(usersCollectionName);
    const unmatchedCol = this.db.collection(unmatchedCollectionName);

    if (await authsCol.indexExists(userIndex.name)) {
      await authsCol.dropIndex(userIndex.name);
    }
    await usersCol.updateMany({ authenticationId: { $exists: false } }, { $set: { authenticationId: null } });
    let linkedCount = 0;
    for await (const auth of authsCol.find({ userId: { $exists: true } }, { projection: { userId: 1 } })) {
      await usersCol.updateOne({ _id: auth.userId }, { $set: { authenticationId: auth._id } });
      linkedCount++;
    }
    await authsCol.updateMany({ userId: { $exists: true } }, { $unset: { userId: '' } });

    let restoredCount = 0;
    for await (const { unmatched, ...auth } of unmatchedCol.find({ 'unmatched.reason': UnmatchedReason.SharedAuthentication })) {
      await authsCol.replaceOne({ _id: auth._id }, auth, { upsert: true });
      await usersCol.updateMany({ _id: { $in: unmatched.userIds }, authenticationId: null }, { $set: { authenticationId: auth._id } });
      await unmatchedCol.deleteOne({ _id: auth._id });
      restoredCount++;
    }
    if (restoredCount && await unmatchedCol.countDocuments() === 0) {
      await unmatchedCol.drop();
    }
    this.log(`restored authenticationId to ${linkedCount} users, and restored ${restoredCount} shared authentications from ${unmatchedCollectionName}`);
    done();
  }
  catch (err) {
    this.log('error restoring the reference from users to authentications', err);
    done(err);
  }
};
