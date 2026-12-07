"use strict";

const mongoose = require('mongoose')
  , async = require('async')
  , Token = require('./token')
  , Login = require('./login')
  , Event = require('./event')
  , Team = require('./team')
  , Observation = require('./observation')
  , Authentication = require('./authentication')
  , FilterParser = require('../utilities/filterParser');

const Schema = mongoose.Schema;

const PhoneSchema = new Schema({
  type: { type: String, required: true },
  number: { type: String, required: true }
}, {
  versionKey: false,
  _id: false
});

const UserSchema = new Schema(
  {
    // Usernames cannot change after enrollment, because the local identity provider account references the username.
    username: { type: String, required: true, unique: true, immutable: true },
    displayName: { type: String, required: true },
    email: { type: String, required: false },
    phones: [PhoneSchema],
    avatar: {
      contentType: { type: String, required: false },
      size: { type: Number, required: false },
      relativePath: { type: String, required: false }
    },
    icon: {
      type: { type: String, enum: ['none', 'upload', 'create'], default: 'none' },
      text: { type: String },
      color: { type: String },
      contentType: { type: String, required: false },
      size: { type: Number, required: false },
      relativePath: { type: String, required: false }
    },
    active: { type: Boolean, required: true },
    enabled: { type: Boolean, default: true, required: true },
    roleId: { type: Schema.Types.ObjectId, ref: 'Role', required: true },
    status: { type: String, required: false, index: 'sparse' },
    recentEventIds: [{ type: Number, ref: 'Event' }],
  },
  {
    versionKey: false,
    timestamps: {
      updatedAt: 'lastUpdated'
    },
    toObject: {
      transform: DbUserToObject
    },
    toJSON: {
      transform: DbUserToObject
    }
  }
);

/**
 * The authentication references the user, so populate the authentication of a user through this virtual.
 */
UserSchema.virtual('authentication', {
  ref: 'Authentication',
  localField: '_id',
  foreignField: 'userId',
  justOne: true,
});

// Lowercase the username we store, this will allow for case insensitive usernames
// Validate that username does not already exist
// TODO: users-next move to entity layer
UserSchema.pre('save', function (next) {
  const user = this;
  if (user.isNew) {
    user.username = user.username.toLowerCase();
  }
  next()
});

// TODO: users-next: move to app/entity layer
UserSchema.pre('save', function (next) {
  const user = this;
  if (user.active === false || user.enabled === false) {
    Token.removeTokensForUser(user, function (err) {
      next(err);
    });
  } else {
    next();
  }
});

let userLocationModel = null;
let recentUserLocationModel = null;

/**
 * The Location and CappedLocation mongoose models are registered by the
 * locations adapters at application boot time rather than self-registering
 * on require like the other legacy models in this file, so this module
 * cannot resolve them by name and instead needs the repositories injected
 * from app.ts once they exist.
 */
exports.initialize = function (locationRepos) {
  userLocationModel = locationRepos.userLocationRepo;
  recentUserLocationModel = locationRepos.recentUserLocationRepo;
};

UserSchema.pre('deleteOne', { document: true, query: false }, function (next) {
  const user = this;

  async.parallel({
    location: function (done) {
      if (!userLocationModel) {
        return done();
      }
      userLocationModel.deleteLocationsForUser(user._id.toHexString()).then(() => done(), err => done(err));
    },
    cappedlocation: function (done) {
      if (!recentUserLocationModel) {
        return done();
      }
      recentUserLocationModel.deleteLocationsForUser(user._id.toHexString()).then(() => done(), err => done(err));
    },
    token: function (done) {
      Token.removeTokensForUser(user, done);
    },
    login: function (done) {
      Login.removeLoginsForUser(user, done);
    },
    observation: function (done) {
      Observation.removeUser(user, done);
    },
    eventAcl: function (done) {
      Event.removeUserFromAllAcls(user, function (err) {
        done(err);
      });
    },
    teamAcl: function (done) {
      Team.removeUserFromAllAcls(user, done);
    },
    authentication: function (done) {
      Authentication.removeAuthenticationsForUser(user._id, done);
    }
  },
    function (err) {
      next(err);
    });
});

// eslint-disable-next-line complexity
function DbUserToObject(user, userOut, options) {
  userOut.id = userOut._id;
  delete userOut._id;

  delete userOut.avatar;

  if (userOut.icon) { // TODO remove if check, icon is always there
    delete userOut.icon.relativePath;
  }

  if (!!user.roleId && typeof user.roleId.toObject === 'function') {
    userOut.role = user.roleId.toObject();
    delete userOut.roleId;
  }

  // the authentication is a virtual, so it is only present when populated
  if (!!user.authentication && typeof user.authentication.toObject === 'function') {
    userOut.authentication = user.authentication.toObject({ virtuals: true });
  }

  if (user.avatar && user.avatar.relativePath) {
    // TODO, don't really like this, need a better way to set user resource, route
    userOut.avatarUrl = [(options.path ? options.path : ""), "api", "users", user._id, "avatar"].join("/");
  }

  if (user.icon && user.icon.relativePath) {
    // TODO, don't really like this, need a better way to set user resource, route
    userOut.iconUrl = [(options.path ? options.path : ""), "api", "users", user._id, "icon"].join("/");
  }

  return userOut;
}

