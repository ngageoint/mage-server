import mongoose from 'mongoose'
import AuthenticationInitializer from '../../lib/authentication'
import { createLocalIdentityProviderService } from '../../lib/local-idp/local-idp.services.impl'
import { MageLocalIdentityProviderService } from '../../lib/local-idp/local-idp.services.api'
import {
  duplicateUsernameError,
  LocalIdpAccount,
  LocalIdpAccountSeed,
  LocalIdpDuplicateUsernameError,
  LocalIdpRepository,
  LocalIdpSecurityPolicy,
  validateAccountLockPolicy,
  ValidLocalIdpSecurityPolicy,
} from '../../lib/local-idp/local-idp.entities'

export const laxSecurityPolicy: LocalIdpSecurityPolicy = Object.freeze({
  passwordRequirements: Object.freeze({}),
  accountLock: Object.freeze({
    enabled: false,
    lockAfterInvalidLoginCount: 5,
    lockDurationSeconds: 120,
    disableAfterLockCount: 3,
  }),
})

function copyAccount(account: LocalIdpAccount): LocalIdpAccount {
  return {
    ...account,
    previousHashedPasswords: [ ...account.previousHashedPasswords ],
    security: { ...account.security },
  }
}

/**
 * A local identity provider repository that stores accounts in memory
 */
export class InMemoryLocalIdpRepository implements LocalIdpRepository {

  securityPolicy: LocalIdpSecurityPolicy
  readonly accounts = new Map<string, LocalIdpAccount>()

  constructor(securityPolicy: LocalIdpSecurityPolicy = laxSecurityPolicy) {
    this.securityPolicy = securityPolicy
  }

  async readSecurityPolicy(): Promise<LocalIdpSecurityPolicy | null> {
    return this.securityPolicy
  }

  async saveSecurityPolicy(policy: ValidLocalIdpSecurityPolicy): Promise<LocalIdpSecurityPolicy> {
    this.securityPolicy = policy
    return policy
  }

  async createLocalAccount(seed: LocalIdpAccountSeed): Promise<LocalIdpAccount | LocalIdpDuplicateUsernameError> {
    if (this.accounts.has(seed.username)) {
      return duplicateUsernameError(seed.username)
    }
    const account = copyAccount({ ...seed, id: new mongoose.Types.ObjectId().toHexString(), version: 0 })
    this.accounts.set(account.username, account)
    return copyAccount(account)
  }

  async readLocalAccount(username: string): Promise<LocalIdpAccount | null> {
    const account = this.accounts.get(username)
    return account ? copyAccount(account) : null
  }

  async updateLocalAccount(account: LocalIdpAccount): Promise<LocalIdpAccount | null> {
    const existing = Array.from(this.accounts.values()).find(x => x.id === account.id)
    if (!existing || existing.version !== account.version) {
      return null
    }
    this.accounts.delete(existing.username)
    const updated = copyAccount({ ...account, lastUpdated: new Date(), version: account.version + 1 })
    this.accounts.set(updated.username, updated)
    return copyAccount(updated)
  }

  async deleteLocalAccount(username: string): Promise<LocalIdpAccount | null> {
    const account = this.accounts.get(username)
    this.accounts.delete(username)
    return account ? copyAccount(account) : null
  }
}

/**
 * Inject a local identity provider service into the legacy web layer that stores accounts in memory.  The service uses
 * the given security policy, or a policy that imposes no password requirements and disables account locks.
 */
export function installLocalIdpService(securityPolicy: LocalIdpSecurityPolicy = laxSecurityPolicy): { service: MageLocalIdentityProviderService, repo: InMemoryLocalIdpRepository } {
  const accountLock = validateAccountLockPolicy(securityPolicy.accountLock)
  if (accountLock instanceof Error) {
    throw accountLock
  }
  const repo = new InMemoryLocalIdpRepository({ ...securityPolicy, accountLock })
  const service = createLocalIdentityProviderService(repo)
  AuthenticationInitializer.localIdpService = service
  return { service, repo }
}
