"use strict";

const mongoose = require('mongoose');

const Schema = mongoose.Schema;

const AuthenticationSchema = new Schema(
  {
    type: { type: String, required: true },
    id: { type: String, required: false },
    /**
     * The identifier of the account native to the identity provider, which corresponds to `idpAccountId` of the
     * `UserIdentity` entity, such as the ID of a local identity provider account
     */
    idpAccountId: { type: String, required: false },
    authenticationConfigurationId: { type: Schema.Types.ObjectId, ref: 'AuthenticationConfiguration', required: false }
  },
  {
    timestamps: {
      updatedAt: 'lastUpdated'
    },
    toObject: {
      transform: DbAuthenticationToObject
    }
  }
);

function DbAuthenticationToObject(authIn, authOut, options) {
  delete authOut._id
  authOut.id = authIn._id
  if (authIn.populated('authenticationConfigurationId') && authIn.authenticationConfigurationId) {
    delete authOut.authenticationConfigurationId;
    authOut.authenticationConfiguration = authIn.authenticationConfigurationId.toObject(options);
    // clients still read the type from the authentication, but the stored type is inconsistent across protocols
    authOut.type = authIn.authenticationConfigurationId.type;
  }
  return authOut;
}

AuthenticationSchema.virtual('authenticationConfiguration').get(function () {
  return this.populated('authenticationConfigurationId') ? this.authenticationConfigurationId : null;
});

const Authentication = mongoose.model('Authentication', AuthenticationSchema);
exports.Model = Authentication;

/**
 * Return the type of the identity provider the given authentication references, e.g., `local`, or null if the
 * authentication does not reference an identity provider.  The authentication configuration must be populated.  Do not
 * read the `type` the authentication document stores, because that is the provider type for some protocols and the
 * provider name for others.
 */
exports.identityProviderTypeOf = function (authentication) {
  return authentication && authentication.authenticationConfiguration ? authentication.authenticationConfiguration.type : null;
};

/**
 * Find the authentications for the given account ID, native to the identity provider, that reference the given
 * authentication configuration, followed by those that do not reference any configuration, such as after an admin
 * deleted it.  Only the `type` remains to associate the latter with a configuration, and depending on the protocol, that
 * is either the type or the name of the configuration.
 */
exports.getAuthenticationsByStrategy = function (strategy, uid) {
  return Authentication.find({
    id: uid,
    $or: [
      { authenticationConfigurationId: strategy._id },
      { authenticationConfigurationId: null, type: { $in: [ strategy.type, strategy.name ] } }
    ]
  }).sort({ authenticationConfigurationId: -1 }).exec();
};

exports.getAuthenticationsByType = function (type) {
  return Authentication.find({ type: type }).exec();
};

exports.countAuthenticationsByAuthConfigId = function (authConfigId) {
  return Authentication.countDocuments({ authenticationConfigurationId: authConfigId }).exec();
};

/**
 * Local authentication documents do not store credentials.  The local identity provider stores the credentials and
 * security status of local accounts, and the `idpAccountId` of a local authentication document references the local
 * identity provider account.
 */
exports.createAuthentication = function (authentication) {
  const document = {
    id: authentication.id,
    idpAccountId: authentication.idpAccountId,
    type: authentication.type,
    authenticationConfigurationId: authentication.authenticationConfigurationId,
  }
  return Authentication.create(document);
};

exports.updateAuthentication = function (authentication) {
  return authentication.save();
};

exports.removeAuthenticationById = function (authenticationId, done) {
  Authentication.findByIdAndDelete(authenticationId).then(
    r => done(null, r),
    e => done(e)
  );
};
