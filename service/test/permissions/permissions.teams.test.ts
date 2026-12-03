import { expect } from 'chai'
import { RoleBasedTeamsPermissionService } from '../../lib/permissions/permissions.teams'
import { AppRequestContext } from '../../lib/app.api/app.api.global'
import { ErrPermissionDenied } from '../../lib/app.api/app.api.errors'
import { Team, TeamMemberRole, TeamMemberRolePermissions } from '../../lib/entities/teams/entities.teams'
import { UserWithRole } from '../../lib/permissions/permissions.role-based.base'

describe('teams role-based permission service', function() {

  let permissions: RoleBasedTeamsPermissionService
  let team: Team

  beforeEach(function() {
    permissions = new RoleBasedTeamsPermissionService()
    team = { id: 'team1', name: 'Permission Test', userIds: [], acl: new Map() }
  })

  function principal(id: string, rolePermissions: string[] = []): UserWithRole {
    return { id, username: id, roleId: { permissions: rolePermissions } } as unknown as UserWithRole
  }

  function contextFor(user: UserWithRole): AppRequestContext<UserWithRole> {
    return {
      requestToken: Symbol(),
      requestingPrincipal: () => user,
      locale() { return null }
    }
  }

  function withAclRole(userId: string, role: TeamMemberRole): void {
    team.acl.set(userId, { role, permissions: [ ...TeamMemberRolePermissions[role] ] })
  }

  describe('updating a team', function() {

    it('allows a user with the update team role permission', async function() {

      const denied = await permissions.ensureUpdateTeamPermission(contextFor(principal('admin1', [ 'UPDATE_TEAM' ])), team)

      expect(denied).to.be.null
    })

    it('allows a team owner or manager', async function() {

      withAclRole('owner1', 'OWNER')
      withAclRole('manager1', 'MANAGER')

      expect(await permissions.ensureUpdateTeamPermission(contextFor(principal('owner1')), team)).to.be.null
      expect(await permissions.ensureUpdateTeamPermission(contextFor(principal('manager1')), team)).to.be.null
    })

    it('denies a team guest', async function() {

      withAclRole('guest1', 'GUEST')

      const denied = await permissions.ensureUpdateTeamPermission(contextFor(principal('guest1')), team)

      expect(denied?.code).to.equal(ErrPermissionDenied)
      expect(denied?.data.permission).to.equal('UPDATE_TEAM')
    })

    it('denies a user without a team role', async function() {

      const denied = await permissions.ensureUpdateTeamPermission(contextFor(principal('nobody')), team)

      expect(denied?.code).to.equal(ErrPermissionDenied)
    })
  })
})
