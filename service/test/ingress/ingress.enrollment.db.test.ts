import { expect } from 'chai'
import express from 'express'
import mongoose from 'mongoose'
import assert from 'node:assert'
import sinon from 'sinon'
import supertest from 'supertest'
import { WebAppRequestFactory } from '../../lib/adapters/adapters.controllers.web'
import { MongooseRoleRepository, RoleModel } from '../../lib/adapters/roles/adapters.roles.db.mongoose'
import { MongooseUserRepository, UserDocument } from '../../lib/adapters/users/adapters.users.db.mongoose'
import { MageEventId } from '../../lib/entities/events/entities.events'
import { TeamId } from '../../lib/entities/teams/entities.teams'
import { UserId } from '../../lib/entities/users/entities.users'
import {
  LegacyAuthenticationConfigurationModel, LegacyAuthenticationModel, MongooseAuthenticationBindingRepository,
  MongooseIdentityProviderRepository
} from '../../lib/ingress/ingress.adapters.db.mongoose'
import { EnrollmentRoutes } from '../../lib/ingress/ingress.enrollment.adapters.controllers.web'
import { createEnrollLocalUserByProxyOperation } from '../../lib/ingress/ingress.enrollment.app.impl'
import { createEnrollmentService } from '../../lib/ingress/ingress.services.impl'
import { createLocalIdpModels, LocalIdpAccountModel, MongooseLocalIdpRepository } from '../../lib/local-idp/local-idp.adapters.db.mongoose'
import { MageLocalIdentityProviderService } from '../../lib/local-idp/local-idp.services.api'
import { createLocalIdentityProviderService } from '../../lib/local-idp/local-idp.services.impl'
import * as LegacyAuthentication from '../../lib/models/authentication'
import * as LegacyAuthenticationConfiguration from '../../lib/models/authenticationconfiguration'
import * as LegacyUser from '../../lib/models/user'
import { mongoTestAfterAllHook, mongoTestBeforeAllHook, MongoTestContext } from '../mongo.test'

