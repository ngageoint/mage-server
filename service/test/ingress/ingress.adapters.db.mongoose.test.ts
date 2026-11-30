import { expect } from 'chai'
import mongoose from 'mongoose'
import {
  LegacyAuthenticationConfigurationModel, MongooseIdentityProviderRepository
} from '../../lib/ingress/ingress.adapters.db.mongoose'
import * as LegacyAuthenticationConfiguration from '../../lib/models/authenticationconfiguration'
import { AuthenticationProtocolId, IdentityProvider } from '../../lib/ingress/ingress.entities'
import { mongoTestAfterAllHook, mongoTestBeforeAllHook, MongoTestContext } from '../mongo.test'

describe.only('mongoose identity provider repository', function() {

  let conn: mongoose.Connection
  let idpModel: LegacyAuthenticationConfigurationModel
  let repo: MongooseIdentityProviderRepository

  before(mongoTestBeforeAllHook())

  before(function() {
    conn = (this.mongo as MongoTestContext).conn
    // the legacy module registers its model on the default connection, so register the legacy schema on the test connection
    idpModel = conn.model(LegacyAuthenticationConfiguration.Model.modelName, LegacyAuthenticationConfiguration.Schema) as LegacyAuthenticationConfigurationModel
    repo = new MongooseIdentityProviderRepository(idpModel)
  })

  afterEach(async function() {
    await idpModel.deleteMany({})
  })

  after(mongoTestAfterAllHook())

  const roleId = new mongoose.Types.ObjectId()

  /**
   * Insert the given document directly into the collection to simulate a document the legacy model saved and the
   * user enrollment policy migration updated.  Include a valid user enrollment policy unless the given document has a
   * `userEnrollmentPolicy` key.
   */
  async function insertLegacyIdp(doc: Record<string, any>): Promise<mongoose.Types.ObjectId> {
    const _id = new mongoose.Types.ObjectId()
    const userEnrollmentPolicy = { accountApprovalRequired: true, assignRole: roleId, assignToTeams: [], assignToEvents: [] }
    await idpModel.collection.insertOne({ _id, enabled: true, userEnrollmentPolicy, ...doc })
    return _id
  }

  describe('finding by name', function() {

    it('maps a legacy document to an identity provider', async function() {

      const teamId = new mongoose.Types.ObjectId()
      const _id = await insertLegacyIdp({
        name: 'google',
        type: 'openidconnect',
        title: 'Google',
        textColor: '#ffffff',
        buttonColor: '#4285f4',
        icon: Buffer.from('icon'),
        lastUpdated: new Date(),
        settings: {
          clientID: 'abc123',
          devicesReqAdmin: { enabled: true },
        },
        userEnrollmentPolicy: {
          accountApprovalRequired: false,
          assignRole: roleId,
          assignToTeams: [ teamId ],
          assignToEvents: [ 3, 5 ],
        }
      })

      const idp = await repo.findIdpByName('google')

      expect(idp).to.deep.equal({
        id: _id.toHexString(),
        name: 'google',
        title: 'Google',
        protocol: AuthenticationProtocolId.OIDC,
        userEnrollmentPolicy: {
          accountApprovalRequired: false,
          assignRole: roleId.toHexString(),
          assignToTeams: [ teamId.toHexString() ],
          assignToEvents: [ 3, 5 ],
        }
      } satisfies IdentityProvider)
    })

    const legacyTypes: [ string, AuthenticationProtocolId ][] = [
      [ 'local', AuthenticationProtocolId.Local ],
      [ 'ldap', AuthenticationProtocolId.LDAP ],
      [ 'oauth', AuthenticationProtocolId.OAuth ],
      [ 'openidconnect', AuthenticationProtocolId.OIDC ],
      [ 'saml', AuthenticationProtocolId.SAML ],
    ]
    for (const [ legacyType, protocol ] of legacyTypes) {

      it(`maps legacy type ${legacyType} to protocol ${protocol}`, async function() {

        await insertLegacyIdp({ name: 'test', type: legacyType, title: 'Test', settings: {} })

        const idp = await repo.findIdpByName('test')

        expect(idp?.protocol).to.equal(protocol)
      })
    }

    it('returns null for an unknown legacy type', async function() {

      await insertLegacyIdp({ name: 'mystery', type: 'kerberos', title: 'Mystery', settings: {} })

      const idp = await repo.findIdpByName('mystery')

      expect(idp).to.be.null
    })

    it('returns null when no identity provider has the name', async function() {

      await insertLegacyIdp({ name: 'local', type: 'local', title: 'Local', settings: {} })

      const idp = await repo.findIdpByName('nope')

      expect(idp).to.be.null
    })

    it('returns null when multiple identity providers have the name', async function() {

      await insertLegacyIdp({ name: 'corporate', type: 'ldap', title: 'Corporate LDAP', settings: {} })
      await insertLegacyIdp({ name: 'corporate', type: 'saml', title: 'Corporate SAML', settings: {} })

      const idp = await repo.findIdpByName('corporate')

      expect(idp).to.be.null
    })

    it('uses the name as the title when the title is absent', async function() {

      await insertLegacyIdp({ name: 'untitled', type: 'oauth', settings: {} })

      const idp = await repo.findIdpByName('untitled')

      expect(idp?.title).to.equal('untitled')
    })

    describe('user enrollment policy', function() {

      it('returns null when the user enrollment policy is absent', async function() {

        await insertLegacyIdp({ name: 'unmigrated', type: 'local', title: 'Unmigrated', settings: { usersReqAdmin: { enabled: true } }, userEnrollmentPolicy: undefined })

        const idp = await repo.findIdpByName('unmigrated')

        expect(idp).to.be.null
      })

      it('returns null when the user enrollment policy has no role to assign', async function() {

        // as when the legacy admin web app creates a new authentication configuration
        await insertLegacyIdp({
          name: 'roleless',
          type: 'oauth',
          title: 'Roleless',
          userEnrollmentPolicy: { accountApprovalRequired: true, assignToTeams: [], assignToEvents: [] }
        })

        const idp = await repo.findIdpByName('roleless')

        expect(idp).to.be.null
      })
    })
  })

  describe('finding by id', function() {

    it('finds the identity provider with the id', async function() {

      await insertLegacyIdp({ name: 'other', type: 'local', title: 'Other', settings: {} })
      const _id = await insertLegacyIdp({ name: 'target', type: 'saml', title: 'Target', settings: {} })

      const idp = await repo.findIdpById(_id.toHexString())

      expect(idp).to.deep.equal({
        id: _id.toHexString(),
        name: 'target',
        title: 'Target',
        protocol: AuthenticationProtocolId.SAML,
        userEnrollmentPolicy: {
          accountApprovalRequired: true,
          assignRole: roleId.toHexString(),
          assignToTeams: [],
          assignToEvents: [],
        }
      } satisfies IdentityProvider)
    })

    it('returns null when no identity provider has the id', async function() {

      await insertLegacyIdp({ name: 'local', type: 'local', title: 'Local', settings: {} })

      const idp = await repo.findIdpById(new mongoose.Types.ObjectId().toHexString())

      expect(idp).to.be.null
    })

    it('returns null for an invalid id', async function() {

      const idp = await repo.findIdpById('not an object id')

      expect(idp).to.be.null
    })
  })
})
