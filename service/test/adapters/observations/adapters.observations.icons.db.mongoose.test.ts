import { expect } from 'chai'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { MongooseObservationIconRepository, ObservationIconModel } from '../../../lib/adapters/observations/adapters.observations.icons.db.mongoose'

describe('observation icon mongoose repository', function() {

  let mongo: MongoMemoryServer
  let conn: mongoose.Connection
  let model: ObservationIconModel
  let repo: MongooseObservationIconRepository

  before(async function() {
    mongo = await MongoMemoryServer.create()
  })

  beforeEach(async function() {
    conn = await mongoose.createConnection(mongo.getUri()).asPromise()
    model = ObservationIconModel(conn, 'test_observation_icons')
    repo = new MongooseObservationIconRepository(model)
  })

  afterEach(async function() {
    await model.deleteMany({})
    await conn.close()
  })

  after(async function() {
    await mongo.stop()
  })

  describe('finding the best matching icon', function() {

    const eventId = 135

    beforeEach(async function() {
      await model.create([
        { eventId, relativePath: '135/icon.png' },
        { eventId, formId: 1, relativePath: '135/1/icon.png' },
        { eventId, formId: 1, primary: 'truck', relativePath: '135/1/truck/icon.png' },
        { eventId, formId: 1, primary: 'truck', variant: 'red', relativePath: '135/1/truck/red/icon.png' },
        { eventId, formId: 1, primary: 'truck', variant: 10, relativePath: '135/1/truck/10/icon.png' },
        { eventId, formId: 1, primary: 'truck', variant: 20, relativePath: '135/1/truck/20/icon.png' },
        { eventId, formId: 2, relativePath: '135/2/icon.png' },
        { eventId: eventId + 1, formId: 1, primary: 'truck', relativePath: '136/1/truck/icon.png' },
      ])
    })

    it('finds the event default icon when there is no form', async function() {

      expect(await repo.findBestMatch(eventId)).to.deep.include({ eventId, contentLocator: '135/icon.png' })
      expect(await repo.findBestMatch(eventId, null, null, null)).to.deep.include({ eventId, contentLocator: '135/icon.png' })
    })

    it('finds the form default icon when there is no primary value', async function() {

      expect(await repo.findBestMatch(eventId, 1)).to.deep.include({ formId: 1, contentLocator: '135/1/icon.png' })
      expect(await repo.findBestMatch(eventId, 2, null, 'red')).to.deep.include({ formId: 2, contentLocator: '135/2/icon.png' })
    })

    it('finds the primary icon when there is no variant value', async function() {

      expect(await repo.findBestMatch(eventId, 1, 'truck')).to.deep.include({ primary: 'truck', contentLocator: '135/1/truck/icon.png' })
    })

    it('falls back to the form default icon when no icon matches the primary value', async function() {

      expect(await repo.findBestMatch(eventId, 1, 'boat')).to.deep.include({ contentLocator: '135/1/icon.png' })
      expect(await repo.findBestMatch(eventId, 1, 'boat', 'red')).to.deep.include({ contentLocator: '135/1/icon.png' })
    })

    it('finds the variant icon', async function() {

      expect(await repo.findBestMatch(eventId, 1, 'truck', 'red')).to.deep.include({ variant: 'red', contentLocator: '135/1/truck/red/icon.png' })
    })

    it('falls back to the primary icon when no icon matches the variant value', async function() {

      expect(await repo.findBestMatch(eventId, 1, 'truck', 'blue')).to.deep.include({ contentLocator: '135/1/truck/icon.png' })
    })

    it('finds the greatest numeric variant less than or equal to a numeric variant value', async function() {

      expect(await repo.findBestMatch(eventId, 1, 'truck', 15)).to.deep.include({ contentLocator: '135/1/truck/10/icon.png' })
      expect(await repo.findBestMatch(eventId, 1, 'truck', '25')).to.deep.include({ contentLocator: '135/1/truck/20/icon.png' })
      expect(await repo.findBestMatch(eventId, 1, 'truck', 20)).to.deep.include({ contentLocator: '135/1/truck/20/icon.png' })
      expect(await repo.findBestMatch(eventId, 1, 'truck', 5)).to.deep.include({ contentLocator: '135/1/truck/icon.png' })
    })

    it('returns null when no icon matches', async function() {

      expect(await repo.findBestMatch(eventId + 2)).to.be.null
      expect(await repo.findBestMatch(eventId + 1)).to.be.null
      expect(await repo.findBestMatch(eventId, 3)).to.be.null
    })
  })
})
