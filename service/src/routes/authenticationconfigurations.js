'use strict';

const util = require('util')
  , mongoose = require('mongoose')
  , log = require('../logger')
  , AsyncLock = require('async-lock')
  , access = require('../access')
  , Authentication = require('../models/authentication')
  , AuthenticationConfiguration = require('../models/authenticationconfiguration')
  , Role = require('../models/role')
  , AuthenticationConfigurationTransformer = require('../transformers/authenticationconfiguration')
  , SecretStoreService = require('../security/secret-store-service')
  , SecurePropertyAppender = require('../security/utilities/secure-property-appender')
  , AuthenticationInitializer = require('../authentication');

/**
 * The legacy API represents the user and device enrollment policies as these entries of the protocol-specific
 * `settings`.
 */
const legacyEnrollmentSettingKeys = [ 'usersReqAdmin', 'newUserTeams', 'newUserEvents', 'devicesReqAdmin' ];
const defaultEnrollmentRoleName = 'USER_ROLE';

/**
 * Map the legacy enrollment entries of the given request settings to user enrollment policy fields.  Legacy updates
 * replace all settings, so absent entries get the legacy defaults.  Omit invalid team and event IDs.
 */
function enrollmentPolicyForLegacySettings(settings) {
  // match the legacy behavior that requires approval when the setting is absent
  const usersReqAdmin = settings.usersReqAdmin || { enabled: true };
  const teamIds = Array.isArray(settings.newUserTeams) ? settings.newUserTeams : [];
  const eventIds = Array.isArray(settings.newUserEvents) ? settings.newUserEvents : [];
  return {
    accountApprovalRequired: !!usersReqAdmin.enabled,
    assignToTeams: teamIds.filter(x => mongoose.isObjectIdOrHexString(x)).map(String),
    assignToEvents: eventIds
      .map(x => typeof x === 'number' ? x : typeof x === 'string' && x.trim() ? Number(x) : NaN)
      .filter(Number.isSafeInteger),
  };
}

/**
 * Map the legacy `devicesReqAdmin` entry of the given request settings to a device enrollment policy.  Match the legacy
 * provisioning behavior, which requires device approval unless the setting is explicitly disabled.
 */
function deviceEnrollmentPolicyForLegacySettings(settings) {
  const devicesReqAdmin = settings.devicesReqAdmin || {};
  return { deviceApprovalRequired: devicesReqAdmin.enabled !== false };
}

/**
 * Map the user and device enrollment policies of the given transformed authentication configuration JSON to the legacy
 * enrollment entries of `settings`, and remove the policies, so the response matches the legacy API.
 */
function legacyJsonForConfig(configJson) {
  if (!configJson) {
    return configJson;
  }
  const { userEnrollmentPolicy, deviceEnrollmentPolicy, ...legacyJson } = configJson;
  const policy = userEnrollmentPolicy || {};
  const devicePolicy = deviceEnrollmentPolicy || {};
  legacyJson.settings = {
    ...(configJson.settings || {}),
    usersReqAdmin: { enabled: policy.accountApprovalRequired !== false },
    devicesReqAdmin: { enabled: devicePolicy.deviceApprovalRequired !== false },
    newUserTeams: (policy.assignToTeams || []).map(String),
    newUserEvents: [ ...(policy.assignToEvents || []) ],
  };
  return legacyJson;
}

/**
 * The legacy API represents the local identity provider security policy as these entries of the local configuration
 * `settings`.  The local identity provider service stores the security policy, so the local configuration does not.
 */
const legacySecurityPolicySettingKeys = [ 'passwordPolicy', 'accountLock' ];

const passwordRequirementsKeys = [
  'passwordMinLengthEnabled',
  'passwordMinLength',
  'minCharsEnabled',
  'minChars',
  'maxConCharsEnabled',
  'maxConChars',
  'lowLettersEnabled',
  'lowLetters',
  'highLettersEnabled',
  'highLetters',
  'numbersEnabled',
  'numbers',
  'specialCharsEnabled',
  'specialChars',
  'restrictSpecialCharsEnabled',
  'restrictSpecialChars',
  'passwordHistoryCountEnabled',
  'passwordHistoryCount',
];

