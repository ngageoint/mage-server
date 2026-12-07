import mongoose from 'mongoose'
import * as LegacyAuthentication from '../models/authentication'
import * as LegacyAuthenticationConfiguration from '../models/authenticationconfiguration'
import { UserDocument } from '../models/user'
import { UserId } from '../entities/users/entities.users'
import {
  IdentityProvider,
  IdentityProviderId,
  IdentityProviderRepository,
  AuthenticationBindingRepository,
  AuthenticationBinding,
  AuthenticationProtocolId,
  UserIdentity
} from './ingress.entities'

/**
 * Identity providers persist in the `identity_providers` collection, formerly `authenticationconfigurations`, which
 * the legacy authentication configuration model from `models/authenticationconfiguration.js` also manages, so this
 * repository uses the legacy model.
 * TODO: users-next: replace with a dedicated identity provider schema and model
 */
export type LegacyAuthenticationConfigurationModel = typeof LegacyAuthenticationConfiguration.Model

export type LegacyAuthenticationModel = typeof LegacyAuthentication.Model

/**
 * The subset of a legacy authentication configuration document relevant to identity providers
 */
type LegacyAuthenticationConfigurationDocument = {
  _id: mongoose.Types.ObjectId
  name: string
  /**
   * The legacy authentication type, e.g., `local`, `oauth`, `openidconnect`
   */
  type: string
  title?: string
  /**
   * Migration `033-user-enrollment-policy` populates the policy for existing documents, but documents that the legacy
   * admin web app creates have no role to assign.
   */
  userEnrollmentPolicy?: {
    accountApprovalRequired: boolean
    assignRole?: mongoose.Types.ObjectId
    assignToTeams: mongoose.Types.ObjectId[]
    assignToEvents: number[]
  }
}

const protocolForLegacyType: Record<string, AuthenticationProtocolId> = {
  local: AuthenticationProtocolId.Local,
  ldap: AuthenticationProtocolId.LDAP,
  oauth: AuthenticationProtocolId.OAuth,
  openidconnect: AuthenticationProtocolId.OIDC,
  saml: AuthenticationProtocolId.SAML,
}

export class MongooseIdentityProviderRepository implements IdentityProviderRepository {

  readonly #model: LegacyAuthenticationConfigurationModel

  constructor(model: LegacyAuthenticationConfigurationModel) {
    this.#model = model
  }

  async findIdpById(id: IdentityProviderId): Promise<IdentityProvider | null> {
    if (!mongoose.isObjectIdOrHexString(id)) {
      return null
    }
    const doc = await this.#model.findById(id).lean<LegacyAuthenticationConfigurationDocument>()
    return doc ? this.#entityForDoc(doc) : null
  }

  async findIdpByName(name: string): Promise<IdentityProvider | null> {
    const doc = await this.#model.findOne({ name }).lean<LegacyAuthenticationConfigurationDocument>()
    return doc ? this.#entityForDoc(doc) : null
  }

  #entityForDoc(doc: LegacyAuthenticationConfigurationDocument): IdentityProvider | null {
    const protocol = protocolForLegacyType[doc.type]
    if (!protocol) {
      console.error(`identity provider ${doc.name} has unknown authentication type ${doc.type}`)
      return null
    }
    const policy = doc.userEnrollmentPolicy
    if (!policy?.assignRole) {
      console.error(`identity provider ${doc.name} has no role to assign in its user enrollment policy`)
      return null
    }
    return {
      id: doc._id.toHexString(),
      name: doc.name,
      title: doc.title || doc.name,
      protocol,
      userEnrollmentPolicy: {
        accountApprovalRequired: policy.accountApprovalRequired,
        assignRole: policy.assignRole.toHexString(),
        assignToTeams: policy.assignToTeams.map(x => x.toHexString()),
        assignToEvents: [ ...policy.assignToEvents ],
      }
    }
  }
}

/**
 * Authentication bindings persist as legacy authentication documents from `models/authentication.js`, which the legacy
 * sign-in routes require.  The `authenticationId` of the user document references the authentication document, so a
 * user can have a binding to only one identity provider.
 * TODO: users-next: replace with a dedicated schema that supports multiple identity providers per user
 */
export class MongooseAuthenticationBindingRepository implements AuthenticationBindingRepository {

  readonly #authModel: LegacyAuthenticationModel
  readonly #userModel: mongoose.Model<UserDocument>

  constructor(authModel: LegacyAuthenticationModel, userModel: mongoose.Model<UserDocument>) {
    this.#authModel = authModel
    this.#userModel = userModel
  }

  async saveBindingIdentity(userId: UserId, idp: Pick<IdentityProvider, 'id'>, identity: Omit<UserIdentity, 'idpId'>): Promise<AuthenticationBinding | Error> {
    const { idpAccountId } = identity
    const user = await this.#userModel.findById(userId)
    if (!user) {
      return new Error(`user ${userId} does not exist`)
    }
    const existingAuth = user.authenticationId ? await this.#authModel.findById(user.authenticationId) : null
    if (existingAuth) {
      if (String(existingAuth.idpId) !== idp.id) {
        return new Error(`user ${userId} already has a binding to another identity provider`)
      }
      existingAuth.idpAccountId = idpAccountId
      const saved = await existingAuth.save().catch(errorForDuplicateIdentity(idp, idpAccountId))
      return saved instanceof Error ? saved : bindingForAuthentication(userId, idp.id, saved)
    }
    const auth = await this.#authModel.create({
      idpAccountId,
      idpId: idp.id,
    }).catch(errorForDuplicateIdentity(idp, idpAccountId))
    if (auth instanceof Error) {
      return auth
    }
    try {
      const linked = await this.#userModel.updateOne({ _id: user._id }, { authenticationId: auth._id })
      if (linked.matchedCount === 1) {
        return bindingForAuthentication(userId, idp.id, auth)
      }
    }
    catch (err) {
      await this.#authModel.deleteOne({ _id: auth._id })
      throw err
    }
    await this.#authModel.deleteOne({ _id: auth._id })
    return new Error(`user ${userId} does not exist`)
  }
}

/**
 * The unique index on the identity provider and account ID allows only one user to authenticate with an identity
 * provider account.
 */
function errorForDuplicateIdentity(idp: Pick<IdentityProvider, 'id'>, idpAccountId: string): (err: any) => Error {
  return err => {
    if (err?.code === 11000) {
      return new Error(`account ${idpAccountId} of identity provider ${idp.id} already has a binding to another user`)
    }
    throw err
  }
}

function bindingForAuthentication(userId: UserId, idpId: IdentityProviderId, auth: InstanceType<LegacyAuthenticationModel>): AuthenticationBinding {
  const { createdAt, lastUpdated } = auth as unknown as { createdAt: Date, lastUpdated: Date }
  const identity: UserIdentity = {
    idpId,
    created: createdAt,
    updated: lastUpdated,
    idpAccountId: auth.idpAccountId,
  }
  return { userId, identities: new Map([ [ idpId, identity ] ]) }
}
