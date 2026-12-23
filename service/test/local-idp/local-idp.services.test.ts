import { expect } from 'chai'
import assert from 'node:assert'
import sinon from 'sinon'
import { defaultLocalIdpSecurityPolicy, LocalIdpErrorCode, LocalIdpRepository, LocalIdpSecurityPolicy, ValidAccountLockPolicy, validateAccountLockPolicy } from '../../lib/local-idp/local-idp.entities'
import { createLocalIdentityProviderService } from '../../lib/local-idp/local-idp.services.impl'
import { MageLocalIdentityProviderService } from '../../lib/local-idp/local-idp.services.api'
import { InMemoryLocalIdpRepository } from './local-idp.mock.test'

describe('local idp service', function() {

  describe('saving the security policy', function() {

    const validPolicy: LocalIdpSecurityPolicy = Object.freeze({
      passwordRequirements: Object.freeze({}),
      accountLock: Object.freeze({
        enabled: true,
        lockAfterInvalidLoginCount: 3,
        lockDurationSeconds: 60,
        disableAfterLockCount: 3,
      })
    })

    let repo: sinon.SinonStubbedInstance<LocalIdpRepository>

    beforeEach(function() {
      repo = {
        readSecurityPolicy: sinon.stub(),
        saveSecurityPolicy: sinon.stub(),
        createLocalAccount: sinon.stub(),
        readLocalAccount: sinon.stub(),
        updateLocalAccount: sinon.stub(),
        deleteLocalAccount: sinon.stub(),
      }
    })

    it('reads the default policy without saving it when no policy exists', async function() {

      repo.readSecurityPolicy.resolves(null)
      const service = createLocalIdentityProviderService(repo)
      const read = await service.readSecurityPolicy()
      expect(read).to.equal(defaultLocalIdpSecurityPolicy)
      expect(repo.saveSecurityPolicy.called).to.be.false
    })

    it('saves a valid policy', async function() {

      repo.saveSecurityPolicy.resolves(validPolicy)
      const service = createLocalIdentityProviderService(repo)
      const saved = await service.saveSecurityPolicy(validPolicy)
      expect(saved).to.equal(validPolicy)
      expect(repo.saveSecurityPolicy.calledOnce).to.be.true
      const savedArg = repo.saveSecurityPolicy.firstCall.args[0]
      expect(savedArg.passwordRequirements).to.equal(validPolicy.passwordRequirements)
      expect(savedArg.accountLock).to.be.instanceOf(ValidAccountLockPolicy)
      expect({ ...savedArg.accountLock }).to.deep.equal(validPolicy.accountLock)
    })

    it('returns an error without saving an invalid account lock policy', async function() {

      const invalidPolicy: LocalIdpSecurityPolicy = {
        ...validPolicy,
        accountLock: { ...validPolicy.accountLock, lockDurationSeconds: 0 }
      }
      const service = createLocalIdentityProviderService(repo)
      const result = await service.saveSecurityPolicy(invalidPolicy)
      assert(result instanceof Error, 'expected an error')
      assert(result.code === LocalIdpErrorCode.InvalidAccountLockPolicy)
      expect(result.invalidKeys).to.deep.equal([ 'lockDurationSeconds' ])
      expect(repo.saveSecurityPolicy.called).to.be.false
    })
  })
})

