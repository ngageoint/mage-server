import { expect } from 'chai'
import mongoose from 'mongoose'
import * as Authentication from '../../lib/models/authentication'
import * as Token from '../../lib/models/token'
import * as User from '../../lib/models/user'
import { legacyUserFixtures, PopulatedLegacyUser } from '../legacy-users.fixtures'

describe('user model authentication', function() {

  const prefix = 'user-model-auth-test'
  const { accountId, roleId, createIdp, createUser, findUser } = legacyUserFixtures(prefix)

  describe('finding the user of an identity provider account', function() {

    it('distinguishes the same account id from different identity providers of the same type', async function() {
      const idp1 = await createIdp('oauth', 'one')
      const idp2 = await createIdp('oauth', 'two')
      const user1 = await createUser('user1', idp1)
      const user2 = await createUser('user2', idp2)

      expect((await findUser(idp1))?.id).to.equal(user1.id)
      expect((await findUser(idp2))?.id).to.equal(user2.id)
    })

    it('does not find a user of another identity provider', async function() {
      const idp1 = await createIdp('oauth', 'one')
      const idp2 = await createIdp('oauth', 'two')
      await createUser('user1', idp1)

      expect(await findUser(idp2)).to.be.null
    })

    it('does not find a user whose authentication has no identity provider', async function() {
      const idp = await createIdp('ldap', 'one')
      await createUser('user1', null)

      expect(await findUser(idp)).to.be.null
    })
  })

  it('counts only the authentications of the identity provider', async function() {
    const idp = await createIdp('oauth', 'one')
    const otherIdp = await createIdp('oauth', 'two')
    await createUser('user1', idp, `${prefix}-1`)
    await createUser('user2', idp, `${prefix}-2`)
    await createUser('other', otherIdp, `${prefix}-3`)
    await createUser('unlinked', null, `${prefix}-4`)

    expect(await Authentication.countAuthenticationsByAuthConfigId(idp._id)).to.equal(2)
    expect(await Authentication.countAuthenticationsByAuthConfigId(idp.id)).to.equal(2)
  })

  describe('creating a user', function() {

    function createUserWithAuthentication(username: string, idp: { _id: mongoose.Types.ObjectId }, idpAccountId = accountId): Promise<PopulatedLegacyUser> {
      return new Promise((resolve, reject) => {
        User.createUser({
          username: `${prefix}-${username}`, displayName: username, active: true, roleId,
          authentication: { idpAccountId, idpId: idp._id }
        }, (err, user) => err ? reject(err) : resolve(user as PopulatedLegacyUser))
      })
    }

    it('creates an authentication that references the user', async function() {
      const idp = await createIdp('oauth', 'one')

      const user = await createUserWithAuthentication('user1', idp)

      const auth = await Authentication.Model.findOne({ userId: user._id })
      expect(auth).to.include({ idpAccountId: accountId })
      expect(String(auth?.idpId)).to.equal(idp.id)
      expect(user.authentication.authenticationConfiguration.id).to.equal(idp.id)
      const json = user.toJSON() as any
      expect(String(json.authentication.id)).to.equal(auth?.id)
      expect(json.authentication).to.include({ idpAccountId: accountId, type: 'oauth' })
      expect(json.authentication).not.to.have.property('userId')
      expect((await findUser(idp))?.id).to.equal(user.id)
    })

    it('removes the user when creating the authentication fails', async function() {
      const idp = await createIdp('oauth', 'one')
      await Authentication.Model.init()
      await createUserWithAuthentication('user1', idp)

      const err = await createUserWithAuthentication('user2', idp).catch(err => err)

      expect(err).to.have.property('code', 11000)
      expect(await User.Model.countDocuments({ username: `${prefix}-user2` })).to.equal(0)
      expect(await Authentication.Model.countDocuments({ idpId: idp._id })).to.equal(1)
    })
  })

  it('reads a user without an authentication', async function() {
    const created = await User.Model.create({ username: `${prefix}-unbound`, displayName: 'unbound', active: true, enabled: true, roleId })

    const user = await User.getUserById(created._id) as PopulatedLegacyUser

    expect(user.authentication).to.be.null
    expect(user.toJSON()).not.to.have.property('authentication')
  })

  it('removes the authentication when deleting the user', async function() {
    const idp = await createIdp('oauth', 'one')
    await createUser('user1', idp)
    // the user routes delete a user with a populated authentication
    const user = await findUser(idp)

    await new Promise<void>((resolve, reject) => User.deleteUser(user!, err => err ? reject(err) : resolve()))

    expect(await Authentication.countAuthenticationsByAuthConfigId(idp._id)).to.equal(0)
  })

  describe('reading the type of the identity provider', function() {

    it('reads the type from the identity provider', async function() {
      const idp = await createIdp('openidconnect', 'one')
      await createUser('user1', idp)

      const user = await findUser(idp)

      expect(Authentication.identityProviderTypeOf(user?.authentication)).to.equal('openidconnect')
      expect((user?.toJSON() as any).authentication.type).to.equal('openidconnect')
    })

    it('has no type for an authentication without an identity provider', async function() {
      const created = await createUser('user1', null)

      const user = await User.getUserById(created._id) as PopulatedLegacyUser

      expect(Authentication.identityProviderTypeOf(user.authentication)).to.be.null
      expect((user.toJSON() as any).authentication).not.to.have.property('type')
    })

    it('populates the identity provider of the token user', async function() {
      const idp = await createIdp('oauth', 'one')
      const user = await createUser('user1', idp)
      const token = await new Promise<any>((resolve, reject) => {
        Token.createToken({ userId: user._id }, (err: any, token: any) => err ? reject(err) : resolve(token))
      })

      try {
        const credentials = await new Promise<any>((resolve, reject) => {
          Token.getToken(token.token, (err: any, credentials: any) => err ? reject(err) : resolve(credentials))
        })

        expect(Authentication.identityProviderTypeOf(credentials.user.authentication)).to.equal('oauth')
        expect(credentials.user.authentication.authenticationConfiguration.id).to.equal(idp.id)
      }
      finally {
        await new Promise(resolve => Token.removeTokensForUser(user, resolve))
      }
    })
  })
})
