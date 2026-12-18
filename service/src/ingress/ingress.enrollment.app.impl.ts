import assert from 'node:assert'
import {
  entityNotUnique,
  EntityNotUniqueError,
  invalidInput,
  InvalidInputError
} from '../app.api/app.api.errors'
import { AppResponse } from '../app.api/app.api.global'
import { UsersPermissionService } from '../app.api/users/app.api.users'
import { LocalIdpErrorCode } from '../local-idp/local-idp.entities'
import { LocalIdpError, MageLocalIdentityProviderService } from '../local-idp/local-idp.services.api'
import { redactLocalIdpAccount } from './ingress.enrollment.app.api'
import { IdentityProviderAccount } from './ingress.entities'
import * as api from './ingress.enrollment.app.api'
import { EnrollmentResult, EnrollmentService } from './ingress.services.api'

function appErrorForLocalIdpError(err: LocalIdpError): EntityNotUniqueError | InvalidInputError {
  if (err.code === LocalIdpErrorCode.DuplicateUserName) {
    return entityNotUnique('User', 'A user with that username already exists')
  }
  if (err.code === LocalIdpErrorCode.InvalidPassword) {
    return invalidInput('Invalid password', [err.message, 'password'])
  }
  console.error('unknown error', err)
  assert.fail('unknown error')
}

export function createEnrollLocalUserByProxyOperation(
  localIdpService: MageLocalIdentityProviderService,
  enrollmentService: EnrollmentService,
  permissions: UsersPermissionService): api.EnrollLocalUserByProxy {

  /**
   * Delete the local account of a failed enrollment so the username remains available.  Log an error instead of
   * throwing if that fails, so the original enrollment failure remains the result.
   */
  async function removeUnusedLocalAccount(username: string): Promise<void> {
    try {
      await localIdpService.deleteAccount(username)
    }
    catch (err) {
      console.error(`error deleting local account ${username} after enrollment failed`, err)
    }
  }

  return async function enrollLocalUserByProxy(req: api.EnrollLocalUserByProxyRequest): ReturnType<api.EnrollLocalUserByProxy> {
    const denied = await permissions.ensureCreateUserPermission(req.context)
    if (denied) {
      return AppResponse.error(denied)
    }
    const { account: reqAccount } = req
    const localIdpAccount = await localIdpService
      .createAccount({ username: reqAccount.username, password: reqAccount.password })
    if (localIdpAccount instanceof Error) {
      return AppResponse.error(appErrorForLocalIdpError(localIdpAccount))
    }
    const accountSpec: IdentityProviderAccount = {
      username: localIdpAccount.username,
      displayName: reqAccount.displayName,
      email: reqAccount.email,
      phones: reqAccount.phone ? [{ type: 'Main', number: reqAccount.phone }] : [],
      idpAccountId: localIdpAccount.id,
    }
    // an admin creating the account implies approval
    const policyOverride = { assignRole: reqAccount.roleId, accountApprovalRequired: false }
    let enrollmentResult: EnrollmentResult
    try {
      enrollmentResult = await enrollmentService('local', accountSpec, policyOverride)
    }
    catch (err) {
      await removeUnusedLocalAccount(localIdpAccount.username)
      throw err
    }
    if (enrollmentResult.error) {
      await removeUnusedLocalAccount(localIdpAccount.username)
      return AppResponse.error(enrollmentResult.error)
    }
    const { enrolled } = enrollmentResult
    return AppResponse.success({
      account: enrolled.mageAccount,
      authentication: {
        identityProvider: enrolled.idp,
        local: redactLocalIdpAccount(localIdpAccount)
      },
      authorization: { role: enrolled.role }
    })
  }
}
