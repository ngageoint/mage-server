'use strict';

const { ObjectId } = require('mongodb');

module.exports.id = "user-enrollment-policy";

const collectionName = 'authenticationconfigurations';
const defaultRoleName = 'USER_ROLE';

/**
 * Move the legacy user enrollment settings from the protocol-specific `settings` of each authentication configuration
 * to the `userEnrollmentPolicy` structure, and assign the `USER_ROLE` role, which legacy authentication strategies
 * assigned to new users.
 *
 * | legacy setting                 | user enrollment policy    |
 * | ------------------------------ | ------------------------- |
 * | `settings.usersReqAdmin`       | `accountApprovalRequired` |
 * | (role `USER_ROLE`)             | `assignRole`              |
 * | `settings.newUserTeams`        | `assignToTeams`           |
 * | `settings.newUserEvents`       | `assignToEvents`          |
 */
module.exports.up = async function (done) {
  try {
    const role = await this.db.collection('roles').findOne({ name: defaultRoleName });
    if (!role) {
      throw new Error(`role ${defaultRoleName} does not exist to assign to user enrollment policies`);
    }
    const authConfigsCol = this.db.collection(collectionName);
    const authConfigs = await authConfigsCol.find({ userEnrollmentPolicy: { $exists: false } }).toArray();
    const updates = authConfigs.map(authConfig => {
      const settings = authConfig.settings || {};
      // match the legacy behavior that requires approval when the setting is absent
      const usersReqAdmin = settings.usersReqAdmin || { enabled: true };
      const userEnrollmentPolicy = {
        accountApprovalRequired: !!usersReqAdmin.enabled,
        assignRole: role._id,
        assignToTeams: teamIdsForSetting(settings.newUserTeams, authConfig, this.log),
        assignToEvents: eventIdsForSetting(settings.newUserEvents, authConfig, this.log),
      };
      return {
        updateOne: {
          filter: { _id: authConfig._id },
          update: {
            $set: { userEnrollmentPolicy },
            $unset: { 'settings.usersReqAdmin': '', 'settings.newUserTeams': '', 'settings.newUserEvents': '' },
          }
        }
      };
    });
    if (updates.length) {
      await authConfigsCol.bulkWrite(updates);
    }
    this.log(`migrated user enrollment policy for ${updates.length} authentication configurations`);
    done();
  }
  catch (err) {
    this.log('error migrating user enrollment policies', err);
    done(err);
  }
};

module.exports.down = async function (done) {
  try {
    const authConfigsCol = this.db.collection(collectionName);
    const authConfigs = await authConfigsCol.find({ userEnrollmentPolicy: { $exists: true } }).toArray();
    const updates = authConfigs.map(authConfig => {
      const policy = authConfig.userEnrollmentPolicy || {};
      return {
        updateOne: {
          filter: { _id: authConfig._id },
          update: {
            $set: {
              'settings.usersReqAdmin': { enabled: policy.accountApprovalRequired !== false },
              'settings.newUserTeams': (policy.assignToTeams || []).map(String),
              'settings.newUserEvents': [ ...(policy.assignToEvents || []) ],
            },
            $unset: { userEnrollmentPolicy: '' },
          }
        }
      };
    });
    if (updates.length) {
      await authConfigsCol.bulkWrite(updates);
    }
    this.log(`reverted user enrollment policy for ${updates.length} authentication configurations`);
    done();
  }
  catch (err) {
    this.log('error reverting user enrollment policies', err);
    done(err);
  }
};

/**
 * The legacy admin web app stores team IDs as strings.  Convert to object IDs, and omit invalid IDs.
 */
function teamIdsForSetting(teamIds, authConfig, log) {
  if (!Array.isArray(teamIds)) {
    return [];
  }
  return teamIds.reduce((validIds, teamId) => {
    if (ObjectId.isValid(teamId) && String(teamId).length === 24) {
      return [ ...validIds, new ObjectId(String(teamId)) ];
    }
    log(`omitting invalid team id ${teamId} from user enrollment policy of authentication configuration ${authConfig.name}`);
    return validIds;
  }, []);
}

/**
 * Event IDs are integers, but the legacy settings are untyped, so accept numeric strings as well, and omit invalid IDs.
 */
function eventIdsForSetting(eventIds, authConfig, log) {
  if (!Array.isArray(eventIds)) {
    return [];
  }
  return eventIds.reduce((validIds, eventId) => {
    const numericId = typeof eventId === 'number' ? eventId : typeof eventId === 'string' && eventId.trim() ? Number(eventId) : NaN;
    if (Number.isSafeInteger(numericId)) {
      return [ ...validIds, numericId ];
    }
    log(`omitting invalid event id ${eventId} from user enrollment policy of authentication configuration ${authConfig.name}`);
    return validIds;
  }, []);
}
