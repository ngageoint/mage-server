import { expect } from 'chai'
import { Substitute as Sub, Arg, SubstituteOf } from '@fluffy-spoon/substitute'
import { Team, TeamAcl, TeamMemberRole, TeamMemberRolePermissions, TeamRepository } from '../../../lib/entities/teams/entities.teams'
import { User, UserRepository } from '../../../lib/entities/users/entities.users'
import * as api from '../../../lib/app.api/teams/app.api.teams.acl'
import { TeamsPermissionService } from '../../../lib/app.api/teams/app.api.teams'
import { AppRequest } from '../../../lib/app.api/app.api.global'
import { ListTeamAcl, RemoveTeamAclUser, SetTeamAclRole } from '../../../lib/app.impl/teams/app.impl.teams.acl'
import { ErrEntityNotFound, ErrInfrastructure, ErrInvalidInput, ErrPermissionDenied, permissionDenied } from '../../../lib/app.api/app.api.errors'
import { UserWithRole } from '../../../lib/permissions/permissions.role-based.base'
import { Logger } from '../../../lib/entities/entities.logging'

function principalFor(user: User, rolePermissions: string[] = []): UserWithRole {
  return { ...user, roleId: { permissions: rolePermissions } } as unknown as UserWithRole
}

function aclOf(roles: Record<string, TeamMemberRole>): TeamAcl {
  return new Map(Object.entries(roles).map(([ userId, role ]) => [ userId, { role, permissions: [ ...TeamMemberRolePermissions[role] ] } ]))
}

function userWith(id: string, displayName: string): User {
  return { id, username: displayName.toLowerCase(), displayName, email: `${id}@test.mage` } as User
}

