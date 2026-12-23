import {
  LocalIdpAccount,
  LocalIdpAccountLockedError,
  LocalIdpAccountNotFoundError,
  LocalIdpAuthenticationResult,
  LocalIdpCredentials, LocalIdpDuplicateUsernameError, LocalIdpInvalidAccountLockPolicyError, LocalIdpInvalidPasswordError,
  LocalIdpPasswordMismatchError, LocalIdpSecurityPolicy, LocalIdpVersionConflictError
} from './local-idp.entities'


export type LocalIdpError =
  | LocalIdpAccountLockedError
  | LocalIdpAccountNotFoundError
  | LocalIdpDuplicateUsernameError
  | LocalIdpInvalidAccountLockPolicyError
  | LocalIdpInvalidPasswordError
  | LocalIdpPasswordMismatchError
  | LocalIdpVersionConflictError

export interface MageLocalIdentityProviderService {
  readSecurityPolicy(): Promise<LocalIdpSecurityPolicy>
  /**
   * Return an error without saving if the given policy is invalid.
   */
  saveSecurityPolicy(policy: LocalIdpSecurityPolicy): Promise<LocalIdpSecurityPolicy | LocalIdpInvalidAccountLockPolicyError>
  createAccount(credentials: LocalIdpCredentials): Promise<LocalIdpAccount | LocalIdpError>
  /**
   * Return `null` if no account for the given username exists.
   */
  deleteAccount(username: string): Promise<LocalIdpAccount | null>
  /**
   * Return `null` if no account for the given username exists.  If authentication fails, update the corresponding
   * account according to the service's account lock policy.  Return a failed result with a version conflict error if
   * the account changed too many times concurrently, so the service could not save the result of the authentication attempt.
   */
  authenticate(credentials: LocalIdpCredentials): Promise<LocalIdpAuthenticationResult | null>
  /**
   * Replace the password of the account for the given username, and retain the previous password according to the
   * password history requirement of the security policy.  Unlock the account and reset its security status, so the
   * account owner can authenticate with the new password even if the account lock policy locked the account.
   * Return an error without saving if the new password does not satisfy the password requirements of the security
   * policy.  Return a version conflict error without saving if the account kept changing concurrently.  Return `null`
   * if no account for the given username exists.
   */
  changePassword(credentials: LocalIdpCredentials): Promise<LocalIdpAccount | LocalIdpInvalidPasswordError | LocalIdpVersionConflictError | null>
}
