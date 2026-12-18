'use strict';

const { ObjectId } = require('mongodb');

module.exports.id = "idp-enrollment-policies";

const collectionName = 'identity_providers';
const defaultRoleName = 'USER_ROLE';

/**
 * Move the legacy user and device enrollment settings from the protocol-specific `settings` of each authentication
 * configuration to the `userEnrollmentPolicy` and `deviceEnrollmentPolicy` structures, and assign the `USER_ROLE`
 * role, which legacy authentication strategies assigned to new users.  Migrate each policy independently, and do not
 * modify a policy that already exists.
 *
 * | legacy setting                 | enrollment policy                               |
 * | ------------------------------ | ----------------------------------------------- |
 * | `settings.usersReqAdmin`       | `userEnrollmentPolicy.accountApprovalRequired`  |
 * | (role `USER_ROLE`)             | `userEnrollmentPolicy.assignRole`               |
 * | `settings.newUserTeams`        | `userEnrollmentPolicy.assignToTeams`            |
 * | `settings.newUserEvents`       | `userEnrollmentPolicy.assignToEvents`           |
 * | `settings.devicesReqAdmin`     | `deviceEnrollmentPolicy.deviceApprovalRequired` |
 */
module.exports.up = async function (done) {
  try {
    const authConfigsCol = this.db.collection(collectionName);
    const authConfigs = await authConfigsCol.find({
      $or: [ { userEnrollmentPolicy: { $exists: false } }, { deviceEnrollmentPolicy: { $exists: false } } ]
    }).toArray();
    const needsUserPolicy = authConfigs.some(x => !x.userEnrollmentPolicy);
    const role = needsUserPolicy ? await this.db.collection('roles').findOne({ name: defaultRoleName }) : null;
    if (needsUserPolicy && !role) {
      throw new Error(`role ${defaultRoleName} does not exist to assign to user enrollment policies`);
    }
    const updates = authConfigs.map(authConfig => {
      const settings = authConfig.settings || {};
      const $set = {};
      const $unset = {};
      if (!authConfig.userEnrollmentPolicy) {
        // match the legacy behavior that requires approval when the setting is absent
        const usersReqAdmin = settings.usersReqAdmin || { enabled: true };
        $set.userEnrollmentPolicy = {
          accountApprovalRequired: !!usersReqAdmin.enabled,
          assignRole: role._id,
          assignToTeams: teamIdsForSetting(settings.newUserTeams, authConfig, this.log),
          assignToEvents: eventIdsForSetting(settings.newUserEvents, authConfig, this.log),
        };
        Object.assign($unset, { 'settings.usersReqAdmin': '', 'settings.newUserTeams': '', 'settings.newUserEvents': '' });
      }
      if (!authConfig.deviceEnrollmentPolicy) {
        // match the legacy provisioning behavior that requires approval unless the setting is explicitly disabled
        const devicesReqAdmin = settings.devicesReqAdmin || {};
        $set.deviceEnrollmentPolicy = { deviceApprovalRequired: devicesReqAdmin.enabled !== false };
        $unset['settings.devicesReqAdmin'] = '';
      }
      return {
        updateOne: {
          filter: { _id: authConfig._id },
          update: { $set, $unset }
        }
      };
    });
    if (updates.length) {
      await authConfigsCol.bulkWrite(updates);
    }
    this.log(`migrated enrollment policies for ${updates.length} authentication configurations`);
    done();
  }
  catch (err) {
    this.log('error migrating enrollment policies', err);
    done(err);
  }
};

module.exports.down = async function (done) {
  try {
    const authConfigsCol = this.db.collection(collectionName);
    const authConfigs = await authConfigsCol.find({
      $or: [ { userEnrollmentPolicy: { $exists: true } }, { deviceEnrollmentPolicy: { $exists: true } } ]
    }).toArray();
    const updates = authConfigs.map(authConfig => {
      const legacySettings = {};
      const $unset = {};
      const userPolicy = authConfig.userEnrollmentPolicy;
      if (userPolicy) {
        Object.assign(legacySettings, {
          usersReqAdmin: { enabled: userPolicy.accountApprovalRequired !== false },
          newUserTeams: (userPolicy.assignToTeams || []).map(String),
          newUserEvents: [ ...(userPolicy.assignToEvents || []) ],
        });
        $unset.userEnrollmentPolicy = '';
      }
      const devicePolicy = authConfig.deviceEnrollmentPolicy;
      if (devicePolicy) {
        legacySettings.devicesReqAdmin = { enabled: devicePolicy.deviceApprovalRequired !== false };
        $unset.deviceEnrollmentPolicy = '';
      }
      const hasSettings = authConfig.settings && typeof authConfig.settings === 'object';
      const $set = hasSettings ?
        Object.keys(legacySettings).reduce((set, key) => ({ ...set, [`settings.${key}`]: legacySettings[key] }), {}) :
        { settings: legacySettings };
      return {
        updateOne: {
          filter: { _id: authConfig._id },
          update: { $set, $unset }
        }
      };
    });
    if (updates.length) {
      await authConfigsCol.bulkWrite(updates);
    }
    this.log(`reverted enrollment policies for ${updates.length} authentication configurations`);
    done();
  }
  catch (err) {
    this.log('error reverting enrollment policies', err);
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