/**
 * Map the legacy account lock settings keys to the account lock policy keys.
 */
const legacyAccountLockKeys = Object.freeze({
  threshold: 'lockAfterInvalidLoginCount',
  interval: 'lockDurationSeconds',
  max: 'disableAfterLockCount',
});

function isLocalConfig(config) {
  return config && config.type === 'local';
}

function omitLegacySecurityPolicySettings(type, settings) {
  if (type !== 'local') {
    return settings;
  }
  return Object.keys(settings).reduce((result, key) => {
    if (!legacySecurityPolicySettingKeys.includes(key)) {
      result[key] = settings[key];
    }
    return result;
  }, {});
}

/**
 * Map the given local identity provider security policy to the legacy `passwordPolicy` and `accountLock` settings.
 */
function legacySettingsForSecurityPolicy(policy) {
  const requirements = policy.passwordRequirements || {};
  const passwordPolicy = passwordRequirementsKeys.reduce((legacy, key) => {
    if (requirements[key] !== undefined) {
      legacy[key] = requirements[key];
    }
    return legacy;
  }, { customizeHelpText: !!requirements.customizeHelpText });
  if (requirements.helpText) {
    passwordPolicy.helpText = requirements.helpText;
  }
  const lock = policy.accountLock || {};
  const accountLock = Object.keys(legacyAccountLockKeys).reduce((legacy, legacyKey) => {
    legacy[legacyKey] = lock[legacyAccountLockKeys[legacyKey]];
    return legacy;
  }, { enabled: !!lock.enabled });
  return { passwordPolicy, accountLock };
}

/**
 * Map the legacy `passwordPolicy` and `accountLock` entries of the given request settings to a local identity provider
 * security policy.  Retain the corresponding parts of the given current policy if the settings lack either entry, and
 * retain the current account lock values that the legacy settings lack, e.g., when the request disables account lock.
 */
function securityPolicyForLegacySettings(settings, currentPolicy) {
  const policy = {
    passwordRequirements: { ...currentPolicy.passwordRequirements },
    accountLock: {
      enabled: currentPolicy.accountLock.enabled,
      lockAfterInvalidLoginCount: currentPolicy.accountLock.lockAfterInvalidLoginCount,
      lockDurationSeconds: currentPolicy.accountLock.lockDurationSeconds,
      disableAfterLockCount: currentPolicy.accountLock.disableAfterLockCount,
    }
  };
  const legacyPasswordPolicy = settings.passwordPolicy;
  if (legacyPasswordPolicy && typeof legacyPasswordPolicy === 'object') {
    policy.passwordRequirements = passwordRequirementsKeys.reduce((requirements, key) => {
      if (legacyPasswordPolicy[key] !== undefined && legacyPasswordPolicy[key] !== null) {
        requirements[key] = legacyPasswordPolicy[key];
      }
      return requirements;
    }, {});
    // retain the help text even when custom help text is disabled, so the administrator can enable it again later
    policy.passwordRequirements.customizeHelpText = !!legacyPasswordPolicy.customizeHelpText;
    const helpText = typeof legacyPasswordPolicy.helpText === 'string' ? legacyPasswordPolicy.helpText.trim() : '';
    if (helpText) {
      policy.passwordRequirements.helpText = helpText;
    }
  }
  const legacyAccountLock = settings.accountLock;
  if (legacyAccountLock && typeof legacyAccountLock === 'object') {
    policy.accountLock.enabled = !!legacyAccountLock.enabled;
    Object.keys(legacyAccountLockKeys).forEach(legacyKey => {
      const value = legacyAccountLock[legacyKey];
      if (value !== undefined && value !== null && value !== '') {
        policy.accountLock[legacyAccountLockKeys[legacyKey]] = Number(value);
      }
    });
  }
  return policy;
}

/**
 * Save the local identity provider security policy that the legacy security policy entries of the given settings
 * specify.  Reject with an error whose `status` is 400 if the policy is invalid.
 */
