import moment from 'moment'
import assert from 'node:assert'
import { defaultHashUtil, serializeHashedPassword } from './password-hashing'
import { PasswordRequirements, validatePasswordRequirements } from './password-requirements'

export type LocalIdpAccount = {
  /**
   * TODO: users-next: remove and use username for primary key?
   */
  id: string
  username: string
  /**
   * TODO: move away from mutable dates
   */
  createdAt: Date
  lastUpdated: Date
  hashedPassword: string
  previousHashedPasswords: string[]
  security: LocalIdpAccountSecurityStatus
  /**
   * The number of times the account changed since creation, which the repository uses to detect concurrent changes.
   * This is a concurrency token: only the repository sets it.  Never change it, and never copy it from another read of
   * the account, because an update with the version of the currently stored account overwrites any change that
   * occurred since the account was read.  Pass along the version as read, e.g., when spreading the account into a
   * changed copy.
   */
  readonly version: number
}

export type LocalIdpAccountSecurityStatus = {
  locked: boolean
  /**
   * When `lockedUntil` is `null`, the account is locked indefinitely.
   */
  lockedUntil: Date | null
  invalidLoginAttempts: number
  numberOfTimesLocked: number
}

export interface LocalIdpCredentials {
  username: string
  password: string
}

export interface AccountLockPolicy {
  enabled: boolean
  /**
   * The number of failed login attempts allowed before locking the account
   */
  lockAfterInvalidLoginCount: number
  /**
   * The duration in seconds to lock an account after reaching the failed login threshold
   */
  lockDurationSeconds: number
  /**
   * The number of account locks allowed before disabling the account
   */
  disableAfterLockCount: number
}

export type LocalIdpSecurityPolicy = {
  passwordRequirements: PasswordRequirements
  accountLock: AccountLockPolicy
}

/**
 * A security policy whose account lock policy passed {@link validateAccountLockPolicy() validation}
 */
export type ValidLocalIdpSecurityPolicy = LocalIdpSecurityPolicy & {
  accountLock: ValidAccountLockPolicy
}

const ValidAccountLockPolicyConstructorToken = Symbol()

/**
 * An immutable account lock policy that is always valid.  Only {@link validateAccountLockPolicy()} can create
 * instances.
 */
export class ValidAccountLockPolicy implements Readonly<AccountLockPolicy> {

  readonly enabled: boolean
  readonly lockAfterInvalidLoginCount: number
  readonly lockDurationSeconds: number
  readonly disableAfterLockCount: number

  constructor(token: unknown, policy: AccountLockPolicy) {
    assert(token === ValidAccountLockPolicyConstructorToken, 'illegal private constructor call')
    this.enabled = policy.enabled
    this.lockAfterInvalidLoginCount = policy.lockAfterInvalidLoginCount
    this.lockDurationSeconds = policy.lockDurationSeconds
    this.disableAfterLockCount = policy.disableAfterLockCount
    Object.freeze(this)
  }
}

/**
 * Return a {@link ValidAccountLockPolicy} with the given policy's values if all its numeric values are positive integers
 * and `enabled` is a boolean, or an error that lists the invalid keys.  Validate regardless of `enabled`, so enabling a
 * saved policy cannot activate invalid values.  Return the given policy if it is already a `ValidAccountLockPolicy`.
 */
export function validateAccountLockPolicy(policy: AccountLockPolicy): ValidAccountLockPolicy | LocalIdpInvalidAccountLockPolicyError {
  if (policy instanceof ValidAccountLockPolicy) {
    return policy
  }
  const invalidKeys: (keyof AccountLockPolicy)[] = []
  if (typeof policy.enabled !== 'boolean') {
    invalidKeys.push('enabled')
  }
  const positiveIntegerKeys = [ 'lockAfterInvalidLoginCount', 'lockDurationSeconds', 'disableAfterLockCount' ] as const
  for (const key of positiveIntegerKeys) {
    const value = policy[key]
    if (!Number.isSafeInteger(value) || value < 1) {
      invalidKeys.push(key)
    }
  }
  return invalidKeys.length ?
    invalidAccountLockPolicyError(invalidKeys) :
    new ValidAccountLockPolicy(ValidAccountLockPolicyConstructorToken, policy)
}

function validDefaultAccountLockPolicy(): ValidAccountLockPolicy {
  const policy = validateAccountLockPolicy({
    enabled: false,
    lockAfterInvalidLoginCount: 5,
    lockDurationSeconds: 120,
    disableAfterLockCount: 3,
  })
  if (policy instanceof Error) {
    throw policy
  }
  return policy
}

