import { Substitute as Sub, SubstituteOf, Arg } from '@fluffy-spoon/substitute'
import { expect } from 'chai'
import { omit } from 'lodash'
import assert from 'node:assert'
import { ErrPermissionDenied } from '../../lib/app.api/app.api.errors'
import { AppRequestContext } from '../../lib/app.api/app.api.global'
import { UsersPermissionService } from '../../lib/app.api/users/app.api.users'
import { permissionDenied } from '../../lib/app.api/app.api.errors'
import { UsersPermission } from '../../lib/entities/authorization/entities.permissions'
import { ErrEntityNotUnique } from '../../lib/app.api/app.api.errors'
import { User } from '../../lib/entities/users/entities.users'
import { MageLocalIdentityProviderService } from '../../lib/local-idp/local-idp.services.api'
import { IdentityProviderId, UserEnrollmentPolicy, UserIdentity } from '../../lib/ingress/ingress.entities'
import { AuthenticationProtocolId } from '../../lib/ingress/ingress.entities'
import { EnrollLocalUserByProxy, ExoUserEnrollmentResult } from '../../lib/ingress/ingress.enrollment.app.api'
import { createEnrollLocalUserByProxyOperation } from '../../lib/ingress/ingress.enrollment.app.impl'
import { Role } from '../../lib/entities/authorization/entities.authorization'
import { IdentityProvider } from '../../lib/ingress/ingress.entities'
import { LocalIdpAccount } from '../../lib/local-idp/local-idp.entities'
import { entityNotUnique } from '../../lib/app.api/app.api.errors'
import { EnrollmentService } from '../../lib/ingress/ingress.services.api'
import { duplicateUsernameError } from '../../lib/local-idp/local-idp.entities'
import { IdentityProviderAccount } from '../../src/ingress/ingress.entities'

type EnrollmentServiceHandle = {
  enroll: EnrollmentService
}

const localIdp: IdentityProvider = Object.freeze({
  id: 'idp:local',
  name: 'local',
  title: 'Mage Username/Password',
  protocol: AuthenticationProtocolId.Local,
  userEnrollmentPolicy: {
    accountApprovalRequired: false,
    assignRole: 'guest',
    assignToEvents: [],
    assignToTeams: [],
  },
  deviceEnrollmentPolicy: {
    deviceApprovalRequired: true,
  }
})

