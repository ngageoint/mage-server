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
  , SecurePropertyAppender = require('../security/utilities/secure-property-appender');

/**
 * The legacy API represents the user enrollment policy as these entries of the protocol-specific `settings`.
 */
const legacyEnrollmentSettingKeys = [ 'usersReqAdmin', 'newUserTeams', 'newUserEvents' ];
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
 * Map the user enrollment policy of the given transformed authentication configuration JSON to the legacy enrollment
 * entries of `settings`, and remove the policy, so the response matches the legacy API.
 */
function legacyJsonForConfig(configJson) {
  if (!configJson) {
    return configJson;
  }
  const { userEnrollmentPolicy, ...legacyJson } = configJson;
  const policy = userEnrollmentPolicy || {};
  legacyJson.settings = {
    ...(configJson.settings || {}),
    usersReqAdmin: { enabled: policy.accountApprovalRequired !== false },
    newUserTeams: (policy.assignToTeams || []).map(String),
    newUserEvents: [ ...(policy.assignToEvents || []) ],
  };
  return legacyJson;
}

function transformToLegacyJson(configs) {
  const transformed = AuthenticationConfigurationTransformer.transform(configs, { blacklist: true });
  return Array.isArray(transformed) ? transformed.map(legacyJsonForConfig) : legacyJsonForConfig(transformed);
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
        res.json(transformToLegacyJson(configs));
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

      Object.keys(settings).forEach(key => {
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

      lock.acquire(enabledKey, async function (done) {
        const allowed = await isAllowed(updatedConfig);
        if (!allowed) {
          log.error('Cannot update ' + updatedConfig.name + ', since this would leave no enabled authentications');
          done();
          return res.status(403).send('At least 1 authentication must be enabled');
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
          log.info("Reconfiguring authentication strategy " + config.type + " (" + config.title + ")");
          const strategy = require('../authentication/' + config.type);
          strategy.initialize(config);

          res.json(transformToLegacyJson(config));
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

      Object.keys(settings).forEach(key => {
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
      /*
       TODO: the legacy api does not represent the role to assign, so assign the role legacy authentication assigned.
       this should be obsolete once the legacy AuthenticationConfiguration model is fully migrated to the
       typescript layered architecture
       */
      util.promisify(Role.getRole)(defaultEnrollmentRoleName).then(role => {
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
        // Read any authentications that could be attached to this config
        // For example:
        // 1. authentications attached to saml
        // 2. saml removed
        // 3. Authentications attached to saml no longer have a config
        // 3. saml recreated
        // 4. Authentications are then atteched to this new config
        const config = response[0];
        const promises = [];
        promises.push(Promise.resolve(config))
        promises.push(Authentication.getAuthenticationsByType(config.name));
        return Promise.all(promises);
      }).then(response => {
        // Attach any "dangling" authentications to the new config
        const config = response[0];
        const authentications = response[1];

        const promises = [];
        promises.push(config);

        authentications.forEach(authentication => {
          authentication.authenticationConfigurationId = config._id;
          promises.push(Authentication.updateAuthentication(authentication));
        });
        return Promise.all(promises);
      }).then(response => {
        // Append secure data to config for the purposes of configuring passport
        const config = response[0];
        return SecurePropertyAppender.appendToConfig(config);
      }).then(config => {
        log.info("Creating new authentication strategy " + config.type + " (" + config.title + ")");
        const strategy = require('../authentication/' + config.type);
        strategy.initialize(config);

        res.json(transformToLegacyJson(config));
      }).catch(err => next(err));
    });

  app.delete(
    '/api/authentication/configuration/:id',
    security.authentication.bearerAuthentication,
    access.authorize('UPDATE_AUTH_CONFIG'),
    function (req, res, next) {

      lock.acquire(enabledKey, async function (done) {
        const config = await AuthenticationConfiguration.getById(req.params.id);
        const allowed = await isAllowed(config, true);
        if (!allowed) {
          log.error('Cannot delete ' + config.name + ', since this would leave no enabled authentications');
          done();
          return res.status(403).send('At least 1 authentication must be enabled');
        }

        Authentication.getAuthenticationsByAuthConfigId(req.params.id)
          .then(authentications => {
            //Set config to null for any attached authentications
            const authUpdatePromises = [];
            authentications.forEach(authentication => {
              if (authentication.type === 'local') {
                throw new Error('Removal of local authentication is not allowed');
              }
              authentication.authenticationConfigurationId = null;
              authUpdatePromises.push(Authentication.updateAuthentication(authentication));
            });
            return Promise.all(authUpdatePromises);
          }).then(() => {
            //Remove config
            return AuthenticationConfiguration.remove(req.params.id);
          }).then(config => {
            //Remove any secure properties
            const response = [];
            response.push(Promise.resolve(config));

            const sss = new SecretStoreService();
            response.push(sss.delete(config._id));
            return Promise.all(response);
          }).then(response => {
            const config = response[0];

            log.info("Successfully removed strategy with id " + req.params.id);
            //TODO not sure how to disable passport strategy, but this will effectively disable it
            res.json(transformToLegacyJson(config));
            done();
          }).catch(err => {
            done();
            next(err);
          });
      });
    });
};
