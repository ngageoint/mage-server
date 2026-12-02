import { expect } from 'chai'
import mongoose from 'mongoose'

describe('user model username', function() {

  let UserModel: mongoose.Model<any>

  before(function() {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    UserModel = require('../../lib/models/user').Model
  })

  afterEach(async function() {
    await UserModel.deleteMany({ username: /^username-test/ })
  })

  async function createUser(username: string): Promise<any> {
    return await UserModel.create({
      username,
      displayName: 'Username Test',
      active: true,
      roleId: new mongoose.Types.ObjectId(),
      authenticationId: new mongoose.Types.ObjectId()
    })
  }

  it('lowercases the username of a new user', async function() {
    const user = await createUser('Username-Test-Case')
    expect(user.username).to.equal('username-test-case')
    const found = await UserModel.findById(user._id).lean() as any
    expect(found.username).to.equal('username-test-case')
  })

  it('does not change the username of an existing user on save', async function() {
    const user = await createUser('username-test-save')
    user.username = 'username-test-renamed'
    user.displayName = 'Renamed'
    await user.save()
    const found = await UserModel.findById(user._id).lean() as any
    expect(found.username).to.equal('username-test-save')
    expect(found.displayName).to.equal('Renamed')
  })

  it('does not change the username of an existing user with an update query', async function() {
    const user = await createUser('username-test-query')
    await UserModel.updateOne({ _id: user._id }, { $set: { username: 'username-test-renamed' } })
    await UserModel.findOneAndUpdate({ _id: user._id }, { username: 'username-test-renamed' })
    const found = await UserModel.findById(user._id).lean() as any
    expect(found.username).to.equal('username-test-query')
  })
})
