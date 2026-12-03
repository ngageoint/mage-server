import { ListTeamAcl, ListTeamAclRequest, RemoveTeamAclUser, RemoveTeamAclUserRequest, SetTeamAclRole, SetTeamAclRoleRequest, TeamAclEntry } from '../../app.api/teams/app.api.teams.acl'
import { TeamsPermissionService } from '../../app.api/teams/app.api.teams'
import { entityNotFound, infrastructureError, invalidInput, permissionDenied, PermissionDeniedError } from '../../app.api/app.api.errors'
import { AppResponse } from '../../app.api/app.api.global'
import { TeamPermission } from '../../entities/authorization/entities.permissions'
import { Team, TeamAcl, TeamMemberRolePermissions, TeamRepository } from '../../entities/teams/entities.teams'
import { UserId, UserRepository } from '../../entities/users/entities.users'
import { userRoleHasPermission, UserWithRole } from '../../permissions/permissions.role-based.base'
import { Logger, NoopLogger } from '../../entities/entities.logging'

export function ListTeamAcl(permissionService: TeamsPermissionService, teamRepo: TeamRepository, userRepo: UserRepository): ListTeamAcl {
  return async function(req: ListTeamAclRequest): ReturnType<ListTeamAcl> {
    try {
      const team = await teamRepo.findById(req.team)
      if (!team) {
        return AppResponse.error(entityNotFound(req.team, 'Team'))
      }
      const denied = await permissionService.ensureUpdateTeamPermission(req.context, team)
      if (denied) {
        return AppResponse.error(denied)
      }
      return AppResponse.success(await aclEntries(team.acl, userRepo))
    } catch (err) {
      return AppResponse.error(infrastructureError(err instanceof Error ? err : String(err)))
    }
  }
}

export function SetTeamAclRole(permissionService: TeamsPermissionService, teamRepo: TeamRepository, userRepo: UserRepository, log: Logger = NoopLogger): SetTeamAclRole {
  return async function(req: SetTeamAclRoleRequest): ReturnType<SetTeamAclRole> {
    try {
      const principal = req.context.requestingPrincipal() as UserWithRole
      if (!Object.keys(TeamMemberRolePermissions).includes(req.role)) {
        return AppResponse.error(invalidInput('invalid team role', [ req.role, 'role' ]))
      }
      const team = await teamRepo.findById(req.team)
      if (!team) {
        return AppResponse.error(entityNotFound(req.team, 'Team'))
      }
      const denied = await permissionService.ensureUpdateTeamPermission(req.context, team)
      if (denied) {
        return AppResponse.error(denied)
      }
      if (req.role === 'OWNER' || team.acl.get(req.aclUserId)?.role === 'OWNER') {
        const ownerDenied = ensureCanManageOwners(team, principal)
        if (ownerDenied) {
          return AppResponse.error(ownerDenied)
        }
      }
      const aclUser = await userRepo.findById(req.aclUserId)
      if (!aclUser) {
        return AppResponse.error(entityNotFound(req.aclUserId, 'User'))
      }
      if (req.role !== 'OWNER' && isLastOwner(team.acl, req.aclUserId)) {
        return AppResponse.error(invalidInput('team must have at least one owner', [ req.role, 'role' ]))
      }
      const previousRole = team.acl.get(req.aclUserId)?.role
      const updated = await teamRepo.setAclRole(team.id, req.aclUserId, req.role)
      if (!updated) {
        return AppResponse.error(entityNotFound(team.id, 'Team', 'team removed before update'))
      }

      log.info('user team role set', {
        team: team.name,
        userId: aclUser.id,
        user: aclUser.username,
        previousRole: previousRole ?? null,
        newRole: req.role,
        setBy: principal.username,
        setTime: new Date().toISOString()
      })
      return AppResponse.success(await aclEntries(updated.acl, userRepo))
    } catch (err) {
      return AppResponse.error(infrastructureError(err instanceof Error ? err : String(err)))
    }
  }
}

export function RemoveTeamAclUser(permissionService: TeamsPermissionService, teamRepo: TeamRepository, userRepo: UserRepository, log: Logger = NoopLogger): RemoveTeamAclUser {
  return async function(req: RemoveTeamAclUserRequest): ReturnType<RemoveTeamAclUser> {
    try {
      const principal = req.context.requestingPrincipal() as UserWithRole

      const team = await teamRepo.findById(req.team)
      if (!team) {
        return AppResponse.error(entityNotFound(req.team, 'Team'))
      }
      const denied = await permissionService.ensureUpdateTeamPermission(req.context, team)
      if (denied) {
        return AppResponse.error(denied)
      }
      const aclRole = team.acl.get(req.aclUserId)
      if (!aclRole) {
        return AppResponse.error(entityNotFound(req.aclUserId, 'Team.acl'))
      }
      if (aclRole.role === 'OWNER') {
        const ownerDenied = ensureCanManageOwners(team, principal)
        if (ownerDenied) {
          return AppResponse.error(ownerDenied)
        }
      }
      if (isLastOwner(team.acl, req.aclUserId)) {
        return AppResponse.error(invalidInput('the team must have at least one owner', [ req.aclUserId, 'user' ]))
      }
      const updated = await teamRepo.removeAclUser(team.id, req.aclUserId)
      if (!updated) {
        return AppResponse.error(entityNotFound(team.id, 'Team', 'team removed before update'))
      }

      log.info('user team role removed', {
        team: team.name,
        userId: req.aclUserId,
        previousRole: aclRole.role,
        removedBy: principal.username,
        removedTime: new Date().toISOString()
      })
      return AppResponse.success(await aclEntries(updated.acl, userRepo))
    } catch (err) {
      return AppResponse.error(infrastructureError(err instanceof Error ? err : String(err)))
    }
  }
}

function ensureCanManageOwners(team: Team, principal: UserWithRole): PermissionDeniedError | null {
  if (userRoleHasPermission(principal, TeamPermission.UPDATE_TEAM) || team.acl.get(principal.id)?.role === 'OWNER') {
    return null
  }
  return permissionDenied(TeamPermission.UPDATE_TEAM, principal.username, team.id)
}

function isLastOwner(acl: TeamAcl, aclUserId: UserId): boolean {
  if (acl.get(aclUserId)?.role !== 'OWNER') {
    return false
  }
  return [ ...acl.values() ].filter(aclRole => aclRole.role === 'OWNER').length === 1
}

async function aclEntries(acl: TeamAcl, userRepo: UserRepository): Promise<TeamAclEntry[]> {
  const users = await userRepo.findAllByIds([ ...acl.keys() ])
  const entries: TeamAclEntry[] = []
  for (const [ userId, { role, permissions } ] of acl) {
    const user = users[userId]
    if (user) {
      const { id, username, displayName, email } = user
      entries.push({ user: { id, username, displayName, email }, role, permissions })
    }
  }
  return entries.sort((a, b) => a.user.displayName.localeCompare(b.user.displayName))
}
