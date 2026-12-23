import mongoose from 'mongoose'
import * as LegacyAuthentication from '../models/authentication'
import * as LegacyAuthenticationConfiguration from '../models/authenticationconfiguration'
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
   * Migration `034-idp-enrollment-policies` populates the policy for existing documents, but documents that the legacy
   * admin web app creates have no role to assign.
   */
  userEnrollmentPolicy?: {
    accountApprovalRequired: boolean
    assignRole?: mongoose.Types.ObjectId
    assignToTeams: mongoose.Types.ObjectId[]
    assignToEvents: number[]
  }
  /**
   * Migration `034-idp-enrollment-policies` populates the policy for existing documents.
   */
  deviceEnrollmentPolicy?: {
    deviceApprovalRequired: boolean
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
      },
      deviceEnrollmentPolicy: {
        // match the legacy provisioning behavior that requires approval unless explicitly disabled
        deviceApprovalRequired: doc.deviceEnrollmentPolicy?.deviceApprovalRequired !== false,
      }
    }
  }
}

/**
 * Authentication bindings persist as legacy authentication documents from `models/authentication.js`, which the legacy
 * sign-in routes require.  Each authentication document references its user by `userId`, and the unique index on
 * `userId` allows a user to have a binding to only one identity provider.
 * TODO: users-next: relax the unique index to support multiple identity providers per user
 */
export class MongooseAuthenticationBindingRepository implements AuthenticationBindingRepository {

  readonly #authModel: LegacyAuthenticationModel

  constructor(authModel: LegacyAuthenticationModel) {
    this.#authModel = authModel
  }

  async saveBindingIdentity(userId: UserId, idp: Pick<IdentityProvider, 'id'>, identity: Omit<UserIdentity, 'idpId'>): Promise<AuthenticationBinding | Error> {
    const { idpAccountId } = identity
    const existingAuth = await this.#authModel.findOne({ userId })
    if (existingAuth) {
      if (String(existingAuth.idpId) !== idp.id) {
        return new Error(`user ${userId} already has a binding to another identity provider`)
      }
      existingAuth.idpAccountId = idpAccountId
      const saved = await existingAuth.save().catch(errorForDuplicateBinding(userId, idp, idpAccountId))
      return saved instanceof Error ? saved : bindingForAuthentication(userId, idp.id, saved)
    }
    const auth = await this.#authModel.create({ userId, idpId: idp.id, idpAccountId })
      .catch(errorForDuplicateBinding(userId, idp, idpAccountId))
    if (auth instanceof Error) {
      return auth
    }
    return bindingForAuthentication(userId, idp.id, auth)
  }
}

/**
 * The unique indexes allow only one user to authenticate with an identity provider account, and only one binding for
 * each user.
 */
function errorForDuplicateBinding(userId: UserId, idp: Pick<IdentityProvider, 'id'>, idpAccountId: string): (err: any) => Error {
  return err => {
    if (err?.code !== 11000) {
      throw err
    }
    if (err.keyPattern?.userId) {
      return new Error(`user ${userId} already has a binding`)
    }
    return new Error(`account ${idpAccountId} of identity provider ${idp.id} already has a binding to another user`)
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
