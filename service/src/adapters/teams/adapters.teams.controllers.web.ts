import express from 'express'
import { SearchTeams, TeamSearchRequest } from '../../app.api/teams/app.api.teams'
import { ListTeamAcl, ListTeamAclRequest, RemoveTeamAclUser, RemoveTeamAclUserRequest, SetTeamAclRole, SetTeamAclRoleRequest } from '../../app.api/teams/app.api.teams.acl'
import { calculatePagingLinks } from '../../entities/entities.global'
import { compatibilityMageAppErrorHandler, WebAppRequestFactory } from '../adapters.controllers.web'
import { AppRequest } from '../../app.api/app.api.global'
import { UserWithRole } from '../../permissions/permissions.role-based.base'

export interface TeamsAppLayer {
  searchTeams: SearchTeams
  listTeamAcl: ListTeamAcl
  setTeamAclRole: SetTeamAclRole
  removeTeamAclUser: RemoveTeamAclUser
}

export function NextTeamsRoutes(app: TeamsAppLayer, createAppRequest: WebAppRequestFactory<AppRequest<UserWithRole>>): express.Router {

  const routes = express.Router()

  routes.route('/search')
    .get(async (req, res, next) => {
      const queryParamArray = (ids: any): string[] | undefined => {
        if (typeof ids === 'string') {
          return [ids]
        } else if (Array.isArray(ids) && ids.every(id => typeof id === 'string')) {
          return ids
        } else {
          return undefined
        }
      }

      const teamSearch: TeamSearchRequest['teamSearch'] = {
        omitEventTeams: 'true' === String(req.query.omit_event_teams).toLowerCase(),
        searchTerm: req.query.term as string | undefined,
        pageSize: Number.parseInt(String(req.query.page_size)) || 250,
        pageIndex: Number.parseInt(String(req.query.page)) || 0,
        includeTotalCount: typeof req.query.total === 'string' ? 'true' === String(req.query.total).toLowerCase() : undefined,
        withMembers: queryParamArray(req.query.with_members),
        withoutMembers: queryParamArray(req.query.without_members)
      };

      const appReq = createAppRequest(req, { teamSearch })
      const appRes = await app.searchTeams(appReq)
      if (appRes.success) {
        const links = calculatePagingLinks(
          { pageSize: teamSearch.pageSize, pageIndex: teamSearch.pageIndex },
          appRes.success.totalCount
        );

        const responseWithLinks = {
          ...appRes.success,
          items: appRes.success.items.map(team => ({ ...team, acl: Object.fromEntries(team.acl) })),
          links
        };

        return res.json(responseWithLinks);
      }
      next(appRes.error)
    })

  routes.use(compatibilityMageAppErrorHandler)
  return routes
}

export function TeamRoutes(app: TeamsAppLayer, createAppRequest: WebAppRequestFactory<AppRequest<UserWithRole>>): express.Router {

  const routes = express.Router()
  routes.use(express.json())

  routes.route('/:teamId/acl')
    .get(async (req, res, next) => {
      const appReq: ListTeamAclRequest = createAppRequest(req, {
        team: req.params.teamId
      })
      const appRes = await app.listTeamAcl(appReq)
      if (appRes.success) {
        return res.json(appRes.success)
      }
      return next(appRes.error)
    })

  routes.route('/:teamId/acl/:userId')
    .put(async (req, res, next) => {
      const appReq: SetTeamAclRoleRequest = createAppRequest(req, {
        team: req.params.teamId,
        aclUserId: req.params.userId,
        role: req.body?.role
      })
      const appRes = await app.setTeamAclRole(appReq)
      if (appRes.success) {
        return res.json(appRes.success)
      }
      return next(appRes.error)
    })
    .delete(async (req, res, next) => {
      const appReq: RemoveTeamAclUserRequest = createAppRequest(req, {
        team: req.params.teamId,
        aclUserId: req.params.userId
      })
      const appRes = await app.removeTeamAclUser(appReq)
      if (appRes.success) {
        return res.json(appRes.success)
      }
      return next(appRes.error)
    })

  routes.use(compatibilityMageAppErrorHandler)
  return routes
}
