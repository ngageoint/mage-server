import {
  attemptAuthentication, defaultLocalIdpSecurityPolicy, LocalIdpAccount, LocalIdpAuthenticationResult, LocalIdpCredentials,
  LocalIdpErrorCode, LocalIdpInvalidAccountLockPolicyError, LocalIdpInvalidPasswordError, LocalIdpRepository,
  LocalIdpSecurityPolicy, LocalIdpVersionConflictError, normalizeUsername, applyPasswordChange, prepareNewAccount,
  validateAccountLockPolicy, versionConflictError
} from './local-idp.entities'
import { LocalIdpError, MageLocalIdentityProviderService } from './local-idp.services.api'

/*
TODO: Maybe it's fine to bake all the Mongoose repository code into this module as local-idp is a
pretty small unit.
 */
/**
 * The number of times to read and update an account that keeps changing concurrently before giving up
 */
const maxUpdateAttempts = 5

export function createLocalIdentityProviderService(repo: LocalIdpRepository): MageLocalIdentityProviderService {

  /**
   * Return the default policy without saving it if no policy exists.
   */
  async function readSecurityPolicy(): Promise<LocalIdpSecurityPolicy> {
    return await repo.readSecurityPolicy() || defaultLocalIdpSecurityPolicy
  }

  async function createAccount(credentials: LocalIdpCredentials): Promise<LocalIdpAccount | LocalIdpError> {
    const securityPolicy = await readSecurityPolicy()
    const { username, password } = credentials
    const candidateAccount = await prepareNewAccount(username, password, securityPolicy.passwordRequirements)
    if (candidateAccount instanceof Error) {
      return candidateAccount
    }
    const createdAccount = await repo.createLocalAccount(candidateAccount)
    if (createdAccount instanceof Error) {
      if (createdAccount.code === LocalIdpErrorCode.DuplicateUserName) {
        console.error(`attempted to create local account with duplicate username ${username}`, createdAccount)
      }
    }
    return createdAccount
  }

  function deleteAccount(username: string): Promise<LocalIdpAccount | null> {
    return repo.deleteLocalAccount(normalizeUsername(username))
  }

  /**
   * Read the account with the given username, pass it to the given function, and save the account the function returns
   * as `save`.  If the account changed between the read and the update, read the account again and repeat, so the saved
   * account always derives from the latest stored account.  Return the saved account, or `null` if the function returned
   * `save: null`, along with the `value` the function returned for the account it saved.  Return `null` if the account
   * does not exist.  Return a version conflict error if the account changed between the read and the update on every
   * attempt.
   */
  async function updateAccountFromLatest<T>(
    username: string,
    apply: (account: LocalIdpAccount) => Promise<{ save: LocalIdpAccount | null, value: T }>
  ): Promise<{ saved: LocalIdpAccount | null, value: T } | LocalIdpVersionConflictError | null> {
    for (let attemptCount = 1; ; attemptCount++) {
      const account = await repo.readLocalAccount(username)
      if (!account) {
        return null
      }
      const { save, value } = await apply(account)
      if (!save) {
        return { saved: null, value }
      }
      const saved = await repo.updateLocalAccount(save)
      if (saved) {
        return { saved, value }
      }
      if (attemptCount >= maxUpdateAttempts) {
        const conflict = versionConflictError(username, attemptCount)
        console.error(conflict.message)
        return conflict
      }
      console.info(`local account ${username} changed concurrently; retrying update`)
    }
  }

  async function authenticate(credentials: LocalIdpCredentials): Promise<LocalIdpAuthenticationResult | null> {
    const { username, password } = credentials
    const securityPolicy = await readSecurityPolicy()
    const updated = await updateAccountFromLatest<LocalIdpAuthenticationResult>(normalizeUsername(username), async account => {
      const attempt = await attemptAuthentication(account, password, securityPolicy.accountLock)
      if (attempt.failed) {
        // persist the security status that resulted from applying the account lock policy
        const save = attempt.failed.code === LocalIdpErrorCode.PasswordMismatch ? attempt.failed.account : null
        return { save, value: attempt }
      }
      return { save: attempt.authenticated, value: attempt }
    })
    if (!updated) {
      console.info('local account does not exist:', username)
      return null
    }
    if (updated instanceof Error) {
      return { authenticated: false, failed: updated }
    }
    const { saved, value: attempt } = updated
    if (attempt.failed) {
      console.info('local authentication failed', attempt.failed.message)
      return attempt
    }
    return { ...attempt, authenticated: saved || attempt.authenticated }
  }

  async function changePassword(credentials: LocalIdpCredentials): Promise<LocalIdpAccount | LocalIdpInvalidPasswordError | LocalIdpVersionConflictError | null> {
    const { username, password } = credentials
    const securityPolicy = await readSecurityPolicy()
    const updated = await updateAccountFromLatest<LocalIdpAccount | LocalIdpInvalidPasswordError>(normalizeUsername(username), async account => {
      const changed = await applyPasswordChange(account, password, securityPolicy.passwordRequirements)
      return { save: changed instanceof Error ? null : changed, value: changed }
    })
    if (!updated || updated instanceof Error) {
      return updated
    }
    return updated.saved || updated.value
  }

  async function saveSecurityPolicy(policy: LocalIdpSecurityPolicy): Promise<LocalIdpSecurityPolicy | LocalIdpInvalidAccountLockPolicyError> {
    const accountLock = validateAccountLockPolicy(policy.accountLock)
    if (accountLock instanceof Error) {
      return accountLock
    }
    return await repo.saveSecurityPolicy({ ...policy, accountLock })
  }

  return Object.freeze<MageLocalIdentityProviderService>({
    readSecurityPolicy,
    saveSecurityPolicy,
    createAccount,
    deleteAccount,
    authenticate,
    changePassword,
  })
}
