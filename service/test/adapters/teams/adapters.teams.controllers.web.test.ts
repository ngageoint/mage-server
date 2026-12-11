import { beforeEach } from 'mocha'
import express from 'express'
import { expect } from 'chai'
import supertest from 'supertest'
import { Substitute as Sub, SubstituteOf, Arg } from '@fluffy-spoon/substitute'
import _ from 'lodash'
import { AppRequest, AppResponse } from '../../../lib/app.api/app.api.global'
import { WebAppRequestFactory } from '../../../lib/adapters/adapters.controllers.web'
import { Team } from '../../../lib/entities/teams/entities.teams'
import { ListTeamAclRequest, RemoveTeamAclUserRequest, SetTeamAclRoleRequest, TeamAclEntry } from '../../../lib/app.api/teams/app.api.teams.acl'
import { NextTeamsRoutes, TeamRoutes, TeamsAppLayer } from '../../../lib/adapters/teams/adapters.teams.controllers.web'
import { entityNotFound, infrastructureError, invalidInput, permissionDenied } from '../../../lib/app.api/app.api.errors'

const rootPath = '/test/teams'
const jsonMimeType = /^application\/json/
const testUser = 'lummytin'

describe('team web controller', function () {

  const createAppRequest: WebAppRequestFactory = <P>(webReq: express.Request, params?: P): AppRequest & P => {
    return {
      context: {
        requestToken: Symbol(),
        requestingPrincipal(): typeof testUser {
          return testUser
        }
      },
      ...(params || {})
    } as AppRequest & P
  }
  const forTeam = (req: ListTeamAclRequest) => req.team === team.id
  let app: express.Application
  let teamsApp: SubstituteOf<TeamsAppLayer>
  let client: supertest.SuperTest<supertest.Test>
  let team: Team
  const entries: TeamAclEntry[] = [
    {
      user: { id: 'user1', username: 'user1', displayName: 'User One', email: 'user1@test.mage' },
      role: 'OWNER',
      permissions: [ 'read', 'update', 'delete' ]
    }
  ]

  beforeEach(function () {
    team = {
      id: `team${Math.floor(Math.random() * 1000)}`,
      name: 'Test Team',
      userIds: [],
      acl: new Map()
    }
    teamsApp = Sub.for<TeamsAppLayer>()
    app = express()
    app.use(rootPath, TeamRoutes(teamsApp, createAppRequest))
    client = supertest(app)
  })

  describe('GET /teams/{teamId}/acl', function () {

    it('returns the acl entries', async function () {

      teamsApp.listTeamAcl(Arg.is(forTeam)).resolves(AppResponse.success(entries))

      const res = await client.get(`${rootPath}/${team.id}/acl`)

      expect(res.status).to.equal(200)
      expect(res.type).to.match(jsonMimeType)
      expect(res.body).to.deep.equal(entries)
    })

    it('returns 403 without permission', async function () {

      teamsApp.listTeamAcl(Arg.all()).resolves(AppResponse.error(permissionDenied('UPDATE_TEAM', testUser, team.id)))

      const res = await client.get(`${rootPath}/${team.id}/acl`)

      expect(res.status).to.equal(403)
    })

    it('returns 500 for an infrastructure error', async function () {

      teamsApp.listTeamAcl(Arg.all()).resolves(AppResponse.error(infrastructureError('database unavailable')))

      const res = await client.get(`${rootPath}/${team.id}/acl`)

      expect(res.status).to.equal(500)
    })
  })

  describe('PUT /teams/{teamId}/acl/{userId}', function () {

    it('sets the user role and returns the acl entries', async function () {

      const requestParams: Partial<SetTeamAclRoleRequest> = { aclUserId: 'user1', role: 'OWNER' }
      teamsApp.setTeamAclRole(Arg.is(x => forTeam(x) && _.isMatch(x, requestParams))).resolves(AppResponse.success(entries))

      const res = await client.put(`${rootPath}/${team.id}/acl/user1`).send({ role: 'OWNER' })

      expect(res.status).to.equal(200)
      expect(res.body).to.deep.equal(entries)
      teamsApp.received(1).setTeamAclRole(Arg.is(x => forTeam(x) && _.isMatch(x, requestParams)))
    })

    it('returns 400 for invalid input', async function () {

      teamsApp.setTeamAclRole(Arg.all()).resolves(AppResponse.error(invalidInput('invalid team role', [ 'NOTHING', 'role' ])))

      const res = await client.put(`${rootPath}/${team.id}/acl/user1`).send({ role: 'NOTHING' })

      expect(res.status).to.equal(400)
    })

    it('returns 404 when the user does not exist', async function () {

      teamsApp.setTeamAclRole(Arg.all()).resolves(AppResponse.error(entityNotFound('nobody', 'User')))

      const res = await client.put(`${rootPath}/${team.id}/acl/nobody`).send({ role: 'GUEST' })

      expect(res.status).to.equal(404)
    })
  })

  describe('GET /next-teams/search', function () {

    it('returns the team acl as an object', async function () {

      team.acl.set('user1', { role: 'OWNER', permissions: [ 'read', 'update', 'delete' ] })
      teamsApp.searchTeams(Arg.all()).resolves(AppResponse.success({ totalCount: 1, pageSize: 250, pageIndex: 0, items: [ team ] }))
      const searchApp = express()
      searchApp.use('/test/next-teams', NextTeamsRoutes(teamsApp, createAppRequest))

      const res = await supertest(searchApp).get('/test/next-teams/search')

      expect(res.status).to.equal(200)
      expect(res.body.items[0].acl).to.deep.equal({
        user1: { role: 'OWNER', permissions: [ 'read', 'update', 'delete' ] }
      })
    })
  })

  describe('DELETE /teams/{teamId}/acl/{userId}', function () {

    it('removes the user and returns the acl entries', async function () {

      const requestParams: Partial<RemoveTeamAclUserRequest> = { aclUserId: 'user2' }
      teamsApp.removeTeamAclUser(Arg.is(x => forTeam(x) && _.isMatch(x, requestParams))).resolves(AppResponse.success(entries))

      const res = await client.delete(`${rootPath}/${team.id}/acl/user2`)

      expect(res.status).to.equal(200)
      expect(res.body).to.deep.equal(entries)
      teamsApp.received(1).removeTeamAclUser(Arg.is(x => forTeam(x) && _.isMatch(x, requestParams)))
    })

    it('returns 404 when the user is not in the acl', async function () {

      teamsApp.removeTeamAclUser(Arg.all()).resolves(AppResponse.error(entityNotFound('user3', 'Team.acl')))

      const res = await client.delete(`${rootPath}/${team.id}/acl/user3`)

      expect(res.status).to.equal(404)
    })
  })
})
