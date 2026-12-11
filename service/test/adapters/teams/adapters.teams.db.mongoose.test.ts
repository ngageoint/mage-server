import { describe, it } from 'mocha'
import { expect } from 'chai'
import mongoose from 'mongoose'
import * as legacy from '../../../lib/models/team'
import { TeamModel, MongooseTeamRepository } from '../../../lib/adapters/teams/adapters.teams.db.mongoose'
import { TeamFindParameters } from '../../../lib/entities/teams/entities.teams'

describe('event mongoose repository', function() {

  let mockUser1Id = new mongoose.Types.ObjectId()
  let mockUser2Id = new mongoose.Types.ObjectId()
  let mockUser3Id = new mongoose.Types.ObjectId()
  let mockUser4Id = new mongoose.Types.ObjectId()

  let model: TeamModel
  let repository: MongooseTeamRepository
  let mockTeams = [{
    _id: new mongoose.Types.ObjectId(),
    name: 'Team 1',
    description: 'Group one',
    userIds: [mockUser1Id]
  },{
    _id: new mongoose.Types.ObjectId(),
    name: 'Team 2',
    description: 'Group two',
    userIds: [mockUser1Id, mockUser2Id]
  },{
    _id: new mongoose.Types.ObjectId(),
    name: 'Team 3',
    teamEventId: 3,
    description: 'Users one',
    userIds: [mockUser3Id]
  },{
    _id: new mongoose.Types.ObjectId(),
    name: 'Team 4',
    teamEventId: 4,
    description: 'Users two',
    userIds: [mockUser3Id, mockUser4Id]
  }]

  beforeEach('initialize model', async function() {
    model = legacy.Model as any
    repository = new MongooseTeamRepository(model)

    await model.insertMany(mockTeams)
  })

  afterEach(async function() {
    await model.deleteMany({})
  })

  describe('finding teams by id', function() {

    it('finds team by id', async function() {
      const fetched = await repository.findById(mockTeams[0]._id?.toHexString())
      expect(fetched).to.deep.include({
        id: mockTeams[0]._id?.toHexString(),
        name: mockTeams[0].name,
        userIds: mockTeams[0].userIds.map(id => id.toHexString())
      })
    })

    it('Return null when no team exists by id', async function() {
      const fetched = await repository.findById(new mongoose.Types.ObjectId().toHexString())
      expect(fetched).to.be.null
    })

    it('returns null for an invalid id', async function() {
      const fetched = await repository.findById('not-an-object-id')
      expect(fetched).to.be.null
    })

    it('finds teams by ids', async function() {
      const fetched = await repository.findAllByIds<string>([
        mockTeams[2]._id!.toHexString(),
        mockTeams[3]._id!.toHexString()
      ])
      expect(fetched).to.be.an('object');
      expect(fetched[mockTeams[2]._id!.toHexString()]).to.deep.include({
        id: mockTeams[2]._id?.toHexString(),
        name: mockTeams[2].name,
        userIds: mockTeams[2].userIds.map(id => id.toHexString())
      })

      expect(fetched[mockTeams[3]._id!.toHexString()]).to.deep.include({
        id: mockTeams[3]._id?.toHexString(),
        name: mockTeams[3].name,
        userIds: mockTeams[3].userIds.map(id => id.toHexString())
      })
    })

    it('find all teams for page 1', async function() {
      const parameters: TeamFindParameters = {
        pageSize: 2,
        pageIndex: 0
      }
      const fetched = await repository.find(parameters)
      expect(fetched.totalCount).to.equal(4)
      expect(fetched.pageIndex).to.equal(0)
      expect(fetched.pageSize).to.equal(2)
      expect(fetched.items[0]).to.deep.include({
        id: mockTeams[0]._id?.toHexString(),
        name: mockTeams[0].name,
        userIds: mockTeams[0].userIds.map(id => id.toHexString())
      })
      expect(fetched.items[1]).to.deep.include({
        id: mockTeams[1]._id?.toHexString(),
        name: mockTeams[1].name,
        userIds: mockTeams[1].userIds.map(id => id.toHexString())
      })
    })

    it('find all teams for page 1 with search term', async function() {
      const parameters: TeamFindParameters = {
        pageSize: 2,
        pageIndex: 0,
        searchTerm: 'two'
      }
      const fetched = await repository.find(parameters)
      expect(fetched.totalCount).to.equal(2)
      expect(fetched.pageIndex).to.equal(0)
      expect(fetched.pageSize).to.equal(2)
      expect(fetched.items[0]).to.deep.include({
        id: mockTeams[1]._id?.toHexString(),
        name: mockTeams[1].name,
        userIds: mockTeams[1].userIds.map(id => id.toHexString())
      })
      expect(fetched.items[1]).to.deep.include({
        id: mockTeams[3]._id?.toHexString(),
        name: mockTeams[3].name,
        userIds: mockTeams[3].userIds.map(id => id.toHexString())
      })
    })

    it('find all teams for page 1 and omit event teams', async function() {
      const parameters: TeamFindParameters = {
        pageSize: 4,
        pageIndex: 0,
        omitEventTeams: true
      }
      const fetched = await repository.find(parameters)
      expect(fetched.totalCount).to.equal(2)
      expect(fetched.pageIndex).to.equal(0)
      expect(fetched.pageSize).to.equal(4)
      expect(fetched.items[0]).to.deep.include({
        id: mockTeams[0]._id?.toHexString(),
        name: mockTeams[0].name,
        userIds: mockTeams[0].userIds.map(id => id.toHexString())
      })
      expect(fetched.items[1]).to.deep.include({
        id: mockTeams[1]._id?.toHexString(),
        name: mockTeams[1].name,
        userIds: mockTeams[1].userIds.map(id => id.toHexString())
      })
    })


    it('find all teams for page 1 with members', async function() {
      const parameters: TeamFindParameters = {
        pageSize: 4,
        pageIndex: 0,
        withMembers: [mockUser1Id.toHexString()]
      }
      const fetched = await repository.find(parameters)
      expect(fetched.totalCount).to.equal(2)
      expect(fetched.pageIndex).to.equal(0)
      expect(fetched.pageSize).to.equal(4)
      expect(fetched.items[0]).to.deep.include({
        id: mockTeams[0]._id?.toHexString(),
        name: mockTeams[0].name,
        userIds: mockTeams[0].userIds.map(id => id.toHexString())
      })
      expect(fetched.items[1]).to.deep.include({
        id: mockTeams[1]._id?.toHexString(),
        name: mockTeams[1].name,
        userIds: mockTeams[1].userIds.map(id => id.toHexString())
      })
    })

    it('find all teams for page 1 without members', async function() {
      const parameters: TeamFindParameters = {
        pageSize: 4,
        pageIndex: 0,
        withoutMembers: [mockUser1Id.toHexString()]
      }
      const fetched = await repository.find(parameters)
      expect(fetched.totalCount).to.equal(2)
      expect(fetched.pageIndex).to.equal(0)
      expect(fetched.pageSize).to.equal(4)
      expect(fetched.items[0]).to.deep.include({
        id: mockTeams[2]._id?.toHexString(),
        name: mockTeams[2].name,
        userIds: mockTeams[2].userIds.map(id => id.toHexString())
      })
      expect(fetched.items[1]).to.deep.include({
        id: mockTeams[3]._id?.toHexString(),
        name: mockTeams[3].name,
        userIds: mockTeams[3].userIds.map(id => id.toHexString())
      })
    })
  })

  describe('updating the acl', function() {

    const teamId = () => mockTeams[0]._id.toHexString()
    const storedAcl = async (): Promise<Record<string, string>> => {
      const team = await model.findById(teamId())
      return (team as any)?.acl || {}
    }

    it('adds a user to the team acl', async function() {
      const userId = new mongoose.Types.ObjectId().toHexString()

      const updated = await repository.setAclRole(teamId(), userId, 'MANAGER')

      expect(updated?.id).to.equal(teamId())
      expect(updated?.acl.get(userId)).to.deep.equal({
        role: 'MANAGER',
        permissions: [ 'read', 'update' ]
      })
      expect((await storedAcl())[userId]).to.equal('MANAGER')
    })

    it('changes the role of a user already in the acl', async function() {
      const userId = new mongoose.Types.ObjectId().toHexString()
      await repository.setAclRole(teamId(), userId, 'GUEST')

      const updated = await repository.setAclRole(teamId(), userId, 'OWNER')

      expect(updated?.acl.get(userId)?.role).to.equal('OWNER')
      expect((await storedAcl())[userId]).to.equal('OWNER')
    })

    it('removes a user from the team acl', async function() {
      const keep = new mongoose.Types.ObjectId().toHexString()
      const remove = new mongoose.Types.ObjectId().toHexString()
      await repository.setAclRole(teamId(), keep, 'OWNER')
      await repository.setAclRole(teamId(), remove, 'GUEST')

      const updated = await repository.removeAclUser(teamId(), remove)

      expect(updated?.acl.has(keep)).to.be.true
      expect(updated?.acl.has(remove)).to.be.false
      expect(await storedAcl()).not.to.have.property(remove)
    })

    it('returns null if the team does not exist', async function() {
      const missing = new mongoose.Types.ObjectId().toHexString()
      const userId = new mongoose.Types.ObjectId().toHexString()

      expect(await repository.setAclRole(missing, userId, 'GUEST')).to.be.null
      expect(await repository.removeAclUser(missing, userId)).to.be.null
    })
  })
})
