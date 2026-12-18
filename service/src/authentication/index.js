const crypto = require('crypto')
  , verification = require('./verification')
  , api = require('../api/')
  , packageJson = require('../../package.json')
  , log = require('../logger').child({ component: 'authentication' })
  , userTransformer = require('../transformers/user')
  , authenticationApiAppender = require('../utilities/authenticationApiAppender')
  , AuthenticationConfiguration = require('../models/authenticationconfiguration')
  , SecurePropertyAppender = require('../security/utilities/secure-property-appender');

const JWTService = verification.JWTService;
const TokenAssertion = verification.TokenAssertion;

const [apiVersionMajor, apiVersionMinor, apiVersionPatch] = packageJson.apiVersion.split('.').map(Number);
const apiInfo = {
  name: packageJson.name,
  nodeVersion: process.versions.node,
  description: packageJson.description,
  version: { major: apiVersionMajor, minor: apiVersionMinor, patch: apiVersionPatch },
  serverVersion: packageJson.version
};

class AuthenticationInitializer {
  static tokenService = new JWTService(crypto.randomBytes(64).toString('hex'), 'urn:mage');
  static app;
  static passport;
  static provision;
  /**
   * The local identity provider service, {@link MageLocalIdentityProviderService}, that the application layer injects
   * before initializing the legacy web layer.  Legacy authentication strategies and routes resolve the service when
   * they handle requests rather than when they initialize, because tests initialize the legacy web layer on require.
   */
  static localIdpService;

  static initialize(app, passport, provision) {
    AuthenticationInitializer.app = app;
    AuthenticationInitializer.passport = passport;
    AuthenticationInitializer.provision = provision;

    const BearerStrategy = require('passport-http-bearer').Strategy
      , User = require('../models/user')
      , Token = require('../models/token');

    passport.serializeUser(function (user, done) {
      done(null, user._id);
    });

    passport.deserializeUser(function (id, done) {
      User.getUserById(id, function (err, user) {
        done(err, user);
      });
    });

    passport.use(new BearerStrategy({
      passReqToCallback: true
    },
      function (req, token, done) {
        Token.getToken(token, function (err, credentials) {
          if (err) { return done(err); }

          if (!credentials || !credentials.user) {
            return done(null, false);
          }

          req.token = credentials.token;

          if (credentials.token.deviceId) {
            req.provisionedDeviceId = credentials.token.deviceId;
          }

          return done(null, credentials.user, { scope: 'all' });
        });
      }));

    passport.use('authorization', new BearerStrategy(function (token, done) {
      const expectation = {
        assertion: TokenAssertion.Authorized
      };

      AuthenticationInitializer.tokenService.verifyToken(token, expectation)
        .then(payload => {
          User.getUserById(payload.subject)
            .then(user => done(null, user))
            .catch(err => done(err));
        })
        .catch(err => done(err));
    }));

    function authorize(req, res, next) {
      passport.authenticate('authorization', function (err, user, info = {}) {
        if (!user) return res.status(401).send(info.message);

        req.user = user;
        next();
      })(req, res, next);
    }

    function provisionDevice(req, res, next) {
      provision.check(req.user.authentication.authenticationConfiguration.type, req.user.authentication.authenticationConfiguration.name)(req, res, next);
    }

    app.post('/auth/token',
      authorize,
      provisionDevice,
      function (req, res, next) {
        const options = {
          userAgent: req.headers['user-agent'],
          appVersion: req.param('appVersion')
        };

        new api.User().login(req.user, req.provisionedDevice, options, function (err, token) {
          if (err) return next(err);

          log.info('user signed in', {
            user: req.user.username,
            userId: req.user._id.toString(),
            deviceUid: req.provisionedDevice ? req.provisionedDevice.uid : undefined,
            ip: req.ip,
            userAgent: req.headers['user-agent'],
            signInTime: new Date().toISOString(),
            tokenExpiration: token.expirationDate
          });

          authenticationApiAppender.append(apiInfo).then(api => {
            res.json({
              token: token.token,
              expirationDate: token.expirationDate,
              user: userTransformer.transform(req.user, { path: req.getRoot() }),
              device: req.provisionedDevice,
              api: api
            });
          }).catch(err => {
            next(err);
          });
        });

        req.session = null;
      }
    );

    AuthenticationConfiguration.getAllConfigurations().then(configs => {
      configs.forEach(config => {
        const strategy = require('../authentication/' + config.type);
        SecurePropertyAppender.appendToConfig(config).then(appendedConfig => {
          strategy.initialize(appendedConfig);
        }).catch(err => {
          log.error(err);
        });
      });
    }).catch(err => {
      log.warn(err);
    });

    //TODO due to a timing issue on startup, local may not yet be configured during setup phase
    //For now, always load it (even though it may have already be loaded above)
    require('./local').initialize();
    require('./anonymous').initialize();

    return {
      passport,
      bearerAuthentication: passport.authenticate('bearer', { session: false }),
      get localIdpService() {
        return AuthenticationInitializer.getLocalIdpService();
      }
    };
  }
}

/**
 * Return the injected local identity provider service, or throw an error if the service is not injected.
 */
AuthenticationInitializer.getLocalIdpService = function () {
  if (!AuthenticationInitializer.localIdpService) {
    throw new Error('local identity provider service is not initialized');
  }
  return AuthenticationInitializer.localIdpService;
};

module.exports = AuthenticationInitializer;
