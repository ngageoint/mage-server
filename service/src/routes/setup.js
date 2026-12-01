module.exports = function (app, security) {
  var async = require('async')
    , Role = require('../models/role')
    , User = require('../models/user')
    , Device = require('../models/device')
    , userTransformer = require('../transformers/user')
    , { createLocalAccountForUser } = require('../authentication/local')
    , AuthenticationConfiguration = require('../models/authenticationconfiguration');

  function authorizeSetup(req, res, next) {
    User.count(function (err, count) {
      if (err) next(err);

      if (count > 0) {
        return res.sendStatus(404);
      }

      next();
    });
  }

  function validateSetup(req, res, next) {
    const username = req.param('username');
    if (!username) {
      return res.status(400).send('username is required');
    }

    const password = req.param('password');
    if (!password) {
      return res.status(400).send('password is required');
    }

    const passwordconfirm = req.param('passwordconfirm');
    if (!passwordconfirm) {
      return res.status(400).send('passwordconfirm is required');
    }

    if (password !== passwordconfirm) {
      return res.status(400).send('passwords do not match');
    }

    const uid = req.param('uid');
    if (!uid) {
      return res.send(400).send('uid is required');
    }

    req.device = {
      uid: uid,
      registered: true
    };

    req.credentials = { username, password };

    req.user = {
      username: username,
      displayName: username,
      active: true,
      authentication: {
        type: 'local',
        authenticationConfiguration: {
          name: 'local'
        }
      }
    };
    next();
  }

  app.post(
    '/api/setup',
    authorizeSetup,
    validateSetup,
    function (req, res, next) {
      async.waterfall([
        function (done) {
          Role.getRole('ADMIN_ROLE', function (err, role) {
            done(err, role);
          });
        },
        function (role, done) {
          req.user.roleId = role.id;
          done();
        },
        function (done) {
          AuthenticationConfiguration.getConfiguration('local', 'local').then(config => {
            req.user.authentication.authenticationConfigurationId = config._id;
            done();
          }).catch(err => {
            done(err);
          });
        },
        function (done) {
          createLocalAccountForUser(req.credentials, localAccount => {
            req.user.authentication.idpAccountId = localAccount.id;
            return new Promise((resolve, reject) => {
              User.createUser(req.user, (err, user) => err ? reject(err) : resolve(user));
            });
          })
            .then(user => done(null, user))
            .catch(err => done(err));
        },
        function (user, done) {
          req.device.registered = true;
          req.device.userId = user._id;
          Device.createDevice(req.device)
            .then(device => done(null, user, device))
            .catch(err => done(err));
        }
      ], function (err, user, device) {
        if (err) return next(err);

        res.json({ user: userTransformer.transform(user, { path: req.getRoot() }), device: device });
      });
    }
  );

};
