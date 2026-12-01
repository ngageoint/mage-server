"use strict";

const sinon = require('sinon')
  , expect = require('chai').expect
  , mongoose = require('mongoose')
  , Authentication = require('../../lib/models/authentication');

describe("authentication model", function () {

  afterEach(function () {
    sinon.restore();
  });

  describe('local auth model', function () {

    it('validates local auth model without credentials', async function () {

      const authentication = new Authentication.Model({
        type: 'local',
        id: new mongoose.Types.ObjectId().toHexString(),
        authenticationConfigurationId: new mongoose.Types.ObjectId()
      });

      await authentication.validate();
      authentication.type = null;

      try {
        await authentication.validate();
        expect.fail('Expected validation to fail when type is null');
      } catch (err) {
        expect(err).to.be.instanceOf(mongoose.Error.ValidationError);
      }
    });

    it('does not store credentials, which the local identity provider stores', function () {

      const authentication = new Authentication.Model({
        type: 'local',
        password: 'password now',
        previousPasswords: ['password before'],
        security: { locked: true },
        authenticationConfigurationId: new mongoose.Types.ObjectId()
      });
      const authObj = authentication.toObject();

      expect(authObj).to.not.have.property('password')
      expect(authObj).to.not.have.property('previousPasswords')
      expect(authObj).to.not.have.property('security')
    })
  })
});
