import { RoleId } from '../entities/authorization/entities.authorization'
import { MageEventId } from '../entities/events/entities.events'
import { TeamId } from '../entities/teams/entities.teams'
import { User, UserAccountSeedSpec, UserId } from '../entities/users/entities.users'

export const AuthenticationProtocolId = {
  Local: 'local',
  LDAP: 'ldap',
  OAuth: 'oauth',
  OIDC: 'oidc',
  SAML: 'saml',
} as const

/**
 * An authentication protocol defines the sequence of messages between a user, a service provider (Mage), and an
 * identity provider (Google, Meta, Okta, Auth0, Microsoft, GitHub) necessary to securely inform the service provider
 * that the user is valid.  Authentication protocols are OpenID Connect, OAuth, SAML, LDAP, and Mage's own local
 * password authentication database.
 */
export type AuthenticationProtocolId = typeof AuthenticationProtocolId[keyof typeof AuthenticationProtocolId]

export type IdentityProviderId = string

/**
 * An identity provider (IDP) is a service that maintains user profiles and that Mage trusts to authenticate user
 * credentials using a specific authentication protocol.  Mage delegates user authentication to identity providers.
 * Within Mage, the identity provider's protocol implementation maps the provider's user profile/account attributes to
 * a Mage user profile.  This identity provider entity encapsulates the authentication protocol parameters to enable
 * communication to a specific identity provider service.
 */
export type IdentityProvider = {
  id: IdentityProviderId
  name: string
  title: string
  protocol: AuthenticationProtocolId
  // protocolSettings: Record<string, any>
  // enabled: boolean
  // lastUpdated: Date
  userEnrollmentPolicy: UserEnrollmentPolicy
  deviceEnrollmentPolicy: DeviceEnrollmentPolicy
  // textColor?: string
  // buttonColor?: string
  // icon?: Buffer
}

/**
 * Enrollment policy defines rules and effects to apply when a new user establishes a Mage account.
 */
export type UserEnrollmentPolicy = {
  /**
   * When true, an administrator must approve and activate new user accounts.
   */
  accountApprovalRequired: boolean
  assignRole: RoleId
  assignToTeams: TeamId[]
  assignToEvents: MageEventId[]
}

export type DeviceEnrollmentPolicy = {
  /**
   * When true, an administrator must approve and activate new devices associated with user accounts.
   */
  deviceApprovalRequired: boolean
}

/**
 * A user identity maps a Mage user account to an identity provider account.  When a user attempts to authenticate
 * to Mage through an identity provider, a binding must exist between the Mage user account and the identity provider.
 */
export type UserIdentity = {
  idpId: IdentityProviderId
  created: Date
  updated: Date
  // TODO: evaluate for utility of disabling a single ingress/idp path for a user as opposed to the entire account
  // verified: boolean
  // enabled: boolean
  /**
   * The identity provider account ID is the identifier of the account native to the owning identity provider, which is
   * commonly, but not necessarily, the same as the Mage account's username.
   */
  idpAccountId: string
  // TODO: unused for now
  // idpAccountAttrs?: Record<string, any>
}

/**
 * A user authentication binding captures all the mappings a Mage user has to trusted identity provider identities.
 */
export type AuthenticationBinding = {
  userId: UserId
  identities: Map<IdentityProviderId, UserIdentity>
}

/**
 * An identity provider account is the result of mapping a specific IDP's account fields
 * to a subset of Mage user account fields.  This includes the basic user profile
 * attributes most identity providers track, most importantly a unique `username`.
 * Different identity providers and authentication protocols define their own user
 * profile schema that they will need to map to this Mage type.
 */
export type IdentityProviderAccount = Pick<User, 'username' | 'displayName' | 'email' | 'phones'>
  & {
  /**
   * Commonly the same as `username`
   */
  idpAccountId?: string
  idpAccountAttrs?: Record<string, any>
}

export function mergeEnrollmentPolicies(basePolicy: UserEnrollmentPolicy, policyOverride: Partial<UserEnrollmentPolicy>): UserEnrollmentPolicy {
  return {
    accountApprovalRequired: typeof policyOverride.accountApprovalRequired === 'boolean' ? policyOverride.accountApprovalRequired : basePolicy.accountApprovalRequired,
    assignRole: typeof policyOverride.assignRole === 'string' ? policyOverride.assignRole : basePolicy.assignRole,
    assignToTeams: Array.isArray(policyOverride.assignToTeams) ? [...policyOverride.assignToTeams] : [...basePolicy.assignToTeams],
    assignToEvents: Array.isArray(policyOverride.assignToEvents) ? [...policyOverride.assignToEvents] : [...basePolicy.assignToEvents],
  }
}

/**
 * Return a new user object from the given identity provider account information suitable to persist as a newly
 * enrolled user whose role and active flag comes from the given enrollment policy.
 */
export function createEnrollmentCandidateUser(idpAccount: IdentityProviderAccount, policy: UserEnrollmentPolicy): UserAccountSeedSpec {
  return {
    ...idpAccount,
    active: !policy.accountApprovalRequired,
    roleId: policy.assignRole,
    enabled: true,
  }
}

export type IdentityProviderRepository = {
  findIdpById(id: IdentityProviderId): Promise<IdentityProvider | null>
  findIdpByName(name: string): Promise<IdentityProvider | null>
  // /**
  //  * Update the IDP according to patch semantics.  Remove keys in the given update with `undefined` values from the
  //  * saved record.  Keys not present in the given update will have no affect on the saved record.
  //  */
  // updateIdp(update: Partial<IdentityProviderMutableAttrs> & Pick<IdentityProvider, 'id'>): Promise<IdentityProvider | null>
  // deleteIdp(id: IdentityProviderId): Promise<IdentityProvider | null>
}

export type AuthenticationBindingRepository = {
  /**
   * Return null if the user has no persisted bindings entry.
   */
  // readBindingForUser(userId: UserId): Promise<UserAuthenticationBinding>
  // readAllBindingsForIdp(idpId: IdentityProviderId, paging?: PagingParameters): Promise<PageOf<AuthenticationBinding>>
  // /**
  //  * Save the given ingress binding to the bindings dictionary for the given user, creating or updating as necessary.
  //  * Return the modified ingress bindings.
  //  */
  saveBindingIdentity(userId: UserId, idp: Pick<IdentityProvider, 'id'>, identity: Omit<UserIdentity, 'idpId'>): Promise<AuthenticationBinding | Error>
  /**
  //  * Return the binding that was deleted, or null if the user did not have a binding to the given IDP.
  //  */
  // deleteBindingIdentity(userId: UserId, idpId: IdentityProviderId): Promise<UserAuthenticationBinding | null>
  // /**
  //  * Return the deleted binding that for the given user, or null if the user had no authentication binding.
  //  */
  // deleteBindingForUser(userId: UserId): Promise<AuthenticationBinding | null>
  // /**
  //  * Return the number of deleted bindings.
  //  */
  // deleteAllBindingsForIdp(idpId: IdentityProviderId): Promise<number>
}
