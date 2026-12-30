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
  , LocalStrategy = require('../../lib/authentication/local')
  , { installLocalIdpService } = require('../local-idp/local-idp.mock.test');

describe('authentication configuration routes', function () {

  let app;
  let configs;
  let localIdp;

  const laxLegacySecuritySettings = Object.freeze({
    passwordPolicy: { customizeHelpText: false },
    accountLock: { enabled: false, threshold: 5, interval: 120, max: 3 },
  });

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
    localIdp = installLocalIdpService();
    // load the app before stubbing the local strategy. the app module is cached and shared with other tests, so it must
    // initialize with the real local strategy and routes.
    app = require('../../lib/express').app;
    sinon.stub(LocalStrategy, 'initialize');
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('GET', function () {

    it('maps the enrollment policies to legacy settings', async function () {

      mockTokenWithPermission('READ_AUTH_CONFIG');
      const local = newConfig({
        name: 'local',
        type: 'local',
        title: 'Local',
        settings: {},
        deviceEnrollmentPolicy: { deviceApprovalRequired: false },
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
      expect(localJson).to.not.have.property('deviceEnrollmentPolicy');
      expect(localJson.settings).to.deep.equal({
        devicesReqAdmin: { enabled: false },
        usersReqAdmin: { enabled: false },
        newUserTeams: [ teamId.toHexString() ],
        newUserEvents: [ 3, 5 ],
        ...laxLegacySecuritySettings,
      });
      expect(googleJson).to.not.have.property('userEnrollmentPolicy');
      expect(googleJson).to.not.have.property('deviceEnrollmentPolicy');
      expect(googleJson.settings).to.deep.equal({
        clientID: 'abc123',
        usersReqAdmin: { enabled: true },
        devicesReqAdmin: { enabled: true },
        newUserTeams: [],
        newUserEvents: [],
      });
    });

    it('maps the local identity provider security policy to legacy local settings', async function () {

      mockTokenWithPermission('READ_AUTH_CONFIG');
      await localIdp.service.saveSecurityPolicy({
        passwordRequirements: { passwordMinLengthEnabled: true, passwordMinLength: 12, customizeHelpText: true, helpText: 'be long' },
        accountLock: { enabled: true, lockAfterInvalidLoginCount: 4, lockDurationSeconds: 300, disableAfterLockCount: 2 },
      });
      configs.push(newConfig({
        name: 'local',
        type: 'local',
        settings: {
          passwordPolicy: { passwordMinLength: 99, customizeHelpText: false },
          accountLock: { enabled: false },
        },
      }));

      const res = await request(app)
        .get('/api/authentication/configuration/')
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .expect(200);

      const [ localJson ] = res.body;
      expect(localJson.settings.passwordPolicy).to.deep.equal({
        passwordMinLengthEnabled: true,
        passwordMinLength: 12,
        customizeHelpText: true,
        helpText: 'be long',
      });
      expect(localJson.settings.accountLock).to.deep.equal({ enabled: true, threshold: 4, interval: 300, max: 2 });
    });

    it('maps disabled custom help text to legacy local settings with the help text', async function () {

      mockTokenWithPermission('READ_AUTH_CONFIG');
      await localIdp.service.saveSecurityPolicy({
        passwordRequirements: { customizeHelpText: false, helpText: 'be long' },
        accountLock: { enabled: false, lockAfterInvalidLoginCount: 4, lockDurationSeconds: 300, disableAfterLockCount: 2 },
      });
      configs.push(newConfig({ name: 'local', type: 'local', settings: {} }));

      const res = await request(app)
        .get('/api/authentication/configuration/')
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .expect(200);

      const [ localJson ] = res.body;
      expect(localJson.settings.passwordPolicy).to.deep.equal({ customizeHelpText: false, helpText: 'be long' });
    });
  });

  describe('PUT', function () {

    it('maps legacy settings to enrollment policy fields without replacing the assigned role', async function () {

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
        settings: {},
        userEnrollmentPolicy: {
          accountApprovalRequired: false,
          assignRole: roleId,
          assignToTeams: [ teamId ],
          assignToEvents: [ 2 ],
        },
        deviceEnrollmentPolicy: { deviceApprovalRequired: false },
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
      expect(updateConfig.settings).to.deep.equal({});
      expect(updateConfig).to.not.have.property('userEnrollmentPolicy');
      expect(updateConfig.deviceEnrollmentPolicy).to.deep.equal({ deviceApprovalRequired: false });
      expect(updateConfig).to.include({ 'userEnrollmentPolicy.accountApprovalRequired': false });
      expect(updateConfig['userEnrollmentPolicy.assignToTeams']).to.deep.equal([ teamId.toHexString() ]);
      expect(updateConfig['userEnrollmentPolicy.assignToEvents']).to.deep.equal([ 2 ]);
      expect(Object.keys(updateConfig).filter(x => x.startsWith('userEnrollmentPolicy.')).sort()).to.deep.equal([
        'userEnrollmentPolicy.accountApprovalRequired',
        'userEnrollmentPolicy.assignToEvents',
        'userEnrollmentPolicy.assignToTeams',
      ]);
      expect(res.body).to.not.have.property('userEnrollmentPolicy');
      expect(res.body).to.not.have.property('deviceEnrollmentPolicy');
      expect(res.body.settings).to.deep.equal({
        devicesReqAdmin: { enabled: false },
        usersReqAdmin: { enabled: false },
        newUserTeams: [ teamId.toHexString() ],
        newUserEvents: [ 2 ],
        ...laxLegacySecuritySettings,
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
      expect(updateConfig.deviceEnrollmentPolicy).to.deep.equal({ deviceApprovalRequired: true });
    });

    it('requires device approval unless the legacy device approval setting is explicitly disabled', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      const existing = newConfig({ name: 'local', type: 'local', settings: {} });
      configs.push(existing);
      const update = sinon.stub(AuthenticationConfiguration, 'update').resolves(existing);

      const putDevicesReqAdmin = devicesReqAdmin => request(app)
        .put(`/api/authentication/configuration/${existing._id}`)
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .send({ _id: existing._id.toHexString(), name: 'local', type: 'local', enabled: 'true', settings: { devicesReqAdmin } })
        .expect(200);

      await putDevicesReqAdmin({});
      await putDevicesReqAdmin({ enabled: 'false' });
      await putDevicesReqAdmin({ enabled: false });

      expect(update.getCalls().map(x => x.args[1].deviceEnrollmentPolicy)).to.deep.equal([
        { deviceApprovalRequired: true },
        { deviceApprovalRequired: true },
        { deviceApprovalRequired: false },
      ]);
    });

    describe('local security policy', function () {

      let existing;
      let update;

      beforeEach(function () {
        mockTokenWithPermission('UPDATE_AUTH_CONFIG');
        existing = newConfig({ name: 'local', type: 'local', settings: {} });
        configs.push(existing);
        update = sinon.stub(AuthenticationConfiguration, 'update').callsFake((id, config) => Promise.resolve(newConfig({ ...config, _id: existing._id })));
      });

      function putLocalSettings(settings) {
        return request(app)
          .put(`/api/authentication/configuration/${existing._id}`)
          .set('Accept', 'application/json')
          .set('Authorization', 'Bearer 12345')
          .send({ _id: existing._id.toHexString(), name: 'local', type: 'local', enabled: 'true', settings });
      }

      it('saves legacy password policy and account lock settings to the local identity provider', async function () {

        const res = await putLocalSettings({
          devicesReqAdmin: { enabled: true },
          passwordPolicy: {
            minCharsEnabled: true,
            minChars: 3,
            passwordHistoryCountEnabled: true,
            passwordHistoryCount: 4,
            customizeHelpText: true,
            helpText: ' be complex ',
            helpTextTemplate: { minChars: 'have # letters' },
          },
          accountLock: { enabled: true, threshold: '6', interval: 600, max: 4 },
        }).expect(200);

        expect(await localIdp.service.readSecurityPolicy()).to.deep.include({
          passwordRequirements: {
            minCharsEnabled: true,
            minChars: 3,
            passwordHistoryCountEnabled: true,
            passwordHistoryCount: 4,
            customizeHelpText: true,
            helpText: 'be complex',
          }
        });
        const { accountLock } = await localIdp.service.readSecurityPolicy();
        expect({ ...accountLock }).to.deep.equal({ enabled: true, lockAfterInvalidLoginCount: 6, lockDurationSeconds: 600, disableAfterLockCount: 4 });
        expect(update.firstCall.args[1].settings).to.deep.equal({});
        expect(update.firstCall.args[1].deviceEnrollmentPolicy).to.deep.equal({ deviceApprovalRequired: true });
        expect(res.body.settings.devicesReqAdmin).to.deep.equal({ enabled: true });
        expect(res.body.settings.passwordPolicy).to.deep.equal({
          minCharsEnabled: true,
          minChars: 3,
          passwordHistoryCountEnabled: true,
          passwordHistoryCount: 4,
          customizeHelpText: true,
          helpText: 'be complex',
        });
        expect(res.body.settings.accountLock).to.deep.equal({ enabled: true, threshold: 6, interval: 600, max: 4 });
      });

      it('retains the help text when custom help text is disabled', async function () {

        await putLocalSettings({ passwordPolicy: { customizeHelpText: false, helpText: ' retained ' } }).expect(200);

        expect((await localIdp.service.readSecurityPolicy()).passwordRequirements).to.deep.equal({ customizeHelpText: false, helpText: 'retained' });
      });

      it('retains current account lock values that the legacy settings omit', async function () {

        await localIdp.service.saveSecurityPolicy({
          passwordRequirements: { minCharsEnabled: true, minChars: 8 },
          accountLock: { enabled: true, lockAfterInvalidLoginCount: 4, lockDurationSeconds: 300, disableAfterLockCount: 2 },
        });

        await putLocalSettings({ accountLock: { enabled: false } }).expect(200);

        const policy = await localIdp.service.readSecurityPolicy();
        expect(policy.passwordRequirements).to.deep.equal({ minCharsEnabled: true, minChars: 8 });
        expect({ ...policy.accountLock }).to.deep.equal({ enabled: false, lockAfterInvalidLoginCount: 4, lockDurationSeconds: 300, disableAfterLockCount: 2 });
      });

      it('fails without saving when the account lock settings are invalid', async function () {

        const before = await localIdp.service.readSecurityPolicy();

        const res = await putLocalSettings({
          passwordPolicy: { minCharsEnabled: true, minChars: 10 },
          accountLock: { enabled: true, threshold: 0, interval: 'soon', max: 2 },
        }).expect(400);

        expect(res.text).to.equal('Invalid account lock settings: threshold, interval must be positive integers');
        expect(await localIdp.service.readSecurityPolicy()).to.deep.equal(before);
        expect(update.called).to.be.false;
      });

      it('does not save a security policy for other configurations', async function () {

        sinon.stub(require('../../lib/authentication/openidconnect'), 'initialize');
        const saveSecurityPolicy = sinon.spy(localIdp.repo, 'saveSecurityPolicy');
        const google = newConfig({ name: 'google', type: 'openidconnect', settings: {} });
        configs.push(google);
        update.callsFake((id, config) => Promise.resolve(newConfig({ ...config, _id: google._id })));

        const res = await request(app)
          .put(`/api/authentication/configuration/${google._id}`)
          .set('Accept', 'application/json')
          .set('Authorization', 'Bearer 12345')
          .send({ _id: google._id.toHexString(), name: 'google', type: 'openidconnect', enabled: 'true', settings: { accountLock: { enabled: true } } })
          .expect(200);

        expect(saveSecurityPolicy.called).to.be.false;
        expect(update.firstCall.args[1].settings).to.deep.equal({ accountLock: { enabled: true } });
        expect(res.body.settings).to.not.have.property('passwordPolicy');
      });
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
        devicesReqAdmin: { enabled: false },
        usersReqAdmin: { enabled: false },
        newUserTeams: [ teamId.toHexString() ],
        newUserEvents: [ 4 ],
      }
    };

    it('maps legacy settings to the enrollment policies and assigns the default role', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      sinon.stub(Role, 'getRole').withArgs('USER_ROLE').yields(null, { id: roleId.toHexString(), name: 'USER_ROLE', permissions: [] });
      const create = stubCreate();

      const res = await request(app)
        .post('/api/authentication/configuration/')
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .send(postBody)
        .expect(200);

      expect(create.calledOnce).to.be.true;
      const createConfig = create.firstCall.args[0];
      expect(createConfig.settings).to.deep.equal({});
      expect(createConfig.deviceEnrollmentPolicy).to.deep.equal({ deviceApprovalRequired: false });
      expect(createConfig.userEnrollmentPolicy).to.deep.equal({
        accountApprovalRequired: false,
        assignRole: roleId.toHexString(),
        assignToTeams: [ teamId.toHexString() ],
        assignToEvents: [ 4 ],
      });
      expect(res.body).to.not.have.property('userEnrollmentPolicy');
      expect(res.body).to.not.have.property('deviceEnrollmentPolicy');
      expect(res.body.settings).to.deep.equal({
        devicesReqAdmin: { enabled: false },
        usersReqAdmin: { enabled: false },
        newUserTeams: [ teamId.toHexString() ],
        newUserEvents: [ 4 ],
        ...laxLegacySecuritySettings,
      });
    });

    it('fails when the default role does not exist', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      sinon.stub(Role, 'getRole').withArgs('USER_ROLE').yields(null, null);
      const create = stubCreate();

      await request(app)
        .post('/api/authentication/configuration/')
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .send(postBody)
        .expect(500);

      expect(create).not.to.have.been.called;
    });

    it('stops without saving anything after responding that the default role does not exist', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      sinon.stub(Role, 'getRole').withArgs('USER_ROLE').yields(null, null);
      const create = stubCreate();
      const policyBefore = await localIdp.service.readSecurityPolicy();

      await request(app)
        .post('/api/authentication/configuration/')
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .send({
          ...postBody,
          settings: { ...postBody.settings, clientSecret: 'secret', passwordPolicy: { numbersEnabled: true, numbers: 2 } }
        })
        .expect(500)
        .expect(res => {
          expect(res.body.message).to.match(/failed to locate default role/);
        });

      expect(create).not.to.have.been.called;
      expect(SecretStoreService.prototype.write).not.to.have.been.called;
      expect(await localIdp.service.readSecurityPolicy()).to.deep.equal(policyBefore);
    });

    it('saves the legacy local security settings to the local identity provider', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      sinon.stub(Role, 'getRole').withArgs('USER_ROLE').yields(null, { id: roleId.toHexString(), name: 'USER_ROLE', permissions: [] });
      const create = stubCreate();

      await request(app)
        .post('/api/authentication/configuration/')
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .send({ ...postBody, settings: { ...postBody.settings, passwordPolicy: { numbersEnabled: true, numbers: 2 } } })
        .expect(200);

      expect((await localIdp.service.readSecurityPolicy()).passwordRequirements).to.deep.equal({ numbersEnabled: true, numbers: 2, customizeHelpText: false });
      expect(create.firstCall.args[0].settings).to.deep.equal({});
    });

    it('fails without creating the configuration when the legacy account lock settings are invalid', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      sinon.stub(Role, 'getRole').withArgs('USER_ROLE').yields(null, { id: roleId.toHexString(), name: 'USER_ROLE', permissions: [] });
      const create = stubCreate();

      await request(app)
        .post('/api/authentication/configuration/')
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .send({ ...postBody, settings: { ...postBody.settings, accountLock: { enabled: true, max: -1 } } })
        .expect(400);

      expect(create.called).to.be.false;
    });
  });

  describe('DELETE', function () {

    it('maps the enrollment policies of the deleted configuration to legacy settings', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      const deleted = newConfig({
        name: 'google',
        type: 'openidconnect',
        settings: { clientID: 'abc123' },
        userEnrollmentPolicy: { accountApprovalRequired: false, assignRole: roleId, assignToTeams: [ teamId ], assignToEvents: [ 1 ] },
        deviceEnrollmentPolicy: { deviceApprovalRequired: false },
      });
      configs.push(deleted, newConfig({ name: 'local', type: 'local', settings: {} }));
      sinon.stub(AuthenticationConfiguration, 'getById').resolves(deleted);
      sinon.stub(AuthenticationConfiguration, 'remove').resolves(deleted);
      sinon.stub(Authentication, 'countAuthenticationsByAuthConfigId').withArgs(deleted._id).resolves(0);

      const res = await request(app)
        .delete(`/api/authentication/configuration/${deleted._id}`)
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345')
        .expect(200);

      expect(res.body).to.not.have.property('userEnrollmentPolicy');
      expect(res.body.settings).to.deep.equal({
        clientID: 'abc123',
        usersReqAdmin: { enabled: false },
        devicesReqAdmin: { enabled: false },
        newUserTeams: [ teamId.toHexString() ],
        newUserEvents: [ 1 ],
      });
    });

    function deleteConfig(id) {
      return request(app)
        .delete(`/api/authentication/configuration/${id}`)
        .set('Accept', 'application/json')
        .set('Authorization', 'Bearer 12345');
    }

    it('refuses to delete a configuration that users authenticate with', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      const google = newConfig({ name: 'google', title: 'Google', type: 'openidconnect', settings: {} });
      configs.push(google, newConfig({ name: 'local', type: 'local', settings: {} }));
      sinon.stub(AuthenticationConfiguration, 'getById').resolves(google);
      sinon.stub(Authentication, 'countAuthenticationsByAuthConfigId').withArgs(google._id).resolves(2);
      const remove = sinon.stub(AuthenticationConfiguration, 'remove');
      const updateAuthentication = sinon.stub(Authentication, 'updateAuthentication');

      const res = await deleteConfig(google._id).expect(409);

      expect(res.text).to.equal('Cannot delete Google because 2 users authenticate with it. Disable it instead.');
      sinon.assert.notCalled(remove);
      sinon.assert.notCalled(updateAuthentication);
    });

    it('refuses to delete the local configuration', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      const local = newConfig({ name: 'local', type: 'local', settings: {} });
      configs.push(local, newConfig({ name: 'google', type: 'openidconnect', settings: {} }));
      sinon.stub(AuthenticationConfiguration, 'getById').resolves(local);
      const remove = sinon.stub(AuthenticationConfiguration, 'remove');

      await deleteConfig(local._id).expect(403);

      sinon.assert.notCalled(remove);
    });

    it('responds 404 when the configuration does not exist', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      sinon.stub(AuthenticationConfiguration, 'getById').resolves(null);

      await deleteConfig(new mongoose.Types.ObjectId()).expect(404);
    });

    it('allows another request after a failure', async function () {

      mockTokenWithPermission('UPDATE_AUTH_CONFIG');
      sinon.stub(AuthenticationConfiguration, 'getById')
        .onFirstCall().rejects(new Error('database error'))
        .onSecondCall().resolves(null);

      await deleteConfig(new mongoose.Types.ObjectId()).expect(500);
      await deleteConfig(new mongoose.Types.ObjectId()).expect(404);
    });
  });
});