describe('user enrollment', function() {

  describe('enrolling a new local user account by proxy', function() {

    const context: AppRequestContext = {
      locale() { return null },
      requestingPrincipal() { 'skinner' },
      requestToken: 'test'
    }
    let localIdpService: SubstituteOf<MageLocalIdentityProviderService>
    let enrollmentService: SubstituteOf<EnrollmentServiceHandle>
    let permissions: SubstituteOf<UsersPermissionService>
    let enrollLocalUser: EnrollLocalUserByProxy

    beforeEach(function() {
      localIdpService = Sub.for<MageLocalIdentityProviderService>()
      enrollmentService = Sub.for<EnrollmentServiceHandle>()
      permissions = Sub.for<UsersPermissionService>()

      enrollLocalUser = createEnrollLocalUserByProxyOperation(localIdpService, enrollmentService.enroll, permissions)
    })

    it('requires CREATE_USER permission', async function() {
      permissions.ensureCreateUserPermission(context).resolves(permissionDenied(UsersPermission.CREATE_USER, 'skinner'))
      const enrollResult = await enrollLocalUser({
        account: { roleId: 'agent', username: 'squidward', displayName: 'Squidward', password: 'crabbypatty' },
        context
      })
      assert(enrollResult.success === null)
      expect(enrollResult.error.code).to.equal(ErrPermissionDenied)
      permissions.received(1).ensureCreateUserPermission(context)
    })

    it('fails if a local idp account with the username already exists', async function() {
      permissions.ensureCreateUserPermission(context).resolves(null)
      localIdpService.createAccount(Arg.all()).resolves(duplicateUsernameError('squidward'))
      enrollmentService.enroll(Arg.all()).throws('unexpected enrollment service call')
      const enrollResult = await enrollLocalUser({
        account: { roleId: 'cashier', username: 'squidward', displayName: 'Squidward', password: 'crabbypatty' },
        context
      })
      assert(enrollResult.success === null)
      expect(enrollResult.error.code).to.equal(ErrEntityNotUnique)
      localIdpService.received(1).createAccount(Arg.all())
    })

    it('fails if a mage account with the username already exists', async function() {
      permissions.ensureCreateUserPermission(context).resolves(null)
      localIdpService.createAccount(Arg.all()).resolves({
        id: 'local:1',
        version: 0,
        username: 'squidward',
        hashedPassword: 'zxcvbnm',
        previousHashedPasswords: [],
        createdAt: new Date(),
        lastUpdated: new Date(),
        security: {
          invalidLoginAttempts: 0,
          locked: false,
          lockedUntil: null,
          numberOfTimesLocked: 0,
        }
      })
      enrollmentService.enroll(Arg.all()).resolves({ enrolled: false, error: entityNotUnique('User') })
      const enrollResult = await enrollLocalUser({
        account: { roleId: 'cashier', username: 'squidward', displayName: 'Squidward', password: 'crabbypatty' },
        context
      })
      assert(enrollResult.success === null)
      expect(enrollResult.error.code).to.equal(ErrEntityNotUnique)
      localIdpService.received(1).deleteAccount('squidward')
    })

    it('creates and enrolls a local idp account with the requested role', async function() {
      permissions.ensureCreateUserPermission(context).resolves(null)
      const now = Date.now()
      const user: User = Object.freeze({
        id: 'user1',
        username: 'smith',
        displayName: 'Agent Smith',
        phones: [],
        enabled: true,
        active: true,
        avatar: null,
        icon: null,
        roleId: 'guest',
        createdAt: new Date(now),
        lastUpdated: new Date(now),
      })
      const localIdpAccount: LocalIdpAccount = Object.freeze<LocalIdpAccount>({
        id: 'local:1',
        version: 0,
        username: 'smith',
        hashedPassword: 'mranderson',
        previousHashedPasswords: [],
        security: {
          invalidLoginAttempts: 0,
          locked: false,
          lockedUntil: null,
          numberOfTimesLocked: 0,
        },
        createdAt: new Date(now),
        lastUpdated: new Date(now),
      })
      const role: Role = Object.freeze({ id: 'guest', name: 'Guest', permissions: ['read'] })
      localIdpService.createAccount(Arg.all()).resolves(localIdpAccount)
      enrollmentService.enroll(Arg.all()).resolves({
        error: false,
        enrolled: {
          mageAccount: user,
          role,
          idp: localIdp,
          authBinding: {
            userId: 'user1',
            identities: new Map<IdentityProviderId, UserIdentity>([
              [localIdp.id, { idpId: localIdp.id, idpAccountId: 'local:1', created: new Date(), updated: new Date() }]
            ])
          }
        }
      })

      const enrollResult = await enrollLocalUser({
        account: { roleId: 'guest', username: 'smith', displayName: 'Agent Smith', password: 'mranderson', email: 'smith@matrix.net' },
        context
      })

      assert(!enrollResult.error, 'unexpected enrollment error')
      const expectedResult: ExoUserEnrollmentResult = {
        account: user,
        authentication: {
          identityProvider: localIdp,
          local: omit(localIdpAccount, 'hashedPassword', 'previousHashedPasswords', 'version')
        },
        authorization: { role }
      }
      expect(enrollResult.success).to.deep.equal(expectedResult)
      localIdpService.didNotReceive().deleteAccount(Arg.any())
      localIdpService.received(1).createAccount(Arg.deepEquals({
        username: 'smith',
        password: 'mranderson'
      }))
      enrollmentService.received(1).enroll(
        localIdp.name,
        Arg.deepEquals<IdentityProviderAccount>({
          idpAccountId: localIdpAccount.id,
          username: 'smith',
          displayName: 'Agent Smith',
          email: 'smith@matrix.net',
          phones: [],
        }),
        Arg.deepEquals<Partial<UserEnrollmentPolicy>>({ assignRole: role.id, accountApprovalRequired: false })
      )
    })

    it('does not enroll a mage account if creating a local idp account fails', async function() {
      permissions.ensureCreateUserPermission(context).resolves(null)
      const expectedError = new Error('expected')
      localIdpService.createAccount(Arg.all()).rejects(expectedError)
      enrollmentService.enroll(Arg.all()).throws(new Error('unexpected'))

      try {
        await enrollLocalUser({
          account: { roleId: 'guest', username: 'smith', displayName: 'Agent Smith', password: 'mranderson', email: 'smith@matrix.net' },
          context
        })
      }
      catch (err) {
        assert(err === expectedError)
        localIdpService.received(1).createAccount(Arg.all())
        return
      }
      expect.fail('expected thrown error')
    })
  })

  describe('updating a user account', function() {

  })

  describe('disabling a user account', function() {

  })
})