export const defaultLocalIdpSecurityPolicy = Object.freeze({
  accountLock: validDefaultAccountLockPolicy(),
  passwordRequirements: Object.freeze({
    minChars: 14,
    minCharsEnabled: true,
  })
} satisfies ValidLocalIdpSecurityPolicy)

export interface LocalIdpRepository {
  /**
   * Return `null` if no policy exists.
   */
  readSecurityPolicy(): Promise<LocalIdpSecurityPolicy | null>
  saveSecurityPolicy(policy: ValidLocalIdpSecurityPolicy): Promise<LocalIdpSecurityPolicy>
  createLocalAccount(account: LocalIdpAccountSeed): Promise<LocalIdpAccount | LocalIdpDuplicateUsernameError>
  readLocalAccount(username: string): Promise<LocalIdpAccount | null>
  /**
   * Replace the stored account with the given account, only if the stored account's `version` equals the given
   * account's, i.e., the stored account has not changed since reading the given account, and increment the version.
   * Return the updated account, or `null` if the account does not exist or changed since the read.  The condition
   * prevents writing a stale account over a concurrent change, such as a failed authentication attempt writing the old
   * password and lock status over an admin's password reset.
   */
  updateLocalAccount(account: LocalIdpAccount): Promise<LocalIdpAccount | null>
  deleteLocalAccount(username: string): Promise<LocalIdpAccount | null>
}

export type LocalIdpAccountSeedSpec = Omit<LocalIdpAccount, 'id' | 'createdAt' | 'lastUpdated' | 'version'>

const LocalIdpAccountSeedConstructorToken = Symbol()

export class LocalIdpAccountSeed implements Readonly<LocalIdpAccountSeedSpec> {

  readonly username: string
  readonly hashedPassword: string
  readonly previousHashedPasswords: string[]
  readonly createdAt: Date
  readonly lastUpdated: Date
  readonly security: LocalIdpAccountSecurityStatus

  constructor(token: unknown, spec: LocalIdpAccountSeedSpec) {
    assert(token === LocalIdpAccountSeedConstructorToken, 'illegal private constructor call')
    this.username = normalizeUsername(spec.username)
    this.hashedPassword = spec.hashedPassword
    this.previousHashedPasswords = spec.previousHashedPasswords
    this.lastUpdated = this.createdAt = new Date()
    this.security = { ...spec.security }
  }
}

/**
 * Usernames must all be lower case.
 */
export function normalizeUsername(username: string): string {
  return username.toLowerCase()
}

/**
 * Hash the given password and return a new account seed object suitable to persist.
 */
export async function prepareNewAccount(username: string, password: string, passwordRequirements: PasswordRequirements = defaultLocalIdpSecurityPolicy.passwordRequirements): Promise<LocalIdpAccountSeed | LocalIdpInvalidPasswordError> {
  const passwordValidation = await validatePasswordRequirements(password, passwordRequirements, [])
  if (!passwordValidation.valid) {
    return invalidPasswordError(username, passwordRequirements, passwordValidation.errorMessage || 'Password does not meet requirements.')
  }
  const hashedPassword = await defaultHashUtil.hashPassword(password)
  return new LocalIdpAccountSeed(LocalIdpAccountSeedConstructorToken, {
    username,
    hashedPassword: serializeHashedPassword(hashedPassword),
    previousHashedPasswords: [],
    security: {
      invalidLoginAttempts: 0,
      locked: false,
      lockedUntil: null,
      numberOfTimesLocked: 0
    }
  })
}

/**
 * Validate the given new password against the given password requirements, including the password history of the
 * account, then hash the password and return a copy of the account with the new password.  The account's
 * {@link LocalIdpAccount.previousHashedPasswords previous passwords} exclude the current password, so the password
 * history comprises the current password followed by the previous passwords, and the account retains at most
 * `passwordHistoryCount - 1` previous passwords, plus the new current password.  Also
 * {@link unlockAndResetSecurityStatusOfAccount() unlock and reset the security status} of the account, so an admin can
 * restore access to an account that the account lock policy locked by setting the account's password.  Changing one's
 * own password requires authenticating first, which already resets the security status.
 */