exports.transform = DbUserToObject;

// Creates the Model for the User Schema
const User = mongoose.model('User', UserSchema);
exports.Model = User;
exports.Schema = UserSchema;

exports.getUserById = function (id, callback) {
  let result = User.findById(id).populate('roleId').populate({ path: 'authentication', populate: { path: 'idpId' } });
  if (typeof callback === 'function') {
    result = result.then(
      user => {
        callback(null, user);
      },
      err => {
        callback(err);
      });
  }
  return result;
};

exports.getUserByUsername = function (username, callback) {
  User.findOne({ username: username.toLowerCase() }).populate('roleId').populate({ path: 'authentication', populate: { path: 'idpId' } }).exec().then(r => callback(null, r), e => callback(e));
};

/**
 * The strategy is an authentication configuration.
 */
exports.getUserByAuthenticationStrategy = function (strategy, uid, callback) {
  const findUser = async () => {
    const authentication = await Authentication.getAuthenticationByStrategy(strategy, uid);
    if (!authentication) {
      return null;
    }
    return await User.findById(authentication.userId).populate('roleId').populate({ path: 'authentication', populate: { path: 'idpId' } }).exec();
  };
  findUser().then(user => callback(null, user), err => callback(err));
}

function createQueryConditions(filter) {
  const conditions = FilterParser.parse(filter);

  if (filter.active) {
    conditions.active = filter.active === 'true';
  }
  if (filter.enabled) {
    conditions.enabled = filter.enabled === 'true';
  }

  return conditions;
}

exports.count = function (options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }

  options = options || {};
  const filter = options.filter || {};

  const conditions = createQueryConditions(filter);

  User.countDocuments(conditions).then(
    count => callback(null, count),
    err => callback(err)
  );
};

/**
 * Create the user, and then the authentication that references the user.  If creating the authentication fails, remove
 * the user, so a failed attempt does not leave a user who cannot sign in.
 */
exports.createUser = function (user, callback) {
  // Fail fast with a conflict status if the username is already taken.
  User.findOne({ username: user.username.toLowerCase() }).then(async existing => {
    if (existing) {
      const error = new Error('username already exists');
      error.status = 409;
      return callback(error);
    }
    const newUser = await User.create({
      username: user.username,
      displayName: user.displayName,
      email: user.email,
      phones: user.phones,
      active: user.active,
      roleId: user.roleId,
      avatar: user.avatar,
      icon: user.icon,
    });
    try {
      await Authentication.createAuthentication({ ...user.authentication, userId: newUser._id });
    }
    catch (err) {
      // delete without the document middleware, because the user has no related data yet
      await User.deleteOne({ _id: newUser._id }).catch(() => {});
      throw err;
    }
    await newUser.populate([ { path: 'roleId' }, { path: 'authentication', populate: { path: 'idpId' } } ]);
    callback(null, newUser);
  }).catch(err => callback(err));
};

exports.updateUser = function (user, callback) {
  user.save().then(async user => {
    await user.populate([ { path: 'roleId' }, { path: 'authentication', populate: { path: 'idpId' } } ]);
    callback(null, user);
  }).catch(err => callback(err));
};

exports.deleteUser = function (user, callback) {
  user.deleteOne().then(() => callback(null, user), err => callback(err));
};

exports.removeRoleFromUsers = function (role, callback) {
  const roleId = role.id || role._id;
  User.updateMany({ roleId }, { $unset: { roleId: 1 } }).then(
    number => callback(null, number),
    err => callback(err)
  );
};

exports.addRecentEventForUser = function (user, event, callback) {
  let eventIds = Array.from(user.recentEventIds);

  // push new event onto front of the list
  eventIds.unshift(event._id);

  // remove duplicates
  eventIds = eventIds.filter(function (eventId, index) {
    return eventIds.indexOf(eventId) === index;
  });

  // limit to 5
  if (eventIds.length > 5) {
    eventIds = eventIds.slice(0, 5);
  }

  User.findByIdAndUpdate(user._id, { recentEventIds: eventIds }, { new: true }).then(
    user => callback(null, user),
    err => callback(err)
  );
};

exports.removeRecentEventForUsers = function (event, callback) {
  const update = {
    $pull: { recentEventIds: event._id }
  };

  User.updateMany({}, update, {}).then(
    () => callback(null),
    err => callback(err)
  );
};
