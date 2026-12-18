import { TeamsPermissionService } from '../app.api/teams/app.api.teams'
import { AppRequestContext } from '../app.api/app.api.global'
import { TeamPermission } from '../entities/authorization/entities.permissions'
import { Team, TeamMemberRolePermissions } from '../entities/teams/entities.teams'
import { UserWithRole, ensureContextUserHasPermission, userRoleHasPermission } from './permissions.role-based.base'
import { PermissionDeniedError, permissionDenied } from '../app.api/app.api.errors'


export class RoleBasedTeamsPermissionService implements TeamsPermissionService {
  async ensureReadTeamsPermission(context: AppRequestContext<UserWithRole>): Promise<null | PermissionDeniedError> {
    return ensureContextUserHasPermission(context, TeamPermission.READ_TEAM)
  }

  async ensureUpdateTeamPermission(context: AppRequestContext<UserWithRole>, team: Team): Promise<null | PermissionDeniedError> {
    const principal = context.requestingPrincipal()
    if (userRoleHasPermission(principal, TeamPermission.UPDATE_TEAM)) {
      return null
    }
    const aclRole = team.acl.get(principal.id)?.role
    if (aclRole && TeamMemberRolePermissions[aclRole]?.includes('update')) {
      return null
    }
    return permissionDenied(TeamPermission.UPDATE_TEAM, principal.username, team.id)
  }
}
