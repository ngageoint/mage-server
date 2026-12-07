import mongoose from 'mongoose'
import * as Authentication from '../lib/models/authentication'
import * as AuthenticationConfiguration from '../lib/models/authenticationconfiguration'
import * as User from '../lib/models/user'

/**
 * A user that the legacy user model read with its populated authentication and identity provider.  The legacy model
 * does not type the populated authentication, so tests read it loosely.
 */
export type PopulatedLegacyUser = User.UserModelInstance & { authentication: any }

export type LegacyUserFixtures = {
  readonly accountId: string
  /**
   * A role ID that references no role, because other suites remove the roles from the database
   */
  readonly roleId: string
  createIdp(type: string, name: string, settings?: Record<string, any>): Promise<any>
  createUser(username: string, idp: { _id: mongoose.Types.ObjectId } | null, idpAccountId?: string): Promise<User.UserModelInstance>
  findUser(idp: { _id: mongoose.Types.ObjectId }, idpAccountId?: string): Promise<PopulatedLegacyUser | null>
}

/**
 * Register a hook in the calling suite that removes the users, authentications, and identity providers the tests
 * create, and return functions to create and find them with the legacy models.  The names and
 * account IDs of everything the fixtures create start with the given prefix, so each suite only removes its own
 * documents.  The fixtures use the default database connection, which the root hooks in init.test.ts open.
 */
export function legacyUserFixtures(prefix: string): LegacyUserFixtures {

  const accountId = `${prefix}-account`
  const roleId = new mongoose.Types.ObjectId().toHexString()

  afterEach(async function() {
    const prefixPattern = new RegExp(`^${prefix}`)
    await User.Model.deleteMany({ username: prefixPattern })
    await Authentication.Model.deleteMany({ idpAccountId: prefixPattern })
    await AuthenticationConfiguration.Model.deleteMany({ name: prefixPattern })
  })

  return {
    accountId,
    roleId,
    createIdp(type, name, settings = {}) {
      return AuthenticationConfiguration.Model.create({
        type, name: `${prefix}-${name}`, title: name, enabled: true, settings: { profile: { id: 'id' }, ...settings }
      })
    },
    async createUser(username, idp, idpAccountId = accountId) {
      const user = await User.Model.create({
        username: `${prefix}-${username}`, displayName: username, active: true, enabled: true, roleId
      })
      await Authentication.Model.create({ idpAccountId, idpId: idp ? idp._id : null, userId: user._id })
      return user
    },
    findUser(idp, idpAccountId = accountId) {
      return new Promise((resolve, reject) => {
        User.getUserByAuthenticationStrategy(idp, idpAccountId, (err, user) => err ? reject(err) : resolve(user as PopulatedLegacyUser | null))
      })
    },
  }
}