async function saveSecurityPolicyForLegacySettings(settings) {
  const localIdpService = AuthenticationInitializer.getLocalIdpService();
  const currentPolicy = await localIdpService.readSecurityPolicy();
  const policy = securityPolicyForLegacySettings(settings, currentPolicy);
  const saved = await localIdpService.saveSecurityPolicy(policy);
  if (saved instanceof Error) {
    const invalidLegacyKeys = (saved.invalidKeys || []).map(key =>
      Object.keys(legacyAccountLockKeys).find(legacyKey => legacyAccountLockKeys[legacyKey] === key) || key);
    const message = invalidLegacyKeys.length ?
      `Invalid account lock settings: ${invalidLegacyKeys.join(', ')} must be positive integers` :
      saved.message;
    throw Object.assign(new Error(message), { status: 400 });
  }
  return saved;
}

/**
 * Transform the given configuration or configurations to legacy API JSON.  Add the local identity provider security
 * policy to the settings of the local configuration.
 */
async function transformToLegacyJson(configs) {
  const configList = Array.isArray(configs) ? configs : [ configs ];
  let legacySecuritySettings = null;
  if (configList.some(isLocalConfig)) {
    const policy = await AuthenticationInitializer.getLocalIdpService().readSecurityPolicy();
    legacySecuritySettings = legacySettingsForSecurityPolicy(policy);
  }
  const legacyJson = configList.map(config => {
    const json = legacyJsonForConfig(AuthenticationConfigurationTransformer.transform(config, { blacklist: true }));
    if (json && isLocalConfig(config)) {
      json.settings = { ...json.settings, ...legacySecuritySettings };
    }
    return json;
  });
  return Array.isArray(configs) ? legacyJson : legacyJson[0];
}