export async function applyPasswordChange(account: LocalIdpAccount, password: string, passwordRequirements: PasswordRequirements): Promise<LocalIdpAccount | LocalIdpInvalidPasswordError> {
  const passwordHistory = [ account.hashedPassword, ...account.previousHashedPasswords ]
  const passwordValidation = await validatePasswordRequirements(password, passwordRequirements, passwordHistory)
  if (!passwordValidation.valid) {
    return invalidPasswordError(account.username, passwordRequirements, passwordValidation.errorMessage || 'Password does not meet requirements.')
  }
  const hashedPassword = serializeHashedPassword(await defaultHashUtil.hashPassword(password))
  const historyCount = passwordRequirements.passwordHistoryCount
  const retainCount = Number.isSafeInteger(historyCount) && historyCount! > 1 ? historyCount! - 1 : 0
  return unlockAndResetSecurityStatusOfAccount({
    ...account,
    hashedPassword,
    previousHashedPasswords: passwordHistory.slice(0, retainCount),
  })
}

export function verifyPasswordForAccount(account: LocalIdpAccount, password: string): Promise<boolean> {
  return defaultHashUtil.validPassword(password, account.hashedPassword)
}

export function applyPolicyForFailedAuthenticationAttempt(account: LocalIdpAccount, policy: AccountLockPolicy): LocalIdpAccount {
  if (!policy.enabled) {
    return account
  }
  const accountStatus = { ...account.security }
  accountStatus.invalidLoginAttempts += 1
  if (accountStatus.invalidLoginAttempts >= policy.lockAfterInvalidLoginCount) {
    accountStatus.locked = true
    accountStatus.numberOfTimesLocked += 1
    if (accountStatus.numberOfTimesLocked >= policy.disableAfterLockCount) {
      accountStatus.lockedUntil = null
    }
    else {
      accountStatus.lockedUntil = moment().add(policy.lockDurationSeconds, 'seconds').toDate()
    }
  }
  else {
    accountStatus.locked = false
    accountStatus.lockedUntil = null
  }
  return {
    ...account,
    security: accountStatus
  }
}

export type LocalIdpAuthenticationResult = { authenticated: LocalIdpAccount, failed: false } | { authenticated: false, failed: LocalIdpAccountLockedError | LocalIdpAccountNotFoundError | LocalIdpPasswordMismatchError | LocalIdpVersionConflictError }

/**
 * Check whether the given password matches the given account's password.  If the password does not match, or the
 * account is locked, return an error whose account object reflects the given account lock policy.  If the password
 * matches, return the given account with {@link unlockAndResetSecurityStatus() good security status}.  When the policy
 * is disabled, reset the account's security status on any authentication attempt, successful or not, to clear any
 * lock that the policy applied while enabled.
 */
export async function attemptAuthentication(account: LocalIdpAccount, password: string, policy: AccountLockPolicy): Promise<LocalIdpAuthenticationResult> {
  if (!policy.enabled) {
    account = unlockAndResetSecurityStatusOfAccount(account)
  }
  else if (account.security.locked) {
    if (account.security.lockedUntil === null || account.security.lockedUntil.getTime() > Date.now()) {
      return { authenticated: false, failed: accountLockedError(account) }
    }
    // the lock expired, so restart counting invalid login attempts, but retain the lock count to apply the
    // disable-after-lock-count policy
    account = {
      ...account,
      security: { ...account.security, locked: false, lockedUntil: null, invalidLoginAttempts: 0 }
    }
  }
  const passwordMatches = await verifyPasswordForAccount(account, password)
  if (passwordMatches) {
    account = await rehashPasswordIfNeeded(account, password)
    return { authenticated: unlockAndResetSecurityStatusOfAccount(account), failed: false }
  }
  return { authenticated: false, failed: passwordMismatchError(applyPolicyForFailedAuthenticationAttempt(account, policy)) }
}

/**
 * Hash the given verified password again if the account's password hash does not use the current hash algorithm and
 * parameters, such as a hash that legacy local authentication produced.  Leave the previous passwords as they are,
 * because they remain verifiable for the password history.
 */
async function rehashPasswordIfNeeded(account: LocalIdpAccount, password: string): Promise<LocalIdpAccount> {
  if (!defaultHashUtil.needsRehash(account.hashedPassword)) {
    return account
  }
  const hashedPassword = serializeHashedPassword(await defaultHashUtil.hashPassword(password))
  return { ...account, hashedPassword }
}

export function unlockAndResetSecurityStatusOfAccount(account: LocalIdpAccount): LocalIdpAccount {
  const accountStatus = { ...account.security }
  accountStatus.locked = false
  accountStatus.lockedUntil = null
  accountStatus.invalidLoginAttempts = 0
  accountStatus.numberOfTimesLocked = 0
  return {
    ...account,
    security: accountStatus
  }
}

