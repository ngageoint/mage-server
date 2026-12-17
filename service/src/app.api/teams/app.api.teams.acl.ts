import { AppRequest, AppResponse } from '../app.api.global'
import { EntityNotFoundError, InfrastructureError, InvalidInputError, PermissionDeniedError } from '../app.api.errors'
import { TeamId, TeamMemberRole, TeamMemberRolePermission } from '../../entities/teams/entities.teams'
import { User, UserId } from '../../entities/users/entities.users'
import { UserWithRole } from '../../permissions/permissions.role-based.base'

export type TeamAclUser = Pick<User, 'id' | 'username' | 'displayName' | 'email'>

export interface TeamAclEntry {
  user: TeamAclUser
  role: TeamMemberRole
  permissions: TeamMemberRolePermission[]
}

export type TeamAclError = PermissionDeniedError | EntityNotFoundError | InvalidInputError | InfrastructureError

export interface ListTeamAclRequest extends AppRequest<UserWithRole> {
  team: TeamId
}

export interface ListTeamAcl {
  (req: ListTeamAclRequest): Promise<AppResponse<TeamAclEntry[], PermissionDeniedError | EntityNotFoundError | InfrastructureError>>
}

export interface SetTeamAclRoleRequest extends AppRequest<UserWithRole> {
  team: TeamId
  aclUserId: UserId
  role: TeamMemberRole
}

export interface SetTeamAclRole {
  (req: SetTeamAclRoleRequest): Promise<AppResponse<TeamAclEntry[], TeamAclError>>
}

export interface RemoveTeamAclUserRequest extends AppRequest<UserWithRole> {
  team: TeamId
  aclUserId: UserId
}

export interface RemoveTeamAclUser {
  (req: RemoveTeamAclUserRequest): Promise<AppResponse<TeamAclEntry[], TeamAclError>>
}
