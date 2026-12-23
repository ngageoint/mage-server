"use strict";

const request = require('supertest')
  , sinon = require('sinon')
  , chai = require('chai')
  , mongoose = require('mongoose')
  , Authentication = require('../../lib/models/authentication')
  , AuthenticationConfiguration = require('../../lib/models/authenticationconfiguration')
  , SecurePropertyAppender = require('../../lib/security/utilities/secure-property-appender')
  , { installLocalIdpService } = require('../local-idp/local-idp.mock.test');

const expect = chai.expect;

const UserOperations = require('../../lib/models/user');
const UserModel = mongoose.model('User');

describe("device provision tests", function () {

  let app;

  beforeEach(async () => {
    const configs = [];
    const config = {
      name: 'local',
      type: 'local'
    };
    configs.push(config);

    sinon.mock(AuthenticationConfiguration)
      .expects('getAllConfigurations')
      .resolves(configs);

    sinon.mock(SecurePropertyAppender)
      .expects('appendToConfig')
      .resolves(config);

    app = require('../../lib/express').app;
  });

  afterEach(function () {
    sinon.restore();
  });

  it("test authenticate", async function () {
    const userId = new mongoose.Types.ObjectId();
    const mockUser = new UserModel({
      _id: userId,
      username: 'test',
      displayName: 'test',
      active: true,
      enabled: true,
      roleId: new mongoose.Types.ObjectId(),
      authentication: new Authentication.Model({
        _id: new mongoose.Types.ObjectId(),
        type: 'local',
        idpId: new AuthenticationConfiguration.Model({
          _id: new mongoose.Types.ObjectId(),
          type: 'local',
          name: 'local',
          settings: {}
        })
      })
    });

    sinon.mock(AuthenticationConfiguration)
      .expects('getConfiguration')
      .resolves(mockUser.authentication.authenticationConfiguration);

    sinon.mock(UserOperations)
      .expects('getUserByUsername')
      .yields(null, mockUser);

    const { service: localIdpService } = installLocalIdpService();
    await localIdpService.createAccount({ username: 'test', password: 'test' });

    await request(app)
      .post('/auth/local/signin')
      .send({
        username: 'test',
        password: 'test'
      })
      .expect(200)
      .expect(function (res) {
        expect(res.body.token).to.not.be.null;
      });
  });

  it('fails to sign in and asks to try again when the local account keeps changing concurrently', async function () {
    const userId = new mongoose.Types.ObjectId();
    const mockUser = new UserModel({
      _id: userId,
      username: 'test',
      displayName: 'test',
      active: true,
      enabled: true,
      roleId: new mongoose.Types.ObjectId(),
      authentication: new Authentication.Model({
        _id: new mongoose.Types.ObjectId(),
        type: 'local',
        idpId: new AuthenticationConfiguration.Model({
          _id: new mongoose.Types.ObjectId(),
          type: 'local',
          name: 'local',
          settings: {}
        })
      })
    });

    sinon.mock(UserOperations)
      .expects('getUserByUsername')
      .yields(null, mockUser);

    const { service: localIdpService, repo } = installLocalIdpService();
    await localIdpService.createAccount({ username: 'test', password: 'test' });
    sinon.stub(repo, 'updateLocalAccount').resolves(null);

    await request(app)
      .post('/auth/local/signin')
      .send({
        username: 'test',
        password: 'test'
      })
      .expect(401)
      .expect('Your account changed while signing in.  Please try again.');
  });
});
