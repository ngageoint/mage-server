"use strict";

const sinon = require('sinon')
  , expect = require('chai').expect
  , mongoose = require('mongoose')
  , Authentication = require('../../lib/models/authentication')
  , AuthenticationConfiguration = require('../../lib/models/authenticationconfiguration');

describe("authentication model", function () {

  afterEach(function () {
    sinon.restore();
  });

  describe('local auth model', function () {

    it('does not store a type, which the identity provider stores', function () {

      const authentication = new Authentication.Model({
        type: 'local',
        idpAccountId: new mongoose.Types.ObjectId().toHexString(),
        idpId: new mongoose.Types.ObjectId()
      });

      expect(authentication.toObject()).to.not.have.property('type');
    });

    it('requires the identity provider account id', async function () {

      const authentication = new Authentication.Model({ idpId: new mongoose.Types.ObjectId() });

      const err = await authentication.validate().then(() => null, err => err);

      expect(err).to.be.instanceOf(mongoose.Error.ValidationError);
      expect(err.errors).to.have.property('idpAccountId');
    });

    it('maps the identity provider to the legacy attribute names', function () {

      const idpId = new mongoose.Types.ObjectId();
      const authentication = new Authentication.Model({ idpAccountId: 'account1', idpId });

      const json = authentication.toObject();

      expect(json).to.include({ id: authentication._id, idpAccountId: 'account1', authenticationConfigurationId: idpId });
      expect(json).to.not.have.property('idpId');
      expect(json).to.not.have.property('_id');
    });

    it('maps the populated identity provider to the legacy attribute names', function () {

      const idp = new AuthenticationConfiguration.Model({ _id: new mongoose.Types.ObjectId(), name: 'google', type: 'openidconnect', title: 'Google', settings: {} });
      const authentication = new Authentication.Model({ idpAccountId: 'account1', idpId: idp });

      const json = authentication.toObject();

      expect(json.authenticationConfiguration).to.include({ name: 'google', type: 'openidconnect' });
      expect(json).to.include({ type: 'openidconnect' });
      expect(json).to.not.have.any.keys('idpId', 'authenticationConfigurationId');
    });

    it('does not store credentials, which the local identity provider stores', function () {

      const authentication = new Authentication.Model({
        password: 'password now',
        previousPasswords: ['password before'],
        security: { locked: true },
        idpId: new mongoose.Types.ObjectId()
      });
      const authObj = authentication.toObject();

      expect(authObj).to.not.have.property('password')
      expect(authObj).to.not.have.property('previousPasswords')
      expect(authObj).to.not.have.property('security')
    })
  })
});
