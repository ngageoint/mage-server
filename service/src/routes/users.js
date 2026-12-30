const { pageOf } = require('../entities/entities.global')
const { userRoleHasPermission } = require('../permissions/permissions.role-based.base')
const { LocalIdpErrorCode } = require('../local-idp/local-idp.entities')

module.exports = function(app, security) {
  const crypto = require('crypto'),
    path = require('path'),
    BearerStrategy = require('passport-http-bearer').Strategy,
    hasher = require('../utilities/pbkdf2')(),
    log = require('../logger').child({ component: 'users' }),
    fs = require('fs-extra'),
    Role = require('../models/role'),
    Token = require('../models/token'),
    Authentication = require('../models/authentication'),
    { createLocalAccountForUser } = require('../authentication/local'),
    api = require('../api'),
    access = require('../access'),
    verification = require('../authentication/verification'),
    userTransformer = require('../transformers/user'),
    pageTransformer = require('../transformers/pageinfo'),
    { Upload } = require('../upload'),
    environment = require('../environment/env'),
    {
      defaultEventPermissionsService: eventPermissions
    } = require('../permissions/permissions.events'),
    passport = security.authentication.passport;

  /**
   * Change the password of the local account of the given user, then remove the user's tokens to end all the user's
   * sessions.
   */
  async function changeLocalPassword(user, password, res, reqUser) {
    const changed = await security.authentication.localIdpService.changePassword({ username: user.username, password });
    if (!changed) {
      return res.status(404).send('Local account not found');
    }
    /*
     TODO: users-next: this will move to an app layer use case that will map the local-idp error
     to a MageError that the generic error middleware can map to a 409.
     */
    if (changed.code === LocalIdpErrorCode.VersionConflict) {
      return res.status(409).send('The account changed while changing the password.  Please try again.');
    }
    if (changed instanceof Error) {
      return res.status(400).send(changed.message);
    }
    await new Promise((resolve, reject) => {
      Token.removeTokensForUser(user, err => err ? reject(err) : resolve());
    });
    // TODO: is changedBy supposed to capture an admin changing the password?
    log.info('user password changed', {
      user: user.username,
      changedBy: reqUser?.username || user.username,
      changedTime: new Date().toISOString()
    });
    res.sendStatus(200);
  }

  // separate multer instance since defaultHandler's limits can't be set after construction
  const userContentUpload = Upload({ fileSize: environment.userContentMaxSize });

  // wherever this is registered in a route, it must be the handler placed
  // immediately after userContentUpload's call - otherwise a size-limit
  // rejection falls through to express.ts's generic 500 instead of here
  function handleUserContentUploadError(err, req, res, next) {
    // Captures file-size errors as 400, all other errors are defaulted to 500
    if (err && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).send(`avatar/icon upload exceeds maximum size of ${environment.userContentMaxSize} bytes`);
    }
    next(err);
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\./;
  const JWTService = verification.JWTService;
  const TokenAssertion = verification.TokenAssertion;
  const VerificationErrorReason = verification.VerificationErrorReason;
  const tokenService = new JWTService(
    crypto.randomBytes(64).toString('hex'),
    'urn:mage'
  );
  const captchaCanvas = require('captcha-canvas');
  const { FontLibrary } = require('skia-canvas');

  // Register a bundled font so captcha text renders regardless of which
  // fonts (if any) are installed on the host/container.
  const captchaFontPath = path.resolve(__dirname, '..', 'assets', 'fonts', 'Roboto-Regular.ttf');
  try {
    FontLibrary.use('Sans', [captchaFontPath]);
  } catch (err) {
    log.warn(`failed to register bundled captcha font at ${captchaFontPath}, captcha text may not render: `, err);
  }

  passport.use(
    'captcha',
    new BearerStrategy(function(token, done) {
      const expectation = {
        assertion: TokenAssertion.Captcha
      };

      tokenService
        .verifyToken(token, expectation)
        .then(payload => done(null, payload))
        .catch(err => done(err));
    })
  );

  function isAuthenticated(strategy) {
    return function(req, res, next) {
      passport.authenticate(strategy, function(err, user) {
        if (err) return next(err);
        if (user) req.user = user;
        next();
      })(req, res, next);
    };
  }

  function parseIconUpload(req, res, next) {
    let iconMetadata = req.param('iconMetadata') || {};
    if (typeof iconMetadata === 'string' || iconMetadata instanceof String) {
      iconMetadata = JSON.parse(iconMetadata);
    }

    const files = req.files || {};
    let [icon] = files.icon || [];
    if (icon) {
      // default type to upload
      if (!iconMetadata.type) iconMetadata.type = 'upload';

      if (iconMetadata.type !== 'create' && iconMetadata.type !== 'upload') {
        return res.status(400).send('invalid icon metadata');
      }

      icon.type = iconMetadata.type;
      icon.text = iconMetadata.text;
      icon.color = iconMetadata.color;
    } else if (iconMetadata.type === 'none') {
      icon = {
        type: 'none'
      };
      files.icon = [icon];
    }

    next();
  }

  function validateUsername(req, res, next) {
    let username = req.param('username');
    if (!username) {
      return res
        .status(400)
        .send("Invalid user document: missing required parameter 'username'");
    }
    username = username.trim();

    req.username = username;

    next();
  }

  /**
   * * TODO: express.Request.param() is deprecated
   *   https://expressjs.com/en/4x/api.html#req.param
   * * TODO: seems like a lot of duplication of the PUT /api/users/{userId}
   *   route.
   */
  function validateAccount(req, res, next) {
    function missingRequired(param) {
      return `Invalid account document: missing required parameter '${param}'`;
    }

    const account = {};

    const displayName = req.param('displayName');
    if (!displayName) {
      return res.status(400).send(missingRequired('displayName'));
    }
    account.displayName = displayName;

    const email = req.param('email');
    if (email) {
      // validate they at least tried to enter a valid email
      if (!email.match(emailRegex)) {
        return res.status(400).send('Invalid email address');
      }
      account.email = email;
    }

    const phone = req.param('phone');
    if (phone) {
      account.phones = [
        {
          type: 'Main',
          number: phone
        }
      ];
    }

    const password = req.body.password;
    if (!password) {
      return res.status(400).send(missingRequired('password'));
    }

    const passwordconfirm = req.body.passwordconfirm;
    if (!passwordconfirm) {
      return res.status(400).send(missingRequired('passwordconfirm'));
    }

    if (password !== passwordconfirm) {
      return res.status(400).send('Passwords do not match');
    }

    account.password = password;
    req.account = account;
    next();
  }

  // Create a new user
  // Anyone can create a new user, but the new user will not be active
  app.post('/api/users/signups', validateUsername, function(req, res, next) {
    let text;
    let image;

    if (process.env.NODE_ENV === 'test') {
      text = 'captcha';
      image = Buffer.from('image');
    } else {
      const generated = captchaCanvas.createCaptchaSync(300, 100, {
        captcha: {
          characters: 6,
          size: 46,
          rotate: 8
        },
        trace: { size: 3, opacity: 0.8 },
        decoy: { total: 25, opacity: 0.3 }
      });

      text = generated.text;
      image = generated.image;
    }

    const solution = String(text).toUpperCase();

    hasher.hashPassword(solution, (err, hash) => {
      if (err) return next(err);

      const claims = { captcha: hash };

      tokenService
        .generateToken(req.username, TokenAssertion.Captcha, 60 * 3, claims)
        .then(token => {
          res.json({
            token,
            captcha: `data:image/png;base64,${image.toString('base64')}`
          });
        })
        .catch(next);
    });
  });

  app.post(
    '/api/users/signups/verifications',
    validateAccount,
    function verify(req, res, next) {
      passport.authenticate('captcha', (err, payload) => {
        if (err) {
          const status =
            err.reason === VerificationErrorReason.Expired ? 401 : 400;
          return res.status(status).send('Invalid captcha, please try again');
        }
        if (!payload) return res.sendStatus(400);

        req.payload = payload;
        next();
      })(req, res, next);
    },
    function role(req, res, next) {
      Role.getRole('USER_ROLE', (err, role) => {
        req.userRole = role;
        next(err);
      });
    },
    function(req, res, next) {
      const attempt = String(req.body.captchaText || '').toUpperCase();
      hasher.validPassword(attempt, req.payload.captcha, (err, valid) => {
        if (err) return next(err);

        if (!valid) {
          return res.status(403).send('Invalid captcha, please try again.');
        }

        const user = {
          username: req.payload.subject,
          roleId: req.userRole.id,
          displayName: req.account.displayName,
          email: req.account.email,
          phones: req.account.phones,
        };

        log.info('account signup requested', {
          username: user.username,
          displayName: user.displayName,
          email: user.email,
          phones: user.phones
        });

        const credentials = { username: user.username, password: req.account.password };
        createLocalAccountForUser(credentials, localAccount => {
          return new api.User().create({
            ...user,
            authentication: {
              idpAccountId: localAccount.id,
              authenticationConfiguration: {
                name: 'local'
              }
            }
          });
        })
          .then(newUser => {
            newUser = userTransformer.transform(newUser, {
              path: req.getRoot()
            });
            res.json(newUser);
          })
          .catch(err => {
            next(err);
          });
      });
    }
  );

  /**
   * TODO:
   * * 2026-07-15 - This route should be defunct on the next release of the iOS app.  The web app uses
   *   /api/next-users/search, which will become /api/users/search pending some refactoring of user
   *   functions to typescript.
   * * openapi supports array query parameters using the pipe `|` delimiter;
   *   use that instead of comma for the `populate` query param. on the other hand,
   *   this only actually supports a singular `populate` key, so why bother with
   *   the split anyway?
   */
  app.get(
    '/api/users',
    security.authentication.bearerAuthentication,
    access.authorize('READ_USER'),
    async function(req, res) {
      const limit = req.query.limit || null;
      const start = req.query.start || null;
      if (limit) {
        const emptyPage = pageOf([], {
          totalCount: 0,
          pageSize: 0,
          pageIndex: 0,
        });
        const pageWithLinks = pageTransformer.transform(emptyPage, req, start, limit);
        return res.json(pageWithLinks);
      }
      res.json([]);
    }
  );

  app.get(
    '/api/users/count',
    security.authentication.bearerAuthentication,
    access.authorize('READ_USER'),
    function(req, res, next) {
      var filter = {};

      if (req.query) {
        for (let [key, value] of Object.entries(req.query)) {
          if (
            key == 'populate' ||
            key == 'limit' ||
            key == 'start' ||
            key == 'sort' ||
            key == 'forceRefresh'
          ) {
            continue;
          }
          filter[key] = value;
        }
      }

      new api.User().count({ filter: filter }, function(err, count) {
        if (err) return next(err);

        res.json({ count: count });
      });
    }
  );

  // get info for the user bearing a token, i.e get info for myself
  app.get('/api/users/myself', security.authentication.bearerAuthentication, function(
    req,
    res
  ) {
    var user = userTransformer.transform(req.user, { path: req.getRoot() });
    res.json(user);
  });

  // TODO: should be patch
  // update myself
  app.put(
    '/api/users/myself',
    security.authentication.bearerAuthentication,
    userContentUpload.single('avatar'),
    handleUserContentUploadError,
    function(req, res, next) {
      if (req.param('displayName'))
        req.user.displayName = req.param('displayName');
      if (req.param('email')) req.user.email = req.param('email');

      var phone = req.param('phone');
      if (phone) {
        req.user.phones = [
          {
            type: 'Main',
            number: phone
          }
        ];
      }

      new api.User().update(req.user, { avatar: req.file }, function(
        err,
        updatedUser
      ) {
        if (err) return next(err);

        updatedUser = userTransformer.transform(updatedUser, {
          path: req.getRoot()
        });
        res.json(updatedUser);
      });
    }
  );

  app.put(
    '/api/users/myself/password',
    passport.authenticate('local', { session: false }),
    function(req, res, next) {
      if (Authentication.identityProviderTypeOf(req.user.authentication) !== 'local') {
        return res.sendStatus(404);
      }

      const password = req.param('newPassword');
      const confirm = req.param('newPasswordConfirm');
      if (!password) {
        return res.status(400).send('newPassword is required');
      }

      if (!confirm) {
        return res.status(400).send('newPasswordConfirm is required');
      }

      if (password !== confirm) {
        return res.status(400).send('Passwords do not match');
      }

      changeLocalPassword(req.user, password, res).catch(next);
    }
  );

  // update status for myself
  app.put('/api/users/myself/status', security.authentication.bearerAuthentication, function(
    req,
    res
  ) {
    var status = req.param('status');
    if (!status)
      return res.status(400).send("Missing required parameter 'status'");
    req.user.status = status;

    new api.User().update(req.user, function(err, updatedUser) {
      updatedUser = userTransformer.transform(updatedUser, {
        path: req.getRoot()
      });
      res.json(updatedUser);
    });
  });

  // remove status for myself
  app.delete(
    '/api/users/myself/status',
    security.authentication.bearerAuthentication,
    function(req, res) {
      req.user.status = undefined;
      new api.User().update(req.user, function(err, updatedUser) {
        updatedUser = userTransformer.transform(updatedUser, {
          path: req.getRoot()
        });
        res.json(updatedUser);
      });
    }
  );

  // get user by id
  app.get(
    '/api/users/:userId',
    security.authentication.bearerAuthentication,
    access.authorize('READ_USER'),
    function(req, res) {
      var user = userTransformer.transform(req.userParam, {
        path: req.getRoot()
      });
      res.json(user);
    }
  );

  // Update a specific user
  app.put(
    '/api/users/:userId',
    security.authentication.bearerAuthentication,
    access.authorize('UPDATE_USER'),
    userContentUpload.fields([{ name: 'avatar' }, { name: 'icon' }]),
    handleUserContentUploadError,
    parseIconUpload,
    function(req, res, next) {
      const user = req.userParam;

      if (req.param('displayName')) user.displayName = req.param('displayName');
      if (req.param('email')) user.email = req.param('email');

      let activated = false;
      if (req.param('active') === true || req.param('active') === 'true') {
        activated = !user.active;
        user.active = true;
      }

      let enabled = false;
      let disabled = false;
      if (req.param('enabled') === true || req.param('enabled') === 'true') {
        enabled = user.enabled !== true;
        user.enabled = true;
      } else if (
        req.param('enabled') === false ||
        req.param('enabled') === 'false'
      ) {
        disabled = user.enabled !== false;
        user.enabled = false;
      }

      // Need UPDATE_USER_ROLE to change a users role
      let roleChanged = false;
      if (
        req.param('roleId') &&
        userRoleHasPermission(req.user, 'UPDATE_USER_ROLE')
      ) {
        const currentRoleId = user.roleId && user.roleId._id ? user.roleId._id.toString() : String(user.roleId);
        roleChanged = req.param('roleId') !== currentRoleId;
        user.roleId = req.param('roleId');
      }

      const phone = req.param('phone');
      if (phone) {
        user.phones = [
          {
            type: 'Main',
            number: phone
          }
        ];
      }
      const files = req.files || {};
      const [avatar] = files.avatar || [];
      const [icon] = files.icon || [];
      new api.User().update(user, { avatar, icon }, function(err, updatedUser) {
        if (err) return next(err);

        if (activated) {
          log.info('user account activated', {
            user: updatedUser.username,
            userId: updatedUser._id.toString(),
            activatedBy: req.user.username,
            activatedTime: new Date().toISOString()
          });
        }

        if (enabled) {
          log.info('user account enabled', {
            user: updatedUser.username,
            userId: updatedUser._id.toString(),
            enabledBy: req.user.username,
            enabledTime: new Date().toISOString()
          });
        }

        if (disabled) {
          log.info('user account disabled', {
            user: updatedUser.username,
            userId: updatedUser._id.toString(),
            disabledBy: req.user.username,
            disabledTime: new Date().toISOString()
          });
        }

        if (roleChanged) {
          const newRole = updatedUser.roleId;
          log.info('user role changed', {
            user: updatedUser.username,
            userId: updatedUser._id.toString(),
            newRole: newRole && newRole.name ? newRole.name : String(newRole),
            newRoleId: newRole && newRole._id ? newRole._id.toString() : String(newRole),
            changedBy: req.user.username,
            changedTime: new Date().toISOString()
          });
        }

        updatedUser = userTransformer.transform(updatedUser, {
          path: req.getRoot()
        });
        res.json(updatedUser);
      });
    }
  );

  // Update a specific user's password
  // Need UPDATE_USER_PASSWORD to change a users password
  // TODO this needs to be update to use the UPDATE_USER_PASSWORD permission when Android is updated to handle that permission
  app.put(
    '/api/users/:userId/password',
    security.authentication.bearerAuthentication,
    access.authorize('UPDATE_USER_ROLE'),
    function(req, res, next) {
      const user = req.userParam;

      if (Authentication.identityProviderTypeOf(user.authentication) !== 'local') {
        return res.sendStatus(404);
      }

      const password = req.param('password');
      const passwordconfirm = req.param('passwordconfirm');
      if (!password) {
        return res.status(400).send('password is required');
      }

      if (!passwordconfirm) {
        return res.status(400).send('passwordconfirm is required');
      }

      if (password !== passwordconfirm) {
        return res.status(400).send('Passwords do not match');
      }

      changeLocalPassword(user, password, res, req.user).catch(next);
    }
  );

  // Delete a specific user
  app.delete(
    '/api/users/:userId',
    security.authentication.bearerAuthentication,
    access.authorize('DELETE_USER'),
    function(req, res, next) {
      const user = req.userParam;
      /*
      Delete any local account with the user's username regardless of the user's authentication, e.g., when the user
      has no authentication, so the account does not block creating a new user with the same username.  Delete the
      account before the user, so if deleting the account fails, the user remains for an admin to delete again.
      */
      security.authentication.localIdpService.deleteAccount(user.username).then(() => {
        new api.User().delete(user, function(err) {
          if (err) return next(err);

          log.info('user account deleted', {
            user: user.username,
            userId: user._id.toString(),
            deletedBy: req.user.username,
            deletedTime: new Date().toISOString()
          });

          res.sendStatus(204);
        });
      }).catch(next);
    }
  );

  // get user avatar/icon by id
  app.get(
    '/api/users/:userId/:content(avatar|icon)',
    security.authentication.bearerAuthentication,
    access.authorize('READ_USER'),
    function(req, res, next) {
      new api.User()[req.params.content](req.userParam, function(err, content) {
        if (err) return next(err);

        if (!content) return res.sendStatus(404);

        var stream = fs.createReadStream(content.path);
        stream.on('open', function() {
          res.type(content.contentType);
          res.header('Content-Length', content.size);
          stream.pipe(res);
        });
        stream.on('error', function() {
          res.sendStatus(404);
        });
      });
    }
  );

  app.post(
    '/api/users/:userId/events/:eventId/recent',
    security.authentication.bearerAuthentication,
    async function(req, res, next) {
      if (userRoleHasPermission(req.user, 'UPDATE_EVENT')) {
        return next();
      } else {
        const hasPermission = await eventPermissions.userHasEventPermission(
          req.event,
          req.user.id,
          'read'
        );
        if (hasPermission) {
          return next();
        }
      }
      return res.sendStatus(403);
    },
    function(req, res, next) {
      new api.User().addRecentEvent(req.user, req.event, function(err, user) {
        if (err) return next(err);

        res.json(user);
      });
    }
  );

  // logout
  app.post('/api/logout', isAuthenticated('bearer'), function(req, res, next) {
    if (req.user) {
      new api.User().logout(req.token, function(err) {
        if (err) return next(err);
        res.status(200).json({ success: true });
      });
    } else {
      // call to logout with an invalid token, nothing to do
      res.sendStatus(200);
    }
  });
};
