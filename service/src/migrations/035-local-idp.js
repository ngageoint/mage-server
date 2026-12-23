'use strict';

const { ObjectId } = require('mongodb');

module.exports.id = 'local-idp';

const authenticationsCollectionName = 'authentications';
const usersCollectionName = 'users';
const identityProvidersCollectionName = 'identity_providers';
const accountsCollectionName = 'local-idp.accounts';
const securityPolicyCollectionName = 'local-idp.policy';

/**
 * The local identity provider defaults from `local-idp.entities.ts`, in case the legacy local settings lack valid
 * account lock values
 */
const defaultAccountLock = Object.freeze({
  enabled: false,
  lockAfterInvalidLoginCount: 5,
  lockDurationSeconds: 120,
  disableAfterLockCount: 3,
});

const passwordRequirementsKeys = Object.freeze([
  'highLetters',
  'highLettersEnabled',
  'lowLetters',
  'lowLettersEnabled',
  'maxConChars',
  'maxConCharsEnabled',
  'minChars',
  'minCharsEnabled',
  'numbers',
  'numbersEnabled',
  'passwordHistoryCount',
  'passwordHistoryCountEnabled',
  'passwordMinLength',
  'passwordMinLengthEnabled',
  'restrictSpecialChars',
  'restrictSpecialCharsEnabled',
  'specialChars',
  'specialCharsEnabled',
  'customizeHelpText',
  'helpText',
]);

/**
 * Move the credentials and security status of legacy local authentication documents to local identity provider
 * accounts, and move the password policy and account lock settings of the legacy local authentication configuration to
 * the local identity provider security policy.  Remove the password policy and account lock settings from the legacy
 * local authentication configuration, because the local identity provider security policy replaces them.
 *
 * Each local account has a new `_id`, and the username of the user that references the authentication document.  The
 * authentication document retains its own `_id` and remains as the binding between the user and the local identity
 * provider, with its `id` referencing the local account `_id`.
 *
 * | legacy authentication                    | local identity provider account                 |
 * | ---------------------------------------- | ----------------------------------------------- |
 * | (`users.username`)                       | `username`                                      |
 * | `password`                               | `password`                                      |
 * | `previousPasswords`                      | `previousPasswords`, excluding current password |
 * | `security`                               | `security`                                      |
 * |                                          | `version`, `0`                                  |
 *
 * The local identity provider repository updates an account only if the account's `version` has not changed since
 * reading the account, so every account must start with a `version`.
 *
 * | legacy local configuration settings      | local identity provider security policy         |
 * | ---------------------------------------- | ----------------------------------------------- |
 * | `settings.passwordPolicy`                | `passwordRequirements`                          |
 * | `settings.accountLock.enabled`           | `accountLock.enabled`                           |
 * | `settings.accountLock.threshold`         | `accountLock.lockAfterInvalidLoginCount`        |
 * | `settings.accountLock.interval`          | `accountLock.lockDurationSeconds`               |
 * | `settings.accountLock.max`               | `accountLock.disableAfterLockCount`             |
 */
module.exports.up = async function (done) {
  try {
    await migrateSecurityPolicy(this.db, this.log);
    await migrateAccounts(this.db, this.log);
    done();
  }
  catch (err) {
    this.log('error migrating local authentication to local identity provider', err);
    done(err);
  }
};

module.exports.down = async function (done) {
  try {
    await revertSecurityPolicy(this.db, this.log);
    await revertAccounts(this.db, this.log);
    done();
  }
  catch (err) {
    this.log('error reverting local identity provider to local authentication', err);
    done(err);
  }
};

const localConfigQuery = Object.freeze({ type: 'local', name: 'local' });

