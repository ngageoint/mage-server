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
import { EnrollmentService } from './ingress.services.api'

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
    const enrollmentResult = await enrollmentService('local', accountSpec, { assignRole: reqAccount.roleId })
    if (enrollmentResult.error) {
      return AppResponse.error(entityNotUnique('User', 'A user with that username already exists'))
    }
    const { enrolled } = enrollmentResult
    // TODO: user.authenticationId remains null here. will the web app care?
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
