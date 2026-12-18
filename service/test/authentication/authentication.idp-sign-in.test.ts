/* eslint-disable @typescript-eslint/no-var-requires */
import { expect } from 'chai'
import { Client } from 'ldapts'
import sinon from 'sinon'
import request from 'supertest'
import * as Authentication from '../../lib/models/authentication'
import { legacyUserFixtures } from '../legacy-users.fixtures'

describe('signing in with an external identity provider', function() {

  const { accountId, createIdp, createUser, findUser } = legacyUserFixtures('idp-signin-test')

  afterEach(function() {
    sinon.restore()
  })

  type PassportProtocol = {
    settings: Record<string, any>
    /**
     * Pass the given account ID through the verify function of the strategy, which calls the given passport callback.
     */
    verify: (strategy: any, id: string, done: (err: any, user?: any, info?: any) => void) => void
  }

  const passportProtocols: Record<string, PassportProtocol> = {
    oauth: {
      settings: { clientID: 'test', clientSecret: 'test', authorizationURL: 'https://idp.test/auth', tokenURL: 'https://idp.test/token', profileURL: 'https://idp.test/profile' },
      verify: (strategy, id, done) => strategy._verify('access', 'refresh', { json: { id }, raw: '' }, done),
    },
    openidconnect: {
      settings: { clientID: 'test', clientSecret: 'test', issuer: 'https://idp.test', authorizationURL: 'https://idp.test/auth', tokenURL: 'https://idp.test/token', profileURL: 'https://idp.test/profile' },
      verify: (strategy, id, done) => strategy._verify('issuer', { _json: { id } }, {}, {}, 'id', 'access', 'refresh', {}, done),
    },
    saml: {
      settings: { redirectHost: 'https://mage.test', entryPoint: 'https://idp.test/saml', cert: 'test', issuer: 'mage' },
      // the saml strategy reads the display name from the email attribute by default
      verify: (strategy, id, done) => strategy._signonVerify({ id, email: `${id}@idp.test` }, done),
    },
  }

  for (const [ type, { settings, verify } ] of Object.entries(passportProtocols)) {

    describe(`with ${type}`, function() {

      async function signIn(idp: any): Promise<{ user: any, info: any }> {
        // the strategy modules require that the app initializes authentication first
        require('../../lib/express')
        const { passport } = require('../../lib/authentication')
        require(`../../lib/authentication/${type}`).initialize(idp)
        // the saml strategy does not use the identity provider name
        const strategyName = type === 'saml' ? 'saml' : idp.name
        const strategy = passport._strategy(strategyName)
        try {
          return await new Promise((resolve, reject) => {
            verify(strategy, accountId, (err, user, info) => err ? reject(err) : resolve({ user, info }))
          })
        }
        finally {
          passport.unuse(strategyName)
        }
      }

      it('signs in the user of the identity provider', async function() {
        const idp = await createIdp(type, 'one', settings)
        const otherIdp = await createIdp(type, 'two', settings)
        await createUser('other', otherIdp)
        const user = await createUser('user', idp)

        const result = await signIn(idp)

        expect(result.user.id).to.equal(user.id)
        expect(result.info).to.be.undefined
      })

      it('enrolls a new user with an identity provider whose name differs from its type', async function() {
        const idp = await createIdp(type, 'one', settings)

        const result = await signIn(idp)

        expect(result.user.username).to.equal(accountId)
        const user = await findUser(idp)
        expect(user?.id).to.equal(result.user.id)
        expect(user?.authentication.authenticationConfiguration.id).to.equal(idp.id)
        expect(Authentication.identityProviderTypeOf(user?.authentication)).to.equal(type)
      })
    })
  }

  describe('with ldap', function() {

    async function signIn(idp: any): Promise<request.Response> {
      const { app } = require('../../lib/express')
      sinon.stub(Client.prototype, 'bind').resolves()
      sinon.stub(Client.prototype, 'unbind').resolves()
      sinon.stub(Client.prototype, 'search').resolves({ searchEntries: [ { dn: 'test', id: accountId } ], searchReferences: [] })
      // the ldap module retains the app that was current when it first loaded, so load it for the current app
      const ldapPath = require.resolve('../../lib/authentication/ldap')
      delete require.cache[ldapPath]
      require(ldapPath).initialize(idp)
      return request(app).post(`/auth/${idp.name}/signin`).send({ username: 'test', password: 'test' })
    }

    const settings = { url: 'ldaps://idp.test', searchBase: 'test', searchFilter: '(cn={{username}})' }

    it('signs in the user of the identity provider', async function() {
      const idp = await createIdp('ldap', 'one', settings)
      const otherIdp = await createIdp('ldap', 'two', settings)
      await createUser('other', otherIdp)
      const user = await createUser('user', idp)

      const res = await signIn(idp)

      expect(res.status).to.equal(200)
      expect(res.body.user.id).to.equal(user.id)
    })
  })
})