async function migrateSecurityPolicy(db, log) {
  const policyCollection = db.collection(securityPolicyCollectionName);
  const configsCollection = db.collection(identityProvidersCollectionName);
  const localConfig = await configsCollection.findOne(localConfigQuery);
  const existingPolicy = await policyCollection.findOne({ _id: 1 });
  if (existingPolicy) {
    log('local identity provider security policy already exists');
  }
  else if (localConfig) {
    const settings = localConfig.settings || {};
    const policy = {
      _id: 1,
      passwordRequirements: passwordRequirementsForLegacyPolicy(settings.passwordPolicy),
      accountLock: accountLockForLegacySettings(settings.accountLock, log),
    };
    await policyCollection.insertOne(policy);
    log('migrated legacy local password policy and account lock settings to local identity provider security policy');
  }
  else {
    log('no legacy local authentication configuration exists to migrate security policy');
  }
  if (localConfig) {
    await configsCollection.updateOne(
      { _id: localConfig._id },
      { $unset: { 'settings.passwordPolicy': '', 'settings.accountLock': '' } }
    );
  }
}

/**
 * Restore the legacy password policy and account lock settings of the legacy local authentication configuration from
 * the local identity provider security policy.  Leave the security policy, which local identity provider enrollment may
 * still use.
 */
async function revertSecurityPolicy(db, log) {
  const policy = await db.collection(securityPolicyCollectionName).findOne({ _id: 1 });
  if (!policy) {
    log('no local identity provider security policy exists to restore legacy local settings');
    return;
  }
  const configsCollection = db.collection(identityProvidersCollectionName);
  const localConfig = await configsCollection.findOne(localConfigQuery);
  if (!localConfig) {
    log('no legacy local authentication configuration exists to restore security policy settings');
    return;
  }
  const requirements = policy.passwordRequirements || {};
  const passwordPolicy = passwordRequirementsKeys.reduce((legacyPolicy, key) => {
    if (requirements[key] !== undefined && requirements[key] !== null) {
      legacyPolicy[key] = requirements[key];
    }
    return legacyPolicy;
  }, {});
  passwordPolicy.customizeHelpText = !!requirements.customizeHelpText;
  const lock = policy.accountLock || {};
  const accountLock = {
    enabled: !!lock.enabled,
    threshold: lock.lockAfterInvalidLoginCount,
    interval: lock.lockDurationSeconds,
    max: lock.disableAfterLockCount,
  };
  const update = localConfig.settings && typeof localConfig.settings === 'object' ?
    { $set: { 'settings.passwordPolicy': passwordPolicy, 'settings.accountLock': accountLock } } :
    { $set: { settings: { passwordPolicy, accountLock } } };
  await configsCollection.updateOne({ _id: localConfig._id }, update);
  log('restored legacy local password policy and account lock settings from local identity provider security policy');
}

/**
 * Retain the legacy `customizeHelpText` flag along with the help text.  Migration 018 seeded every legacy policy with a
 * default help text and `customizeHelpText: false`, and the local identity provider uses the help text only when
 * `customizeHelpText` is true, so the default help text remains disabled until an administrator enables it.
 */
function passwordRequirementsForLegacyPolicy(legacyPolicy) {
  legacyPolicy = legacyPolicy || {};
  const requirements = passwordRequirementsKeys.reduce((requirements, key) => {
    if (legacyPolicy[key] !== undefined && legacyPolicy[key] !== null) {
      requirements[key] = legacyPolicy[key];
    }
    return requirements;
  }, {});
  requirements.customizeHelpText = !!legacyPolicy.customizeHelpText;
  return requirements;
}

