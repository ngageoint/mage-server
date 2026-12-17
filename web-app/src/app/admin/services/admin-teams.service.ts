import { Injectable, inject } from '@angular/core'
import { HttpClient } from '@angular/common/http'
import { Observable } from 'rxjs'
import { TeamMemberRoleType, TeamPermissionType } from '@ngageoint/mage.web-core-lib/team'
import { User } from '@ngageoint/mage.web-core-lib/user'

export interface TeamAclEntry {
  user: Pick<User, 'id' | 'username' | 'displayName' | 'email'>
  role: TeamMemberRoleType
  permissions: TeamPermissionType[]
}

@Injectable({
  providedIn: 'root'
})
export class AdminTeamsService {

  private readonly http = inject(HttpClient)

  getTeamAcl(teamId: string): Observable<TeamAclEntry[]> {
    return this.http.get<TeamAclEntry[]>(`/api/teams/${teamId}/acl`)
  }

  setTeamAclRole(teamId: string, userId: string, role: TeamMemberRoleType): Observable<TeamAclEntry[]> {
    return this.http.put<TeamAclEntry[]>(`/api/teams/${teamId}/acl/${userId}`, { role })
  }

  removeTeamAclUser(teamId: string, userId: string): Observable<TeamAclEntry[]> {
    return this.http.delete<TeamAclEntry[]>(`/api/teams/${teamId}/acl/${userId}`)
  }
}
