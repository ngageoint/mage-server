import { TestBed, waitForAsync } from '@angular/core/testing'
import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { firstValueFrom } from 'rxjs'
import { AdminTeamsService, TeamAclEntry } from './admin-teams.service'

describe('AdminTeamsService', () => {

  let httpTest: HttpTestingController
  let service: AdminTeamsService

  const entries: TeamAclEntry[] = [
    { user: { id: 'user1', username: 'owner', displayName: 'Owner' }, role: 'OWNER', permissions: ['read', 'update', 'delete'] }
  ]

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting()
      ]
    })
    httpTest = TestBed.inject(HttpTestingController)
    service = TestBed.inject(AdminTeamsService)
  })

  afterEach(() => {
    httpTest.verify()
  })

  it('gets the team acl entries', waitForAsync(async () => {
    const pendingAcl = firstValueFrom(service.getTeamAcl('team1'))
    httpTest.expectOne(req => req.method === 'GET' && req.url === '/api/teams/team1/acl').flush(entries)

    expect(await pendingAcl).toEqual(entries)
  }))

  it('sets a user role in the team acl', waitForAsync(async () => {
    const pendingAcl = firstValueFrom(service.setTeamAclRole('team1', 'user1', 'MANAGER'))
    const testReq = httpTest.expectOne(req => req.method === 'PUT' && req.url === '/api/teams/team1/acl/user1')
    expect(testReq.request.body).toEqual({ role: 'MANAGER' })
    testReq.flush(entries)

    expect(await pendingAcl).toEqual(entries)
  }))

  it('removes a user from the team acl', waitForAsync(async () => {
    const pendingAcl = firstValueFrom(service.removeTeamAclUser('team1', 'user1'))
    httpTest.expectOne(req => req.method === 'DELETE' && req.url === '/api/teams/team1/acl/user1').flush([])

    expect(await pendingAcl).toEqual([])
  }))
})
