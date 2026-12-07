"use strict";

const mongoose = require('mongoose');

const Schema = mongoose.Schema;

const AuthenticationSchema = new Schema(
  {
    /**
     * The identifier of the account native to the identity provider, which corresponds to `idpAccountId` of the
     * `UserIdentity` entity, such as the profile ID from an OAuth provider, or the ID of a local identity provider
     * account
     */
    idpAccountId: { type: String, required: true },
    /**
     * The identity provider, which corresponds to `idpId` of the `UserIdentity` entity
     */
    idpId: { type: Schema.Types.ObjectId, ref: 'AuthenticationConfiguration', required: false },
    /**
     * The user that authenticates with the identity provider account
     */
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true }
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

// the migration 037-remove-authentication-type creates this index, because the app disables automatic indexing
AuthenticationSchema.index({ idpId: 1, idpAccountId: 1 }, { unique: true });
// the migration 038-authentication-user-reference creates this index
AuthenticationSchema.index({ userId: 1 }, { unique: true });

/**
 * Clients expect the legacy attribute names for the identity provider, so map `idpId` to `authenticationConfiguration`
 * when populated, or to `authenticationConfigurationId` otherwise.
 */
function DbAuthenticationToObject(authIn, authOut, options) {
  delete authOut._id
  authOut.id = authIn._id
  delete authOut.idpId;
  // the authentication is part of the user document clients receive
  delete authOut.userId;
  if (authIn.populated('idpId') && authIn.idpId) {
    authOut.authenticationConfiguration = authIn.idpId.toObject(options);
    // clients read the type from the authentication
    authOut.type = authIn.idpId.type;
  }
  else {
    authOut.authenticationConfigurationId = authIn.idpId || null;
  }
  return authOut;
}

AuthenticationSchema.virtual('authenticationConfiguration').get(function () {
  return this.populated('idpId') ? this.idpId : null;
});

const Authentication = mongoose.model('Authentication', AuthenticationSchema);
exports.Model = Authentication;

/**
 * Return the type of the identity provider the given authentication references, e.g., `local`, or null if the
 * authentication does not reference an identity provider.  The authentication configuration must be populated.
 */
exports.identityProviderTypeOf = function (authentication) {
  return authentication && authentication.authenticationConfiguration ? authentication.authenticationConfiguration.type : null;
};

/**
 * Find the authentication for the given account ID, native to the identity provider, that references the given
 * authentication configuration.
 */
exports.getAuthenticationByStrategy = function (strategy, uid) {
  return Authentication.findOne({ idpId: strategy._id, idpAccountId: uid }).exec();
};

exports.countAuthenticationsByAuthConfigId = function (authConfigId) {
  return Authentication.countDocuments({ idpId: authConfigId }).exec();
};

/**
 * Local authentication documents do not store credentials.  The local identity provider stores the credentials and
 * security status of local accounts, and the `idpAccountId` of a local authentication document references the local
 * identity provider account.
 */
exports.createAuthentication = function (authentication) {
  const document = {
    idpAccountId: authentication.idpAccountId,
    idpId: authentication.idpId,
    userId: authentication.userId,
  }
  return Authentication.create(document);
};

exports.updateAuthentication = function (authentication) {
  return authentication.save();
};

exports.removeAuthenticationsForUser = function (userId, done) {
  Authentication.deleteMany({ userId }).then(
    r => done(null, r),
    e => done(e)
  );
};