describe('user enrollment with a database', function() {

  const rootPath = '/test/users'
  const teamId = new mongoose.Types.ObjectId().toHexString()
  const eventId = 3

  let idpModel: LegacyAuthenticationConfigurationModel
  let authModel: LegacyAuthenticationModel
  let userModel: mongoose.Model<UserDocument>
  let roleModel: RoleModel
  let localAccountModel: LocalIdpAccountModel
  let userRepo: MongooseUserRepository
  let bindingRepo: MongooseAuthenticationBindingRepository
  let localIdpService: MageLocalIdentityProviderService
  let client: supertest.SuperTest<supertest.Test>
  let teamAssignments: [UserId, TeamId][]
  let eventAssignments: [UserId, MageEventId][]
  let idpId: string
  let roleId: string

  before(mongoTestBeforeAllHook())

  before(async function() {
    const { conn } = this.mongo as MongoTestContext
    // the legacy modules register models on the default connection, so register the schemas on the test connection
    idpModel = conn.model(LegacyAuthenticationConfiguration.Model.modelName, LegacyAuthenticationConfiguration.Model.schema) as LegacyAuthenticationConfigurationModel
    authModel = conn.model(LegacyAuthentication.Model.modelName, LegacyAuthentication.Model.schema) as LegacyAuthenticationModel
    userModel = conn.model<UserDocument>(LegacyUser.Model.modelName, LegacyUser.Model.schema)
    roleModel = RoleModel(conn)
    const localIdpModels = createLocalIdpModels(conn)
    localAccountModel = localIdpModels.account
    // build the unique username indexes before any test relies on them
    await Promise.all([ userModel.init(), localAccountModel.init() ])
    userRepo = new MongooseUserRepository(userModel)
    bindingRepo = new MongooseAuthenticationBindingRepository(authModel)
    localIdpService = createLocalIdentityProviderService(new MongooseLocalIdpRepository(localIdpModels.securityPolicy, localAccountModel))
    const enrollmentService = createEnrollmentService(
      userRepo,
      new MongooseRoleRepository(roleModel),
      new MongooseIdentityProviderRepository(idpModel),
      bindingRepo,
      async (userId, eventId) => !!eventAssignments.push([ userId, eventId ]),
      async (userId, teamId) => !!teamAssignments.push([ userId, teamId ]),
      // the legacy middleware that removes user references uses the default connection, so only delete the document
      async userId => userModel.deleteOne({ _id: userId }),
    )
    const enrollLocalUserByProxy = createEnrollLocalUserByProxyOperation(localIdpService, enrollmentService, {
      ensureCreateUserPermission: async () => null,
      ensureReadUsersPermission: async () => null,
    })
    const createAppRequest = ((_req: express.Request, params: object) => ({
      ...params,
      context: { requestToken: Symbol(), requestingPrincipal: () => 'admin', locale: () => null }
    })) as WebAppRequestFactory
    client = supertest(express().use(rootPath, EnrollmentRoutes({ enrollLocalUserByProxy }, createAppRequest)))
  })

  beforeEach(async function() {
    teamAssignments = []
    eventAssignments = []
    const role = await roleModel.create({ name: 'CASHIER', permissions: [ 'READ_USER' ] })
    roleId = role._id.toHexString()
    const idp = await idpModel.create({
      name: 'local',
      type: 'local',
      title: 'Local',
      settings: {},
      userEnrollmentPolicy: {
        // enrollment by an admin overrides this
        accountApprovalRequired: true,
        assignRole: new mongoose.Types.ObjectId(),
        assignToTeams: [ teamId ],
        assignToEvents: [ eventId ],
      }
    })
    idpId = String(idp._id)
  })

  afterEach(async function() {
    sinon.restore()
    await Promise.all([ idpModel, authModel, userModel, roleModel, localAccountModel ].map(x => (x as mongoose.Model<any>).deleteMany({})))
  })

  after(mongoTestAfterAllHook())

  // the default password policy requires 14 letters
  const password = 'krabby patty secret formula'

  it('creates a user that can authenticate with the local identity provider', async function() {

    const res = await client.post(rootPath).send({ username: 'Squidward', displayName: 'Squidward Tentacles', password, roleId })

    expect(res.status).to.equal(200)
    // load the user the way legacy sign-in does
    const user: any = await userModel.findOne({ username: 'squidward' })
      .populate('roleId')
      .populate({ path: 'authentication', populate: { path: 'idpId' } })
    assert(user)
    expect(user.active).to.be.true
    expect(user.enabled).to.be.true
    expect(user.roleId.name).to.equal('CASHIER')
    expect(user.toJSON().authentication.type).to.equal('local')
    expect(user.authentication.authenticationConfiguration.id).to.equal(idpId)
    expect(user.authentication.authenticationConfiguration.enabled).to.be.true
    const authenticated = await localIdpService.authenticate({ username: user.username, password })
    assert(authenticated?.authenticated)
    expect(user.authentication.idpAccountId).to.equal(authenticated.authenticated.id)
    expect(res.body).to.deep.include({ id: user.id, username: 'squidward', displayName: 'Squidward Tentacles' })
    expect(res.body.role.id).to.equal(roleId)
    // the authentication binding does not identify the legacy authentication document
    expect(res.body.authentication).not.to.have.property('id')
    expect(teamAssignments).to.deep.equal([ [ user.id, teamId ] ])
    expect(eventAssignments).to.deep.equal([ [ user.id, eventId ] ])
  })

  it('responds 409 for a duplicate username without changing the existing user', async function() {

    const first = await client.post(rootPath).send({ username: 'squidward', password, roleId })
    const second = await client.post(rootPath).send({ username: 'SQUIDWARD', displayName: 'Imposter', password, roleId })

    expect(first.status).to.equal(200)
    expect(second.status).to.equal(409)
    expect(await userModel.countDocuments()).to.equal(1)
    expect(await authModel.countDocuments()).to.equal(1)
    expect((await userRepo.findById(first.body.id))?.displayName).to.equal('squidward')
  })

  it('responds 404 and allows retrying the username when the role does not exist', async function() {

    const res = await client.post(rootPath).send({ username: 'squidward', password, roleId: new mongoose.Types.ObjectId().toHexString() })

    expect(res.status).to.equal(404)
    expect(await userModel.countDocuments()).to.equal(0)
    expect(await authModel.countDocuments()).to.equal(0)
    expect(await localAccountModel.countDocuments()).to.equal(0)

    const retry = await client.post(rootPath).send({ username: 'squidward', password, roleId })

    expect(retry.status).to.equal(200)
  })

  it('removes the local account but not the existing user when a user without a local account has the username', async function() {

    const existing = await userModel.create({ username: 'squidward', displayName: 'Existing', active: true, enabled: true, roleId })

    const res = await client.post(rootPath).send({ username: 'squidward', password, roleId })

    expect(res.status).to.equal(409)
    expect(await localAccountModel.countDocuments()).to.equal(0)
    expect((await userRepo.findById(existing.id))?.displayName).to.equal('Existing')
  })

  for (const [ failure, stubFailure ] of [
    [ 'returns an error', (stub: sinon.SinonStub) => stub.resolves(new Error('binding failed')) ],
    [ 'throws', (stub: sinon.SinonStub) => stub.rejects(new Error('binding failed')) ],
  ] as [string, (stub: sinon.SinonStub) => unknown][]) {
    it(`responds 500 and removes the new user and local account when saving the binding ${failure}`, async function() {

      stubFailure(sinon.stub(bindingRepo, 'saveBindingIdentity'))

      const res = await client.post(rootPath).send({ username: 'squidward', password, roleId })

      expect(res.status).to.equal(500)
      expect(await userModel.countDocuments()).to.equal(0)
      expect(await authModel.countDocuments()).to.equal(0)
      expect(await localAccountModel.countDocuments()).to.equal(0)
      expect(teamAssignments).to.be.empty
    })
  }

  it('reads a user that has no binding', async function() {

    const user = await userModel.create({ username: 'unbound', displayName: 'Unbound', active: true, enabled: true, roleId })

    expect(await userRepo.findById(user.id)).to.include({ id: user.id, username: 'unbound' })
  })
})
