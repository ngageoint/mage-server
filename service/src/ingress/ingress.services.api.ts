import { EntityNotFoundError, EntityNotUniqueError, InfrastructureError } from '../app.api/app.api.errors'
import { Role } from '../entities/authorization/entities.authorization'
import { User } from '../entities/users/entities.users'
import { AuthenticationBinding, IdentityProvider, IdentityProviderAccount, UserEnrollmentPolicy } from './ingress.entities'

export type EnrollmentResult =
  | {
    enrolled: {
      mageAccount: User,
      role: Role,
      idp: IdentityProvider,
      authBinding: AuthenticationBinding,
    }
    error: false
  }
  | {
    enrolled: false
    /**
     * EntityNotUniqueError indicates the account username already exists.
     * EntityNotFoundError indicates the given role or identity provider does not exist.
     */
    error: EntityNotUniqueError | EntityNotFoundError | InfrastructureError
  }

/**
 * Enrollment Service is a shared application service that creates a new Mage
 * account from the given identity provider account.  The service applies the
 * enrollment policy from the named identity provider, and binds the Mage
 * account's authentication to the identity provider.
 */
export type EnrollmentService = {
  (idpName: string, idpAccount: IdentityProviderAccount, policyOverride?: Partial<UserEnrollmentPolicy>): Promise<EnrollmentResult>
}