function accountLockForLegacySettings(legacyLock, log) {
  legacyLock = legacyLock || {};
  const positiveIntegerOrDefault = (legacyKey, key) => {
    const value = Number(legacyLock[legacyKey]);
    if (Number.isSafeInteger(value) && value > 0) {
      return value;
    }
    if (legacyLock[legacyKey] !== undefined) {
      log(`replacing invalid legacy account lock setting ${legacyKey} ${legacyLock[legacyKey]} with default ${defaultAccountLock[key]}`);
    }
    return defaultAccountLock[key];
  };
  return {
    enabled: !!legacyLock.enabled,
    lockAfterInvalidLoginCount: positiveIntegerOrDefault('threshold', 'lockAfterInvalidLoginCount'),
    lockDurationSeconds: positiveIntegerOrDefault('interval', 'lockDurationSeconds'),
    disableAfterLockCount: positiveIntegerOrDefault('max', 'disableAfterLockCount'),
  };
}

/**
 * Iterate users rather than authentications, because `authentications._id` is indexed, but `users.authenticationId` is
 * not, so looking up the user of each authentication would scan the users collection for every authentication.
 * Process users in batches to limit round trips to the database.
 */
async function migrateAccounts(db, log) {
  const authsCollection = db.collection(authenticationsCollectionName);
  const usersCollection = db.collection(usersCollectionName);
  const accountsCollection = db.collection(accountsCollectionName);
  await accountsCollection.createIndex({ username: 1 }, { unique: true });
  const users = usersCollection.find(
    { authenticationId: { $exists: true } },
    { projection: { username: 1, authenticationId: 1 }, batchSize: batchSize }
  );
  const conflictingAuthIds = new Set();
  let migratedCount = 0;
  for await (const userBatch of batchesOf(users, batchSize)) {
    migratedCount += await migrateAccountsBatch(userBatch, authsCollection, accountsCollection, conflictingAuthIds, log);
  }
  log(`migrated ${migratedCount} local authentications to local identity provider accounts`);
  const unmigrated = authsCollection.find(legacyLocalAuthQuery, { projection: { _id: 1 } });
  for await (const legacyAuth of unmigrated) {
    if (!conflictingAuthIds.has(legacyAuth._id.toHexString())) {
      log(`skipping orphaned local authentication ${legacyAuth._id} that no user references`);
    }
  }
}

const legacyLocalAuthQuery = Object.freeze({ type: 'local', password: { $exists: true } });

async function migrateAccountsBatch(userBatch, authsCollection, accountsCollection, conflictingAuthIds, log) {
  const usernameByAuthId = new Map(userBatch.map(user => [ String(user.authenticationId), String(user.username).toLowerCase() ]));
  const legacyAuths = await authsCollection.find({
    ...legacyLocalAuthQuery,
    _id: { $in: userBatch.map(user => user.authenticationId) },
  }).toArray();
  if (!legacyAuths.length) {
    return 0;
  }
  const existingAccounts = await accountsCollection.find(
    { username: { $in: legacyAuths.map(legacyAuth => usernameByAuthId.get(String(legacyAuth._id))) } },
    { projection: { username: 1 } }
  ).toArray();
  const accountIdByUsername = new Map(existingAccounts.map(account => [ account.username, account._id ]));
  const accounts = [];
  const authUpdates = [];
  const now = new Date();
  for (const legacyAuth of legacyAuths) {
    const username = usernameByAuthId.get(String(legacyAuth._id));
    const existingAccountId = accountIdByUsername.get(username);
    if (existingAccountId) {
      log(`skipping local authentication ${legacyAuth._id} of user ${username} because local account ${existingAccountId} already exists`);
      conflictingAuthIds.add(legacyAuth._id.toHexString());
      continue;
    }
    const accountId = new ObjectId();
    accountIdByUsername.set(username, accountId);
    accounts.push({
      _id: accountId,
      username,
      password: legacyAuth.password,
      previousPasswords: previousPasswordsExcludingCurrent(legacyAuth),
      security: securityStatusForLegacy(legacyAuth.security),
      createdAt: legacyAuth.createdAt || now,
      lastUpdated: legacyAuth.lastUpdated || now,
      version: 0,
    });
    authUpdates.push({
      updateOne: {
        filter: { _id: legacyAuth._id },
        update: {
          $set: { id: accountId.toHexString() },
          $unset: { password: '', previousPasswords: '', security: '' },
        },
      },
    });
  }
  if (accounts.length) {
    await accountsCollection.insertMany(accounts);
    await authsCollection.bulkWrite(authUpdates, { ordered: false });
  }
  return accounts.length;
}