module.exports = function (app, security) {

  const blacklist = AuthenticationConfiguration.blacklist;
  const lock = new AsyncLock();
  const enabledKey = 'checkAuthEnabled';

  async function isAllowed(affectedConfig, deleted = false) {
    const configs = await AuthenticationConfiguration.getAllConfigurations();
    let atLeastOneConfigEnabled = false;
    configs.forEach(config => {
      if (affectedConfig._id.toString() === config._id.toString()) {
        if (!deleted && affectedConfig.enabled === config.enabled) {
          atLeastOneConfigEnabled = true;
        }
      }
      else if (config.enabled) {
        atLeastOneConfigEnabled = true;
      }
    });
    return atLeastOneConfigEnabled;
  }

  app.get(
    '/api/authentication/configuration/',
    security.authentication.bearerAuthentication,
    access.authorize('READ_AUTH_CONFIG'),
    function (req, res, next) {
      const includeDisabled = req.query.includeDisabled === 'true' ? true :
        req.query.includeDisabled === 'false' ? false :
          req.query.includeDisabled;
      AuthenticationConfiguration.getAllConfigurations().then(configs => {
        const filtered = configs.filter(config => {
          if (!config.enabled) {
            if (includeDisabled) {
              return true;
            }
            return false;
          } else {
            return true;
          }
        });

        const promises = [];

        filtered.forEach(config => {
          promises.push(SecurePropertyAppender.appendToConfig(config));
        });

        return Promise.all(promises);
      }).then(configs => {
        return transformToLegacyJson(configs);
      }).then(json => {
        res.json(json);
      }).catch(err => {
        next(err);
      });
    });

  app.get(
    '/api/authentication/configuration/count/:id',
    security.authentication.bearerAuthentication,
    access.authorize('READ_AUTH_CONFIG'),
    function (req, res, next) {
      Authentication.countAuthenticationsByAuthConfigId(req.params.id).then(cnt => {
        const response = {
          count: cnt
        };
        res.json(response);
      }).catch(err => {
        next(err);
      });
    });

  app.put(
    '/api/authentication/configuration/:id',
    security.authentication.bearerAuthentication,
    access.authorize('UPDATE_AUTH_CONFIG'),
    function (req, res, next) {
      const updatedConfig = {
        _id: req.body._id,
        name: req.body.name,
        type: req.body.type,
        title: req.body.title,
        textColor: req.body.textColor,
        buttonColor: req.body.buttonColor,
        buttonText: req.body.buttonText,
        icon: req.body.icon,
        enabled: JSON.parse(req.body.enabled),
        settings: {}
      };

      const securityData = {};

      const { settings } = req.body;

      const configSettings = omitLegacySecurityPolicySettings(updatedConfig.type, settings);
      Object.keys(configSettings).forEach(key => {
        if (legacyEnrollmentSettingKeys.includes(key)) {
          return;
        }
        if (blacklist && blacklist.indexOf(key.toLowerCase()) != -1) {
          if (AuthenticationConfiguration.secureMask !== settings[key]) {
            securityData[key] = settings[key];
          }
        } else {
          updatedConfig.settings[key] = settings[key];
        }
      });

      // update individual policy fields to retain the assigned role, which the legacy api does not represent
      const enrollmentPolicy = enrollmentPolicyForLegacySettings(settings);
      Object.keys(enrollmentPolicy).forEach(key => {
        updatedConfig[`userEnrollmentPolicy.${key}`] = enrollmentPolicy[key];
      });
      updatedConfig.deviceEnrollmentPolicy = deviceEnrollmentPolicyForLegacySettings(settings);

      lock.acquire(enabledKey, async function (done) {
        const previousConfig = await AuthenticationConfiguration.getById(req.params.id);
        const wasEnabled = previousConfig && previousConfig.enabled;
        const allowed = await isAllowed(updatedConfig);
        if (!allowed) {
          log.error('Cannot update ' + updatedConfig.name + ', since this would leave no enabled authentications');
          done();
          return res.status(403).send('At least 1 authentication must be enabled');
        }

        if (isLocalConfig(updatedConfig)) {
          try {
            await saveSecurityPolicyForLegacySettings(settings);
          }
          catch (err) {
            done();
            return next(err);
          }
        }

        AuthenticationConfiguration.update(req.params.id, updatedConfig).then(config => {
          //Read any existing secure data (for append purposes)
          const promises = [];
          promises.push(Promise.resolve(config));
          const sss = new SecretStoreService();
          promises.push(sss.read(config._id));
          return Promise.all(promises);
        }).then(response => {
          //Update secure data if necessary
          const promises = [];
          promises.push(Promise.resolve(response[0]));

          if (Object.keys(securityData).length > 0) {
            const config = response[0];
            const dataResponse = response[1];
            if (dataResponse.data) {
              Object.keys(dataResponse.data).forEach(key => {
                if (!securityData[key]) {
                  securityData[key] = dataResponse.data[key];
                }
              });
            }
            const sss = new SecretStoreService();
            promises.push(sss.write(config._id, securityData));
          }
          return Promise.all(promises);
        }).then(response => {
          //Append secure data to config for the purposes of configuring passport
          const config = response[0];
          return SecurePropertyAppender.appendToConfig(config);
        }).then(config => {
          let message = "Reconfiguring authentication strategy " + config.type + " (" + config.title + ")";
          if (wasEnabled !== config.enabled) {
            message += ", " + (config.enabled ? "enabled" : "disabled");
          }
          log.info(message, {
            updatedBy: req.user.username
          });

          const strategy = require('../authentication/' + config.type);
          strategy.initialize(config);

          return transformToLegacyJson(config);
        }).then(json => {
          res.json(json);
          done();
        }).catch(err => {
          done();
          next(err);
        });
      })
    });

  app.post(
    '/api/authentication/configuration/',
    security.authentication.bearerAuthentication,
    access.authorize('UPDATE_AUTH_CONFIG'),
    function (req, res, next) {
      const newConfig = {
        name: req.body.name,
        type: req.body.type,
        title: req.body.title,
        textColor: req.body.textColor,
        buttonColor: req.body.buttonColor,
        buttonText: req.body.buttonText,
        icon: req.body.icon,
        enabled: JSON.parse(req.body.enabled),
        settings: {}
      };

      const securityData = {};

      const { settings } = req.body;

      Object.keys(omitLegacySecurityPolicySettings(newConfig.type, settings)).forEach(key => {
        if (legacyEnrollmentSettingKeys.includes(key)) {
          return;
        }
        if (blacklist && blacklist.indexOf(key.toLowerCase()) != -1) {
          if (AuthenticationConfiguration.secureMask !== settings[key]) {
            securityData[key] = settings[key];
          }
        } else {
          newConfig.settings[key] = settings[key];
        }
      });

      const userEnrollmentPolicy = enrollmentPolicyForLegacySettings(settings);
      newConfig.deviceEnrollmentPolicy = deviceEnrollmentPolicyForLegacySettings(settings);
      /*
       TODO: the legacy api does not represent the role to assign, so assign the role legacy authentication assigned.
       this should be obsolete once the legacy AuthenticationConfiguration model is fully migrated to the
       typescript layered architecture
       */
      const securityPolicySaved = isLocalConfig(newConfig) ?
        saveSecurityPolicyForLegacySettings(settings) :
        Promise.resolve();
      securityPolicySaved.then(() => {
        return util.promisify(Role.getRole)(defaultEnrollmentRoleName);
      }).then(role => {
        if (role) {
          newConfig.userEnrollmentPolicy = { ...userEnrollmentPolicy, assignRole: role.id };
        }
        else {
          log.error(`role ${defaultEnrollmentRoleName} does not exist to assign to users enrolling from identity provider ${newConfig.name}`);
          return res.status(500).json({ message: 'internal server error: failed to locate default role for identity provider enrollment policy' })
        }
        return AuthenticationConfiguration.create(newConfig);
      }).then(config => {
        //Create secure data, if any
        const response = [];
        response.push(Promise.resolve(config));
        if (Object.keys(securityData).length > 0) {
          const sss = new SecretStoreService();
          response.push(sss.write(config._id, securityData));
        }
        return Promise.all(response);
      }).then(response => {
        // Append secure data to config for the purposes of configuring passport
        const config = response[0];
        return SecurePropertyAppender.appendToConfig(config);
      }).then(config => {
        log.info("Creating new authentication strategy " + config.type + " (" + config.title + ")", {
          createdBy: req.user.username
        });
        const strategy = require('../authentication/' + config.type);
        strategy.initialize(config);

        return transformToLegacyJson(config);
      }).then(json => {
        res.json(json);
      }).catch(err => next(err));
    });

  app.delete(
    '/api/authentication/configuration/:id',
    security.authentication.bearerAuthentication,
    access.authorize('UPDATE_AUTH_CONFIG'),
    function (req, res, next) {

      lock.acquire(enabledKey, async function (done) {
        try {
          const config = await AuthenticationConfiguration.getById(req.params.id);
          if (!config) {
            done();
            return res.sendStatus(404);
          }
          if (config.type === 'local') {
            done();
            return res.status(403).send('Removal of local authentication is not allowed');
          }
          const allowed = await isAllowed(config, true);
          if (!allowed) {
            log.error('Cannot delete ' + config.name + ', since this would leave no enabled authentications');
            done();
            return res.status(403).send('At least 1 authentication must be enabled');
          }
          const userCount = await Authentication.countAuthenticationsByAuthConfigId(config._id);
          if (userCount > 0) {
            log.warn(`Cannot delete ${config.name}, since ${userCount} users authenticate with it`);
            done();
            return res.status(409).send(`Cannot delete ${config.title || config.name} because ${userCount} ${userCount === 1 ? 'user authenticates' : 'users authenticate'} with it. Disable it instead.`);
          }
        }
        catch (err) {
          done();
          return next(err);
        }

        AuthenticationConfiguration.remove(req.params.id)
          .then(config => {
            //Remove any secure properties
            const response = [];
            response.push(Promise.resolve(config));

            const sss = new SecretStoreService();
            response.push(sss.delete(config._id));
            return Promise.all(response);
          }).then(response => {
            const config = response[0];

            log.info("Successfully removed strategy with id " + req.params.id, {
              deletedBy: req.user.username
            });
            //TODO not sure how to disable passport strategy, but this will effectively disable it
            return transformToLegacyJson(config);
          }).then(json => {
            res.json(json);
            done();
          }).catch(err => {
            done();
            next(err);
          });
      });
    });
};
