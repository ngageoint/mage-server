"use strict";

const request = require('supertest')
  , sinon = require('sinon')
  , { expect } = require('chai')
  , mongoose = require('mongoose')
  , createToken = require('../mockToken')
  , TokenModel = require('../../lib/models/token')
  , Authentication = require('../../lib/models/authentication')
  , AuthenticationConfiguration = require('../../lib/models/authenticationconfiguration')
  , Role = require('../../lib/models/role')
  , SecretStoreService = require('../../lib/security/secret-store-service')
  , SecurePropertyAppender = require('../../lib/security/utilities/secure-property-appender')
  , LocalStrategy = require('../../lib/authentication/local');

describe('authentication configuration routes', function () {

  let app;
  let configs;

  const userId = new mongoose.Types.ObjectId();
  const roleId = new mongoose.Types.ObjectId();
  const teamId = new mongoose.Types.ObjectId();

  function mockTokenWithPermission(permission) {
    sinon.stub(TokenModel, 'getToken')
      .withArgs('12345')
      .yields(null, createToken(userId, [ permission ]));
  }

  function newConfig(attrs) {
    return new AuthenticationConfiguration.Model({
      _id: new mongoose.Types.ObjectId(),
      enabled: true,
      ...attrs
    });
  }

  beforeEach(function () {
    configs = [];
    sinon.stub(AuthenticationConfiguration, 'getAllConfigurations').callsFake(() => Promise.resolve(configs));
    sinon.stub(SecurePropertyAppender, 'appendToConfig').callsFake(config => Promise.resolve(config));
    sinon.stub(SecretStoreService.prototype, 'read').resolves({});
    sinon.stub(SecretStoreService.prototype, 'write').resolves({});
    sinon.stub(SecretStoreService.prototype, 'delete').resolves({});
    sinon.stub(LocalStrategy, 'initialize');
    app = require('../../lib/express').app;
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('GET', function () {

    it('maps the user enrollment policy to legacy settings', async function () {

      mockTokenWithPermission('READ_AUTH_CONFIG');
      const local = newConfig({
        name: 'local',
        type: 'local',
        title: 'Local',
        settings: { devicesReqAdmin: { enabled: true } },
        userEnrollmentPolicy: {
          accountApprovalRequired: false,
          assignRole: roleId,
          assignToTeams: [ teamId ],
          assignToEvents: [ 3, 5 ],
        }
      });
      const google = newConfig({
        name: 'google',
        type: 'openidconnect',
        title: 'Google',
        settings: { clientID: 'abc123' },
        userEnrollmentPolicy: { accountApprovalRequired: true, assignRole: roleId },
      });
      configs.push(local, google);

      const res = await request(app)
        .get('/api/authentication/configuration/')
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .expect(200);

      expect(res.body).to.have.length(2);
      const [ localJson, googleJson ] = res.body;
      expect(localJson).to.not.have.property('userEnrollmentPolicy');
      expect(localJson.settings).to.deep.equal({
        devicesReqAdmin: { enabled: true },
        usersReqAdmin: { enabled: false },
        newUserTeams: [ teamId.toHexString() ],
        newUserEvents: [ 3, 5 ],
      });
      expect(googleJson).to.not.have.property('userEnrollmentPolicy');
      expect(googleJson.settings).to.deep.equal({
        clientID: 'abc123',
        usersReqAdmin: { enabled: true },
        newUserTeams: [],
        newUserEvents: [],
      });
    });
  });

  describe('PUT', function () {

    it('maps legacy settings to user enrollment policy fields without replacing the assigned role', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      const existing = newConfig({
        name: 'local',
        type: 'local',
        title: 'Local',
        settings: {},
        userEnrollmentPolicy: { accountApprovalRequired: true, assignRole: roleId },
      });
      configs.push(existing);
      const updated = newConfig({
        _id: existing._id,
        name: 'local',
        type: 'local',
        title: 'Local',
        settings: { devicesReqAdmin: { enabled: false } },
        userEnrollmentPolicy: {
          accountApprovalRequired: false,
          assignRole: roleId,
          assignToTeams: [ teamId ],
          assignToEvents: [ 2 ],
        }
      });
      const update = sinon.stub(AuthenticationConfiguration, 'update').resolves(updated);

      const res = await request(app)
        .put(`/api/authentication/configuration/${existing._id}`)
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .send({
          _id: existing._id.toHexString(),
          name: 'local',
          type: 'local',
          title: 'Local',
          enabled: 'true',
          settings: {
            devicesReqAdmin: { enabled: false },
            usersReqAdmin: { enabled: false },
            newUserTeams: [ teamId.toHexString(), 'not a team id' ],
            newUserEvents: [ 2, 'two' ],
          }
        })
        .expect(200);

      expect(update.calledOnce).to.be.true;
      const [ id, updateConfig ] = update.firstCall.args;
      expect(id).to.equal(existing._id.toHexString());
      expect(updateConfig.settings).to.deep.equal({ devicesReqAdmin: { enabled: false } });
      expect(updateConfig).to.not.have.property('userEnrollmentPolicy');
      expect(updateConfig).to.include({ 'userEnrollmentPolicy.accountApprovalRequired': false });
      expect(updateConfig['userEnrollmentPolicy.assignToTeams']).to.deep.equal([ teamId.toHexString() ]);
      expect(updateConfig['userEnrollmentPolicy.assignToEvents']).to.deep.equal([ 2 ]);
      expect(Object.keys(updateConfig).filter(x => x.startsWith('userEnrollmentPolicy.')).sort()).to.deep.equal([
        'userEnrollmentPolicy.accountApprovalRequired',
        'userEnrollmentPolicy.assignToEvents',
        'userEnrollmentPolicy.assignToTeams',
      ]);
      expect(res.body).to.not.have.property('userEnrollmentPolicy');
      expect(res.body.settings).to.deep.equal({
        devicesReqAdmin: { enabled: false },
        usersReqAdmin: { enabled: false },
        newUserTeams: [ teamId.toHexString() ],
        newUserEvents: [ 2 ],
      });
    });

    it('applies legacy defaults when legacy enrollment settings are absent', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      const existing = newConfig({ name: 'local', type: 'local', settings: {} });
      configs.push(existing);
      const update = sinon.stub(AuthenticationConfiguration, 'update').resolves(existing);

      await request(app)
        .put(`/api/authentication/configuration/${existing._id}`)
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .send({ _id: existing._id.toHexString(), name: 'local', type: 'local', enabled: 'true', settings: {} })
        .expect(200);

      const updateConfig = update.firstCall.args[1];
      expect(updateConfig['userEnrollmentPolicy.accountApprovalRequired']).to.be.true;
      expect(updateConfig['userEnrollmentPolicy.assignToTeams']).to.deep.equal([]);
      expect(updateConfig['userEnrollmentPolicy.assignToEvents']).to.deep.equal([]);
    });
  });

  describe('POST', function () {

    function stubCreate() {
      return sinon.stub(AuthenticationConfiguration, 'create').callsFake(config => Promise.resolve(newConfig(config)));
    }

    const postBody = {
      name: 'local',
      type: 'local',
      title: 'Local',
      enabled: 'true',
      settings: {
        devicesReqAdmin: { enabled: true },
        usersReqAdmin: { enabled: false },
        newUserTeams: [ teamId.toHexString() ],
        newUserEvents: [ 4 ],
      }
    };

    it('maps legacy settings to the user enrollment policy and assigns the default role', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      sinon.stub(Role, 'getRole').withArgs('USER_ROLE').yields(null, { id: roleId.toHexString(), name: 'USER_ROLE', permissions: [] });
      sinon.stub(Authentication, 'getAuthenticationsByType').resolves([]);
      const create = stubCreate();

      const res = await request(app)
        .post('/api/authentication/configuration/')
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .send(postBody)
        .expect(200);

      expect(create.calledOnce).to.be.true;
      const createConfig = create.firstCall.args[0];
      expect(createConfig.settings).to.deep.equal({ devicesReqAdmin: { enabled: true } });
      expect(createConfig.userEnrollmentPolicy).to.deep.equal({
        accountApprovalRequired: false,
        assignRole: roleId.toHexString(),
        assignToTeams: [ teamId.toHexString() ],
        assignToEvents: [ 4 ],
      });
      expect(res.body).to.not.have.property('userEnrollmentPolicy');
      expect(res.body.settings).to.deep.equal({
        devicesReqAdmin: { enabled: true },
        usersReqAdmin: { enabled: false },
        newUserTeams: [ teamId.toHexString() ],
        newUserEvents: [ 4 ],
      });
    });

    it('fails when the default role does not exist', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      sinon.stub(Role, 'getRole').withArgs('USER_ROLE').yields(null, null);
      sinon.stub(Authentication, 'getAuthenticationsByType').resolves([]);
      const create = stubCreate();

      await request(app)
        .post('/api/authentication/configuration/')
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .send(postBody)
        .expect(500);

      expect(create).not.to.have.been.called;
    });
  });

  describe('DELETE', function () {

    it('maps the user enrollment policy of the deleted configuration to legacy settings', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      const deleted = newConfig({
        name: 'google',
        type: 'openidconnect',
        settings: { clientID: 'abc123' },
        userEnrollmentPolicy: { accountApprovalRequired: false, assignRole: roleId, assignToTeams: [ teamId ], assignToEvents: [ 1 ] },
      });
      configs.push(deleted, newConfig({ name: 'local', type: 'local', settings: {} }));
      sinon.stub(AuthenticationConfiguration, 'getById').resolves(deleted);
      sinon.stub(AuthenticationConfiguration, 'remove').resolves(deleted);
      sinon.stub(Authentication, 'getAuthenticationsByAuthConfigId').resolves([]);

      const res = await request(app)
        .delete(`/api/authentication/configuration/${deleted._id}`)
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .expect(200);

      expect(res.body).to.not.have.property('userEnrollmentPolicy');
      expect(res.body.settings).to.deep.equal({
        clientID: 'abc123',
        usersReqAdmin: { enabled: false },
        newUserTeams: [ teamId.toHexString() ],
        newUserEvents: [ 1 ],
      });
    });
  });
});