describe('team acl use case interactions', function() {

  const owner = userWith('owner1', 'Owner User')
  const manager = userWith('manager1', 'Manager User')
  const guest = userWith('guest1', 'Guest User')
  const byOwner = principalFor(owner)
  const byManager = principalFor(manager)
  const byAdmin = principalFor(guest, [ 'UPDATE_TEAM' ])

  let teamRepo: SubstituteOf<TeamRepository>
  let userRepo: SubstituteOf<UserRepository>
  let permissionService: SubstituteOf<TeamsPermissionService>
  let team: Team

  const requestBy = <P extends object>(principal: UserWithRole, params: P): AppRequest<UserWithRole> & { team: string } & P => {
    return {
      context: {
        requestToken: Symbol(),
        requestingPrincipal: () => principal,
        locale() { return null }
      },
      team: team.id,
      ...params
    }
  }

  // Configure each of these once per test; substitutes cannot re-configure a call
  const allowUpdate = () => permissionService.ensureUpdateTeamPermission(Arg.all()).resolves(null)
  const denyUpdate = () => permissionService.ensureUpdateTeamPermission(Arg.all())
    .resolves(permissionDenied('UPDATE_TEAM', 'someone', team.id))
  const withAcl = (roles: Record<string, TeamMemberRole>): Team => ({ ...team, acl: aclOf(roles) })
  const usersFound = (users: Record<string, User | null>) => userRepo.findAllByIds(Arg.all()).resolves(users)

  beforeEach(function() {
    teamRepo = Sub.for<TeamRepository>()
    userRepo = Sub.for<UserRepository>()
    permissionService = Sub.for<TeamsPermissionService>()
    team = {
      id: 'team123',
      name: 'Access Test',
      userIds: [],
      acl: aclOf({ [owner.id]: 'OWNER', [manager.id]: 'MANAGER' })
    }
    teamRepo.findById(team.id).resolves(team)
    teamRepo.findById('missing').resolves(null)
  })

  describe('listing the acl', function() {

    let listTeamAcl: api.ListTeamAcl

    beforeEach(function() {
      listTeamAcl = ListTeamAcl(permissionService, teamRepo, userRepo)
    })

    it('returns the acl entries with user details sorted by display name', async function() {

      allowUpdate()
      usersFound({ [owner.id]: owner, [manager.id]: manager })

      const res = await listTeamAcl(requestBy(byOwner, {}))

      expect(res.error).to.be.null
      expect(res.success).to.deep.equal([
        {
          user: { id: manager.id, username: manager.username, displayName: manager.displayName, email: manager.email },
          role: 'MANAGER',
          permissions: [ 'read', 'update' ]
        },
        {
          user: { id: owner.id, username: owner.username, displayName: owner.displayName, email: owner.email },
          role: 'OWNER',
          permissions: [ 'read', 'update', 'delete' ]
        }
      ])
    })

    it('omits entries for users that no longer exist', async function() {

      allowUpdate()
      usersFound({ [owner.id]: owner, [manager.id]: null })

      const res = await listTeamAcl(requestBy(byOwner, {}))

      expect(res.success?.map(x => x.user.id)).to.deep.equal([ owner.id ])
    })

    it('fails if the team does not exist', async function() {

      const res = await listTeamAcl(requestBy(byOwner, { team: 'missing' }))

      expect(res.error?.code).to.equal(ErrEntityNotFound)
      permissionService.didNotReceive().ensureUpdateTeamPermission(Arg.all())
    })

    it('returns an infrastructure error if the team lookup fails', async function() {

      teamRepo.findById('broken').rejects(new Error('database unavailable'))

      const res = await listTeamAcl(requestBy(byOwner, { team: 'broken' }))

      expect(res.error?.code).to.equal(ErrInfrastructure)
      permissionService.didNotReceive().ensureUpdateTeamPermission(Arg.all())
    })

    it('checks permission to update the team', async function() {

      denyUpdate()

      const res = await listTeamAcl(requestBy(byOwner, {}))

      expect(res.success).to.be.null
      expect(res.error?.code).to.equal(ErrPermissionDenied)
    })
  })

  describe('setting a user role', function() {

    let setTeamAclRole: api.SetTeamAclRole

    beforeEach(function() {
      setTeamAclRole = SetTeamAclRole(permissionService, teamRepo, userRepo)
      userRepo.findById(guest.id).resolves(guest)
      userRepo.findById('nobody').resolves(null)
      userRepo.findById('broken').rejects(new Error('database unavailable'))
    })

    it('adds a user to the acl and returns the updated entries', async function() {

      allowUpdate()
      usersFound({ [owner.id]: owner, [manager.id]: manager, [guest.id]: guest })
      teamRepo.setAclRole(team.id, guest.id, 'GUEST')
        .resolves(withAcl({ [owner.id]: 'OWNER', [manager.id]: 'MANAGER', [guest.id]: 'GUEST' }))

      const res = await setTeamAclRole(requestBy(byOwner, { aclUserId: guest.id, role: 'GUEST' as TeamMemberRole }))

      expect(res.error).to.be.null
      expect(res.success?.map(x => [ x.user.id, x.role ])).to.deep.equal([
        [ guest.id, 'GUEST' ],
        [ manager.id, 'MANAGER' ],
        [ owner.id, 'OWNER' ]
      ])
      teamRepo.received(1).setAclRole(team.id, guest.id, 'GUEST')
    })

    it('logs the role change', async function() {

      const log = Sub.for<Logger>()
      setTeamAclRole = SetTeamAclRole(permissionService, teamRepo, userRepo, log)
      allowUpdate()
      usersFound({ [owner.id]: owner, [manager.id]: manager, [guest.id]: guest })
      teamRepo.setAclRole(team.id, guest.id, 'MANAGER')
        .resolves(withAcl({ [owner.id]: 'OWNER', [manager.id]: 'MANAGER', [guest.id]: 'MANAGER' }))

      const res = await setTeamAclRole(requestBy(byOwner, { aclUserId: guest.id, role: 'MANAGER' as TeamMemberRole }))

      expect(res.error).to.be.null
      log.received(1).info('user team role set', Arg.is((meta: any) =>
        meta.userId === guest.id && meta.user === guest.username && meta.team === team.name && meta.previousRole === null && meta.newRole === 'MANAGER' && meta.setBy === owner.username))
    })

    it('logs the previous role when changing an existing role', async function() {

      const log = Sub.for<Logger>()
      setTeamAclRole = SetTeamAclRole(permissionService, teamRepo, userRepo, log)
      allowUpdate()
      usersFound({ [owner.id]: owner, [manager.id]: manager })
      userRepo.findById(manager.id).resolves(manager)
      teamRepo.setAclRole(team.id, manager.id, 'GUEST')
        .resolves(withAcl({ [owner.id]: 'OWNER', [manager.id]: 'GUEST' }))

      const res = await setTeamAclRole(requestBy(byOwner, { aclUserId: manager.id, role: 'GUEST' as TeamMemberRole }))

      expect(res.error).to.be.null
      log.received(1).info('user team role set', Arg.is((meta: any) =>
        meta.user === manager.username && meta.previousRole === 'MANAGER' && meta.newRole === 'GUEST'))
    })

    it('rejects an invalid role', async function() {

      allowUpdate()

      const res = await setTeamAclRole(requestBy(byOwner, { aclUserId: guest.id, role: 'NOTHING' }) as any)

      expect(res.error?.code).to.equal(ErrInvalidInput)
      teamRepo.didNotReceive().setAclRole(Arg.all())
    })

    it('fails if the user does not exist', async function() {

      allowUpdate()

      const res = await setTeamAclRole(requestBy(byOwner, { aclUserId: 'nobody', role: 'GUEST' as TeamMemberRole }))

      expect(res.error?.code).to.equal(ErrEntityNotFound)
      teamRepo.didNotReceive().setAclRole(Arg.all())
    })

    it('returns an infrastructure error if the user lookup fails', async function() {

      allowUpdate()

      const res = await setTeamAclRole(requestBy(byOwner, { aclUserId: 'broken', role: 'GUEST' as TeamMemberRole }))

      expect(res.error?.code).to.equal(ErrInfrastructure)
      teamRepo.didNotReceive().setAclRole(Arg.all())
    })

    it('fails if the team does not exist', async function() {

      const res = await setTeamAclRole(requestBy(byOwner, { team: 'missing', aclUserId: guest.id, role: 'GUEST' as TeamMemberRole }))

      expect(res.error?.code).to.equal(ErrEntityNotFound)
      teamRepo.didNotReceive().setAclRole(Arg.all())
    })

    it('fails if the team was removed before the update', async function() {

      allowUpdate()
      teamRepo.setAclRole(team.id, guest.id, 'GUEST').resolves(null)

      const res = await setTeamAclRole(requestBy(byOwner, { aclUserId: guest.id, role: 'GUEST' as TeamMemberRole }))

      expect(res.error?.code).to.equal(ErrEntityNotFound)
    })

    it('does not demote the last owner', async function() {

      allowUpdate()

      const res = await setTeamAclRole(requestBy(byOwner, { aclUserId: owner.id, role: 'MANAGER' as TeamMemberRole }))

      expect(res.error?.code).to.equal(ErrInvalidInput)
      teamRepo.didNotReceive().setAclRole(Arg.all())
    })

    it('demotes an owner when another owner remains', async function() {

      allowUpdate()
      usersFound({ [owner.id]: owner, [manager.id]: manager })
      team.acl.set(manager.id, { role: 'OWNER', permissions: [ ...TeamMemberRolePermissions.OWNER ] })
      teamRepo.setAclRole(team.id, owner.id, 'MANAGER')
        .resolves(withAcl({ [owner.id]: 'MANAGER', [manager.id]: 'OWNER' }))

      const res = await setTeamAclRole(requestBy(byOwner, { aclUserId: owner.id, role: 'MANAGER' as TeamMemberRole }))

      expect(res.error).to.be.null
      teamRepo.received(1).setAclRole(team.id, owner.id, 'MANAGER')
    })

    it('checks permission to update the team', async function() {

      denyUpdate()

      const res = await setTeamAclRole(requestBy(byOwner, { aclUserId: guest.id, role: 'GUEST' as TeamMemberRole }))

      expect(res.error?.code).to.equal(ErrPermissionDenied)
      teamRepo.didNotReceive().setAclRole(Arg.all())
    })

    it('lets a manager set the role of a guest or manager', async function() {

      allowUpdate()
      usersFound({ [owner.id]: owner, [manager.id]: manager, [guest.id]: guest })
      teamRepo.setAclRole(team.id, guest.id, 'MANAGER')
        .resolves(withAcl({ [owner.id]: 'OWNER', [manager.id]: 'MANAGER', [guest.id]: 'MANAGER' }))

      const res = await setTeamAclRole(requestBy(byManager, { aclUserId: guest.id, role: 'MANAGER' as TeamMemberRole }))

      expect(res.error).to.be.null
      teamRepo.received(1).setAclRole(team.id, guest.id, 'MANAGER')
    })

    it('does not let a manager grant the owner role', async function() {

      allowUpdate()

      const res = await setTeamAclRole(requestBy(byManager, { aclUserId: manager.id, role: 'OWNER' as TeamMemberRole }))

      expect(res.error?.code).to.equal(ErrPermissionDenied)
      teamRepo.didNotReceive().setAclRole(Arg.all())
    })

    it('does not let a manager change the role of an owner', async function() {

      allowUpdate()
      team.acl.set(guest.id, { role: 'OWNER', permissions: [ ...TeamMemberRolePermissions.OWNER ] })

      const res = await setTeamAclRole(requestBy(byManager, { aclUserId: owner.id, role: 'GUEST' as TeamMemberRole }))

      expect(res.error?.code).to.equal(ErrPermissionDenied)
      teamRepo.didNotReceive().setAclRole(Arg.all())
    })

    it('lets a user with the update team role permission grant the owner role', async function() {

      allowUpdate()
      usersFound({ [owner.id]: owner, [manager.id]: manager, [guest.id]: guest })
      teamRepo.setAclRole(team.id, guest.id, 'OWNER')
        .resolves(withAcl({ [owner.id]: 'OWNER', [manager.id]: 'MANAGER', [guest.id]: 'OWNER' }))

      const res = await setTeamAclRole(requestBy(byAdmin, { aclUserId: guest.id, role: 'OWNER' as TeamMemberRole }))

      expect(res.error).to.be.null
      teamRepo.received(1).setAclRole(team.id, guest.id, 'OWNER')
    })
  })

  describe('removing a user', function() {

    let removeTeamAclUser: api.RemoveTeamAclUser

    beforeEach(function() {
      removeTeamAclUser = RemoveTeamAclUser(permissionService, teamRepo, userRepo)
    })

    it('removes the user and returns the updated entries', async function() {

      allowUpdate()
      usersFound({ [owner.id]: owner })
      teamRepo.removeAclUser(team.id, manager.id).resolves(withAcl({ [owner.id]: 'OWNER' }))

      const res = await removeTeamAclUser(requestBy(byOwner, { aclUserId: manager.id }))

      expect(res.error).to.be.null
      expect(res.success?.map(x => x.user.id)).to.deep.equal([ owner.id ])
      teamRepo.received(1).removeAclUser(team.id, manager.id)
    })

    it('logs the removal', async function() {

      const log = Sub.for<Logger>()
      removeTeamAclUser = RemoveTeamAclUser(permissionService, teamRepo, userRepo, log)
      allowUpdate()
      usersFound({ [owner.id]: owner })
      teamRepo.removeAclUser(team.id, manager.id).resolves(withAcl({ [owner.id]: 'OWNER' }))

      const res = await removeTeamAclUser(requestBy(byOwner, { aclUserId: manager.id }))

      expect(res.error).to.be.null
      log.received(1).info('user team role removed', Arg.is((meta: any) =>
        meta.userId === manager.id && meta.team === team.name && meta.previousRole === 'MANAGER' && meta.removedBy === owner.username))
    })

    it('fails if the team does not exist', async function() {

      const res = await removeTeamAclUser(requestBy(byOwner, { team: 'missing', aclUserId: manager.id }))

      expect(res.error?.code).to.equal(ErrEntityNotFound)
      teamRepo.didNotReceive().removeAclUser(Arg.all())
    })

    it('fails if the user is not in the acl', async function() {

      allowUpdate()

      const res = await removeTeamAclUser(requestBy(byOwner, { aclUserId: guest.id }))

      expect(res.error?.code).to.equal(ErrEntityNotFound)
      teamRepo.didNotReceive().removeAclUser(Arg.all())
    })

    it('fails if the user id is an inherited object key', async function() {

      allowUpdate()

      const res = await removeTeamAclUser(requestBy(byOwner, { aclUserId: 'constructor' }))

      expect(res.error?.code).to.equal(ErrEntityNotFound)
      teamRepo.didNotReceive().removeAclUser(Arg.all())
    })

    it('checks permission to update the team', async function() {

      denyUpdate()

      const res = await removeTeamAclUser(requestBy(byOwner, { aclUserId: manager.id }))

      expect(res.error?.code).to.equal(ErrPermissionDenied)
      teamRepo.didNotReceive().removeAclUser(Arg.all())
    })

    it('does not remove the last owner', async function() {

      allowUpdate()

      const res = await removeTeamAclUser(requestBy(byOwner, { aclUserId: owner.id }))

      expect(res.error?.code).to.equal(ErrInvalidInput)
      teamRepo.didNotReceive().removeAclUser(Arg.all())
    })

    it('does not let a manager remove an owner', async function() {

      allowUpdate()
      team.acl.set(guest.id, { role: 'OWNER', permissions: [ ...TeamMemberRolePermissions.OWNER ] })

      const res = await removeTeamAclUser(requestBy(byManager, { aclUserId: owner.id }))

      expect(res.error?.code).to.equal(ErrPermissionDenied)
      teamRepo.didNotReceive().removeAclUser(Arg.all())
    })
  })
})