export const LocalIdpErrorCode = Object.freeze({
  AccountLocked: 'LocalIdpError.AccountLocked',
  /**
   * The given username does not exist.
   */
  AccountNotFound: 'LocalIdpError.AccountNotFound',
  DuplicateUserName: 'LocalIdpError.DuplicateUserName',
  /**
   * The password did not satisfy the password policy requirements.
   */
  InvalidPassword: 'LocalIdpError.InvalidPassword',
  /**
   * The account lock policy contained invalid values.
   */
  InvalidAccountLockPolicy: 'LocalIdpError.InvalidAccountLockPolicy',
  /**
   * The incoming username/password pair did not match the stored pair.
   */
  PasswordMismatch: 'LocalIdpError.PasswordMismatch',
  /**
   * The account kept changing concurrently, so the update could not complete without overwriting the other changes.
   */
  VersionConflict: 'LocalIdpError.VersionConflict',
} as const)

export type LocalIdpErrorCode = typeof LocalIdpErrorCode[keyof typeof LocalIdpErrorCode]

export type LocalIdpAccountLockedError = Error & {
  code: typeof LocalIdpErrorCode.AccountLocked
  account: LocalIdpAccount
}
export type LocalIdpAccountNotFoundError = Error & {
  code: typeof LocalIdpErrorCode.AccountNotFound
  username: string
}
export type LocalIdpDuplicateUsernameError = Error & {
  code: typeof LocalIdpErrorCode.DuplicateUserName
  username: string
}
export type LocalIdpInvalidPasswordError = Error & {
  code: typeof LocalIdpErrorCode.InvalidPassword
  username: string
  passwordRequirements: PasswordRequirements
}
export type LocalIdpInvalidAccountLockPolicyError = Error & {
  code: typeof LocalIdpErrorCode.InvalidAccountLockPolicy
  /**
   * The keys of the policy whose values are invalid, in the order of {@link AccountLockPolicy}'s keys
   */
  invalidKeys: (keyof AccountLockPolicy)[]
}
export type LocalIdpPasswordMismatchError = Error & {
  code: typeof LocalIdpErrorCode.PasswordMismatch
  /**
   * The account after applying the failed login policy
   */
  account: LocalIdpAccount
}

export type LocalIdpVersionConflictError = Error & {
  code: typeof LocalIdpErrorCode.VersionConflict
  username: string
  /**
   * The number of times the update read the account and failed to save it because the account changed between reads and writes
   */
  attemptCount: number
}

/**
 * Create an object that extends an `Error` instance with the given data entries.
 */
function errorWithData<T extends Record<string, any>>(data: T, message?: string): Error & Readonly<T> {
  const propertyDefinitions = Object.entries(data).reduce<PropertyDescriptorMap>((propDefs, [key, value]) => {
    return { ...propDefs, [key]: { value, writable: false, configurable: false, enumerable: true }}
  }, {})
  return Object.create(new Error(message), propertyDefinitions)
}

function invalidPasswordError(username: string, passwordRequirements: PasswordRequirements, validationMessage?: string): LocalIdpInvalidPasswordError {
  return errorWithData({ code: LocalIdpErrorCode.InvalidPassword, username, passwordRequirements }, validationMessage)
}

function passwordMismatchError(account: LocalIdpAccount): LocalIdpPasswordMismatchError {
  return errorWithData({ code: LocalIdpErrorCode.PasswordMismatch, account }, `incorrect password for user ${account.username}`)
}

function accountLockedError(account: LocalIdpAccount): LocalIdpAccountLockedError {
  const message = `account for user ${account.username} is locked${account.security.lockedUntil ? ' until ' + account.security.lockedUntil.toUTCString() : ''}`
  return errorWithData({ code: LocalIdpErrorCode.AccountLocked, account }, message)
}

function invalidAccountLockPolicyError(invalidKeys: (keyof AccountLockPolicy)[]): LocalIdpInvalidAccountLockPolicyError {
  const message = `invalid account lock policy: ${invalidKeys.map(key => `${key} must be ${key === 'enabled' ? 'a boolean' : 'a positive integer'}`).join(', ')}`
  return errorWithData({ code: LocalIdpErrorCode.InvalidAccountLockPolicy, invalidKeys }, message)
}

export function versionConflictError(username: string, attemptCount: number): LocalIdpVersionConflictError {
  const message = `failed to update local account ${username} after ${attemptCount} attempts due to concurrent changes`
  return errorWithData({ code: LocalIdpErrorCode.VersionConflict, username, attemptCount }, message)
}

export function duplicateUsernameError(username: string): LocalIdpDuplicateUsernameError {
  return errorWithData({ code: LocalIdpErrorCode.DuplicateUserName, username })
}
