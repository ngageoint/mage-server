const log = require('../logger').child({ component: 'authentication' })
  , LocalStrategy = require('passport-local').Strategy
  , TokenAssertion = require('./verification').TokenAssertion
  , User = require('../models/user')
  , Authentication = require('../models/authentication')
  , userTransformer = require('../transformers/user')
  , AuthInit = require('./index')
  , { LocalIdpErrorCode } = require('../local-idp/local-idp.entities');
const { AuthenticationProtocolId } = require('../ingress/ingress.entities')

function configure() {
  const { passport } = AuthInit;
  log.info('Configuring local authentication');
  passport.use(new LocalStrategy(
    { passReqToCallback: true },
    function (req, username, password, done) {
      User.getUserByUsername(username, function (err, user) {
        if (err) { return done(err); }

        function failedLogin(reason, message, meta) {
          log.warn('failed login attempt', Object.assign({
            username: username,
            reason: reason,
            ip: req.ip,
            userAgent: req.headers['user-agent'],
            attemptTime: new Date().toISOString()
          }, meta));
          return done(null, false, { message: message });
        }

        if (!user) {
          return failedLogin('user not found', 'Please check your username and password and try again.');
        }

        if (!user.active) {
          return failedLogin('account not active', 'User account is not approved, please contact your Mage administrator to approve your account.');
        }

        if (!user.enabled) {
          return failedLogin('account disabled', 'Your account has been disabled, please contact a Mage administrator for assistance.');
        }

        if (Authentication.identityProviderTypeOf(user.authentication) !== AuthenticationProtocolId.Local) {
          return failedLogin('not a local account', 'You do not have a local account.  Please contact a Mage administrator for assistance.');
        }

        if (!user.authentication.authenticationConfiguration.enabled) {
          return failedLogin('authentication method disabled', 'Authentication method is not enabled, please contact a Mage administrator for assistance.', {
            authenticationMethod: user.authentication.authenticationConfiguration.title
          });
        }

        let localIdpService;
        try {
          localIdpService = AuthInit.getLocalIdpService();
        }
        catch (err) {
          return done(err);
        }
        localIdpService.authenticate({ username: user.username, password })
          .then(result => {
            if (!result) {
              return failedLogin('local account not found', 'You do not have a local account.  Please contact a Mage administrator for assistance.');
            }
            if (result.authenticated) {
              return done(null, user);
            }
            const failure = result.failed;
            if (failure.code === LocalIdpErrorCode.VersionConflict) {
              return failedLogin('local account changed concurrently', 'Your account changed while signing in.  Please try again.', {
                attemptCount: failure.attemptCount
              });
            }
            if (failure.code === LocalIdpErrorCode.AccountLocked) {
              const { lockedUntil } = failure.account.security;
              if (!lockedUntil) {
                return failedLogin('account locked indefinitely', 'Your account has been locked.  Please contact a Mage administrator for assistance.');
              }
              return failedLogin('account locked', 'Your account has been temporarily locked.  Please try again later or contact a Mage administrator for assistance.', {
                lockedUntil: lockedUntil ? lockedUntil.toISOString() : null
              });
            }
            if (failure.code === LocalIdpErrorCode.PasswordMismatch) {
              const { security } = failure.account;
              if (security.locked) {
                const message = security.lockedUntil ?
                  'user account locked after invalid login attempts' :
                  'user account locked indefinitely after exceeding maximum account lockouts';
                log.warn(message, {
                  user: user.username,
                  userId: user._id.toString(),
                  invalidLoginAttempts: security.invalidLoginAttempts,
                  numberOfTimesLocked: security.numberOfTimesLocked,
                  lockedUntil: security.lockedUntil ? security.lockedUntil.toISOString() : null
                });
              }
              return failedLogin('invalid password', 'Please check your username and password and try again.');
            }
            return failedLogin('local account not found', 'You do not have a local account, please contact a Mage administrator for assistance.');
          })
          .catch(done);
      });
    }
  ));
}

function initialize() {
  configure();
  const { app, passport, tokenService } = AuthInit;
  app.post('/auth/local/signin',
    function authenticate(req, res, next) {
      passport.authenticate('local', function (err, user, info = {}) {
        if (err) return next(err);

        if (!user) return res.status(401).send(info.message);
        req.user = user;

        tokenService.generateToken(user._id.toString(), TokenAssertion.Authorized, 60 * 5)
          .then(token => {
            res.json({
              token: token,
              user: userTransformer.transform(user, { path: req.getRoot() })
            });
          }).catch(err => {
            next(err);
          });
      })(req, res, next);
    }
  );
};

/**
 * Create a local identity provider account with the given credentials, then call the given function to create the
 * MAGE user account bound to the local account.  The function receives the local account, and must return a promise
 * for the created user.  If creating the user fails, delete the local account.  Reject with an error whose `status` is
 * suitable for an HTTP response if the local identity provider rejects the credentials.
 */
async function createLocalAccountForUser(credentials, createUser) {
  const localIdpService = AuthInit.getLocalIdpService();
  const account = await localIdpService.createAccount(credentials);
  if (account instanceof Error) {
    if (account.code === LocalIdpErrorCode.DuplicateUserName) {
      throw Object.assign(new Error('username already exists'), { status: 409 });
    }
    if (account.code === LocalIdpErrorCode.InvalidPassword) {
      throw Object.assign(new Error(account.message), { status: 400 });
    }
    throw account;
  }
  try {
    return await createUser(account);
  }
  catch (err) {
    await localIdpService.deleteAccount(account.username).catch(deleteErr => {
      log.error(`failed to delete local account ${account.username} after failing to create user`, deleteErr);
    });
    throw err;
  }
}

module.exports = {
  initialize,
  createLocalAccountForUser
}
