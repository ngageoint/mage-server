import mongoose from 'mongoose'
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
 * Identity providers persist in the legacy `authenticationconfigurations` collection, so this repository uses the legacy
 * authentication configuration model from `models/authenticationconfiguration.js`.
 * TODO: users-next: replace with a dedicated identity provider schema and model
 */
export type LegacyAuthenticationConfigurationModel = typeof LegacyAuthenticationConfiguration.Model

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

  /**
   * Return `null` if no identity provider, or more than one, has the given name.  The legacy unique index only
   * requires names to be unique per authentication type, but this repository assumes names are globally unique.
   */
  async findIdpByName(name: string): Promise<IdentityProvider | null> {
    const docs = await this.#model.find({ name }).limit(2).lean<LegacyAuthenticationConfigurationDocument[]>()
    if (docs.length > 1) {
      console.error(`multiple identity providers have the name ${name}`)
      return null
    }
    return docs.length ? this.#entityForDoc(docs[0]) : null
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

export class MongooseAuthenticationBindingRepository implements AuthenticationBindingRepository {

    saveBindingIdentity(userId: UserId, identity: UserIdentity): Promise<AuthenticationBinding | Error> {
        throw new Error('Method not implemented.')
    }
}
