"use strict";

const request = require('supertest')
  , sinon = require('sinon')
  , { expect } = require('chai')
  , mongoose = require('mongoose')
  , createToken = require('../mockToken')
  , TokenModel = require('../../lib/models/token')
  , SecurePropertyAppender = require('../../lib/security/utilities/secure-property-appender')
  , AuthenticationConfiguration = require('../../lib/models/authenticationconfiguration')
  , { installLocalIdpService } = require('../local-idp/local-idp.mock.test');

require('../../lib/models/user');
const UserModel = mongoose.model('User');

require('sinon-mongoose');

describe("user delete tests", function () {

  let app;
  let localIdp;

  beforeEach(function () {
    localIdp = installLocalIdpService();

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

  const userId = new mongoose.Types.ObjectId();
  function mockTokenWithPermission(permission) {
    sinon.mock(TokenModel)
      .expects('getToken')
      .withArgs('12345')
      .yields(null, createToken(userId, [permission]));
  }

  function mockUserById(id) {
    const mockUser = new UserModel({
      _id: id,
      username: 'test',
      displayName: 'test',
      active: true
    });
    sinon.mock(UserModel)
      .expects('findById')
      .chain('populate', 'roleId')
      .chain('populate', 'authentication')
      .resolves(mockUser);
    return mockUser;
  }

  it('should delete user by id', function (done) {
    mockTokenWithPermission('DELETE_USER');

    const id = new mongoose.Types.ObjectId();
    const mockUser = mockUserById(id);

    sinon.mock(mockUser)
      .expects('deleteOne')
      .resolves(mockUser);

    request(app)
      .delete('/api/users/' + id.toString())
      .set('Accept', 'application/json')
      .set('Authorization', 'Bearer 12345')
      .expect(204)
      .end(done);
  });

  it('deletes the local account with the username of a user without authentication', async function () {
    mockTokenWithPermission('DELETE_USER');

    await localIdp.service.createAccount({ username: 'test', password: 'password' });
    const id = new mongoose.Types.ObjectId();
    const mockUser = mockUserById(id);
    const deleteUser = sinon.mock(mockUser)
      .expects('deleteOne')
      .resolves(mockUser);

    await request(app)
      .delete('/api/users/' + id.toString())
      .set('Accept', 'application/json')
      .set('Authorization', 'Bearer 12345')
      .expect(204);

    deleteUser.verify();
    expect(localIdp.repo.accounts.has('test')).to.be.false;
  });

  it('does not delete the user when deleting the local account fails', async function () {
    mockTokenWithPermission('DELETE_USER');

    await localIdp.service.createAccount({ username: 'test', password: 'password' });
    sinon.stub(localIdp.repo, 'deleteLocalAccount').rejects(new Error('database is down'));
    const id = new mongoose.Types.ObjectId();
    const mockUser = mockUserById(id);
    const deleteUser = sinon.mock(mockUser)
      .expects('deleteOne')
      .never();

    await request(app)
      .delete('/api/users/' + id.toString())
      .set('Accept', 'application/json')
      .set('Authorization', 'Bearer 12345')
      .expect(500);

    deleteUser.verify();
    expect(localIdp.repo.accounts.has('test')).to.be.true;
  });

});