/**
 * Legacy local authentication added the current password hash to the front of the previous passwords, but local
 * identity provider accounts store only the passwords before the current password.
 */
function previousPasswordsExcludingCurrent(legacyAuth) {
  const previousPasswords = Array.isArray(legacyAuth.previousPasswords) ? legacyAuth.previousPasswords : [];
  return previousPasswords[0] === legacyAuth.password ? previousPasswords.slice(1) : previousPasswords.slice();
}

/**
 * Legacy local authentication considered an account locked only until the `lockedUntil` date, and cleared the
 * security status after a successful login, so an account was not locked without a `lockedUntil` date.  A local
 * identity provider account with a `null` `lockedUntil` date is locked indefinitely.
 */
function securityStatusForLegacy(legacySecurity) {
  legacySecurity = legacySecurity || {};
  const lockedUntil = legacySecurity.lockedUntil ? new Date(legacySecurity.lockedUntil) : null;
  const locked = !!legacySecurity.locked && !!lockedUntil && !isNaN(lockedUntil.getTime());
  return {
    locked,
    lockedUntil: locked ? lockedUntil : null,
    invalidLoginAttempts: nonNegativeIntegerOrZero(legacySecurity.invalidLoginAttempts),
    numberOfTimesLocked: nonNegativeIntegerOrZero(legacySecurity.numberOfTimesLocked),
  };
}

function nonNegativeIntegerOrZero(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/**
 * Restore the credentials and security status of local identity provider accounts to the local authentication
 * documents that reference them by `id`, and delete those accounts.  Leave accounts that have no
 * corresponding local authentication, such as accounts that local identity provider enrollment created.
 *
 * Iterate authentications rather than accounts, because `local-idp.accounts._id` is indexed, but `authentications.id`
 * is not.  Process authentications in batches to limit round trips to the database.
 */
async function revertAccounts(db, log) {
  const authsCollection = db.collection(authenticationsCollectionName);
  const accountsCollection = db.collection(accountsCollectionName);
  const legacyAuths = authsCollection.find(
    { type: 'local', id: { $exists: true } },
    { projection: { _id: 1, id: 1 }, batchSize: batchSize }
  );
  let revertedCount = 0;
  for await (const authBatch of batchesOf(legacyAuths, batchSize)) {
    const accountIds = authBatch.filter(x => ObjectId.isValid(x.id)).map(x => new ObjectId(x.id));
    const accounts = await accountsCollection.find({ _id: { $in: accountIds } }).toArray();
    if (!accounts.length) {
      continue;
    }
    const authIdByAccountId = new Map(authBatch.map(x => [ String(x.id), x._id ]));
    const authUpdates = accounts.map(account => {
      const previousPasswords = Array.isArray(account.previousPasswords) ? account.previousPasswords : [];
      return {
        updateOne: {
          filter: { _id: authIdByAccountId.get(account._id.toHexString()) },
          update: {
            $set: {
              password: account.password,
              previousPasswords: [ account.password, ...previousPasswords ],
              security: account.security || {},
            },
            $unset: { id: '' },
          },
        },
      };
    });
    await authsCollection.bulkWrite(authUpdates, { ordered: false });
    await accountsCollection.deleteMany({ _id: { $in: accounts.map(x => x._id) } });
    revertedCount += accounts.length;
  }
  const remainingCount = await accountsCollection.countDocuments();
  if (remainingCount) {
    log(`leaving ${remainingCount} local accounts that have no corresponding local authentication`);
  }
  log(`reverted ${revertedCount} local identity provider accounts to local authentications`);
}

const batchSize = 1000;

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