describe('accounts', function() {

  const lockPolicy = Object.freeze({
    enabled: true,
    lockAfterInvalidLoginCount: 2,
    lockDurationSeconds: 60,
    disableAfterLockCount: 3,
  })

  let repo: InMemoryLocalIdpRepository
  let service: MageLocalIdentityProviderService

  beforeEach(function() {
    const accountLock = validateAccountLockPolicy(lockPolicy)
    assert(accountLock instanceof ValidAccountLockPolicy)
    repo = new InMemoryLocalIdpRepository({ passwordRequirements: {}, accountLock })
    service = createLocalIdentityProviderService(repo as LocalIdpRepository)
  })

  describe('authenticating', function() {

    it('saves the account lock status after a failed attempt', async function() {

      await service.createAccount({ username: 'test', password: 'right' })
      const first = await service.authenticate({ username: 'test', password: 'wrong' })
      assert(first?.failed && first.failed.code === LocalIdpErrorCode.PasswordMismatch)
      expect((await repo.readLocalAccount('test'))?.security).to.include({ locked: false, invalidLoginAttempts: 1 })

      const second = await service.authenticate({ username: 'test', password: 'wrong' })
      assert(second?.failed && second.failed.code === LocalIdpErrorCode.PasswordMismatch)
      const locked = await repo.readLocalAccount('test')
      expect(locked?.security).to.include({ locked: true, invalidLoginAttempts: 2, numberOfTimesLocked: 1 })

      const third = await service.authenticate({ username: 'test', password: 'right' })
      assert(third?.failed)
      expect(third.failed.code).to.equal(LocalIdpErrorCode.AccountLocked)
    })

    it('looks up accounts case-insensitively', async function() {

      await service.createAccount({ username: 'Test', password: 'right' })
      const result = await service.authenticate({ username: 'TEST', password: 'right' })
      expect(result?.authenticated).to.include({ username: 'test' })
    })

    it('saves the rehashed password after authenticating an account with a legacy password hash', async function() {

      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const legacyHasher = require('../../lib/utilities/pbkdf2')()
      const legacyHash = await new Promise<string>((resolve, reject) => {
        legacyHasher.hashPassword('legacy', (err: any, hash: string) => err ? reject(err) : resolve(hash))
      })
      const created = await service.createAccount({ username: 'test', password: 'unused' })
      assert(created && !(created instanceof Error))
      repo.accounts.set('test', { ...created, hashedPassword: legacyHash })

      const result = await service.authenticate({ username: 'test', password: 'legacy' })
      assert(result?.authenticated, 'expected authentication to succeed')
      const saved = await repo.readLocalAccount('test')
      expect(saved?.hashedPassword).to.match(/::sha512$/)
      expect(saved?.hashedPassword).to.equal(result.authenticated.hashedPassword)
      const again = await service.authenticate({ username: 'test', password: 'legacy' })
      expect(again?.authenticated).to.be.an('object')
    })

    it('returns null when the account does not exist', async function() {

      expect(await service.authenticate({ username: 'nobody', password: 'right' })).to.be.null
    })
  })

  describe('changing passwords', function() {

    it('replaces the password', async function() {

      await service.createAccount({ username: 'test', password: 'old' })
      const changed = await service.changePassword({ username: 'test', password: 'new' })
      assert(changed && !(changed instanceof Error))
      const withNew = await service.authenticate({ username: 'test', password: 'new' })
      expect(withNew?.authenticated).to.be.an('object')
      const withOld = await service.authenticate({ username: 'test', password: 'old' })
      expect(withOld?.authenticated).to.be.false
    })

    it('returns an error without saving when the password does not meet the requirements', async function() {

      await service.createAccount({ username: 'test', password: 'old' })
      const before = await repo.readLocalAccount('test')
      repo.securityPolicy = { ...repo.securityPolicy, passwordRequirements: { passwordMinLengthEnabled: true, passwordMinLength: 10, customizeHelpText: true, helpText: 'too short' } }
      const result = await service.changePassword({ username: 'test', password: 'short' })
      assert(result instanceof Error)
      expect(result.code).to.equal(LocalIdpErrorCode.InvalidPassword)
      expect(result.message).to.equal('too short')
      expect(await repo.readLocalAccount('test')).to.deep.equal(before)
    })

    it('does not return the help text as the invalid password message when custom help text is disabled', async function() {

      await service.createAccount({ username: 'test', password: 'old' })
      repo.securityPolicy = { ...repo.securityPolicy, passwordRequirements: { passwordMinLengthEnabled: true, passwordMinLength: 10, customizeHelpText: false, helpText: 'too short' } }
      const result = await service.changePassword({ username: 'test', password: 'short' })
      assert(result instanceof Error)
      expect(result.code).to.equal(LocalIdpErrorCode.InvalidPassword)
      expect(result.message).to.equal('The password does not meet complexity requirements.')
    })

    it('rejects passwords in the password history and retains the history count', async function() {

      repo.securityPolicy = { ...repo.securityPolicy, passwordRequirements: { passwordHistoryCountEnabled: true, passwordHistoryCount: 3 } }
      await service.createAccount({ username: 'test', password: 'first' })
      for (const password of [ 'second', 'third', 'fourth' ]) {
        const changed = await service.changePassword({ username: 'test', password })
        assert(changed && !(changed instanceof Error), `expected to change password to ${password}`)
      }
      const account = await repo.readLocalAccount('test')
      expect(account?.previousHashedPasswords).to.have.length(2)
      for (const used of [ 'fourth', 'third', 'second' ]) {
        const result = await service.changePassword({ username: 'test', password: used })
        assert(result instanceof Error, `expected ${used} to fail password history`)
      }
      const reused = await service.changePassword({ username: 'test', password: 'first' })
      assert(reused && !(reused instanceof Error), 'expected password beyond history to pass')
    })

    it('unlocks and resets the security status of a locked account', async function() {

      await service.createAccount({ username: 'test', password: 'old' })
      for (let i = 0; i < lockPolicy.lockAfterInvalidLoginCount; i++) {
        await service.authenticate({ username: 'test', password: 'wrong' })
      }
      expect((await repo.readLocalAccount('test'))?.security).to.include({ locked: true, numberOfTimesLocked: 1 })

      const changed = await service.changePassword({ username: 'test', password: 'new' })
      assert(changed && !(changed instanceof Error))
      const resetStatus = { locked: false, lockedUntil: null, invalidLoginAttempts: 0, numberOfTimesLocked: 0 }
      expect(changed.security).to.deep.equal(resetStatus)
      expect((await repo.readLocalAccount('test'))?.security).to.deep.equal(resetStatus)
      const result = await service.authenticate({ username: 'test', password: 'new' })
      expect(result?.authenticated).to.be.an('object')
    })

    it('unlocks an account locked indefinitely after exceeding the lock count', async function() {

      await service.createAccount({ username: 'test', password: 'old' })
      const account = await repo.readLocalAccount('test')
      assert(account)
      repo.accounts.set('test', {
        ...account,
        security: { locked: true, lockedUntil: null, invalidLoginAttempts: 2, numberOfTimesLocked: lockPolicy.disableAfterLockCount }
      })
      const locked = await service.authenticate({ username: 'test', password: 'old' })
      expect(locked?.failed).to.include({ code: LocalIdpErrorCode.AccountLocked })

      const changed = await service.changePassword({ username: 'test', password: 'new' })
      assert(changed && !(changed instanceof Error))
      const result = await service.authenticate({ username: 'test', password: 'new' })
      expect(result?.authenticated).to.be.an('object')
    })

    it('does not unlock the account when the password does not meet the requirements', async function() {

      await service.createAccount({ username: 'test', password: 'old' })
      for (let i = 0; i < lockPolicy.lockAfterInvalidLoginCount; i++) {
        await service.authenticate({ username: 'test', password: 'wrong' })
      }
      repo.securityPolicy = { ...repo.securityPolicy, passwordRequirements: { passwordMinLengthEnabled: true, passwordMinLength: 10 } }
      const result = await service.changePassword({ username: 'test', password: 'short' })
      assert(result instanceof Error)
      expect((await repo.readLocalAccount('test'))?.security).to.include({ locked: true })
    })

    it('returns null when the account does not exist', async function() {

      expect(await service.changePassword({ username: 'nobody', password: 'new' })).to.be.null
    })
  })

  describe('concurrent updates', function() {

    /**
     * Run the given change after the next operation reads an account and before that operation updates the account,
     * as when a concurrent request changes the account while the operation hashes a password.
     */
    function interleaveBeforeNextUpdate(change: () => Promise<unknown>): void {
      const update = repo.updateLocalAccount.bind(repo)
      let changed = false
      repo.updateLocalAccount = async account => {
        if (!changed) {
          changed = true
          await change()
        }
        return await update(account)
      }
    }

    it('does not restore the old password and lock status after a password reset during a failed attempt', async function() {

      await service.createAccount({ username: 'test', password: 'old' })
      await service.authenticate({ username: 'test', password: 'wrong' })
      expect((await repo.readLocalAccount('test'))?.security).to.include({ invalidLoginAttempts: 1, locked: false })
      // the stale attempt would lock the account with this second invalid attempt
      interleaveBeforeNextUpdate(() => service.changePassword({ username: 'test', password: 'new' }))

      const stale = await service.authenticate({ username: 'test', password: 'old' })

      expect(stale?.failed).to.include({ code: LocalIdpErrorCode.PasswordMismatch })
      expect((await repo.readLocalAccount('test'))?.security).to.include({ invalidLoginAttempts: 1, locked: false })
      const withNew = await service.authenticate({ username: 'test', password: 'new' })
      expect(withNew?.authenticated).to.be.an('object')
    })

    it('does not restore the old password after a password change during a successful attempt', async function() {

      await service.createAccount({ username: 'test', password: 'old' })
      interleaveBeforeNextUpdate(() => service.changePassword({ username: 'test', password: 'new' }))

      const stale = await service.authenticate({ username: 'test', password: 'old' })

      expect(stale?.failed).to.include({ code: LocalIdpErrorCode.PasswordMismatch })
      const withNew = await service.authenticate({ username: 'test', password: 'new' })
      expect(withNew?.authenticated).to.be.an('object')
    })

    it('validates a password change against the latest password history', async function() {

      repo.securityPolicy = { ...repo.securityPolicy, passwordRequirements: { passwordHistoryCountEnabled: true, passwordHistoryCount: 3 } }
      await service.createAccount({ username: 'test', password: 'first' })
      interleaveBeforeNextUpdate(() => service.changePassword({ username: 'test', password: 'second' }))

      const result = await service.changePassword({ username: 'test', password: 'second' })

      assert(result instanceof Error, 'expected the password history of the latest account to reject the password')
      expect(result.code).to.equal(LocalIdpErrorCode.InvalidPassword)
      expect((await service.authenticate({ username: 'test', password: 'second' }))?.authenticated).to.be.an('object')
    })

    it('returns a version conflict error when authentication conflicts too many times', async function() {

      await service.createAccount({ username: 'test', password: 'old' })
      repo.updateLocalAccount = async () => null

      const result = await service.authenticate({ username: 'test', password: 'old' })

      assert(result?.failed, 'expected authentication to fail')
      expect(result.failed).to.include({ code: LocalIdpErrorCode.VersionConflict, username: 'test', attemptCount: 5 })
    })

    it('returns a version conflict error when a password change conflicts too many times', async function() {

      await service.createAccount({ username: 'test', password: 'old' })
      const before = await repo.readLocalAccount('test')
      repo.updateLocalAccount = async () => null

      const result = await service.changePassword({ username: 'test', password: 'new' })

      assert(result instanceof Error, 'expected an error')
      expect(result).to.include({ code: LocalIdpErrorCode.VersionConflict, username: 'test', attemptCount: 5 })
      expect(await repo.readLocalAccount('test')).to.deep.equal(before)
    })
  })
})
