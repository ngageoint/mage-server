import url from 'url'

/**
 * This class works around issue https://github.com/nodejs/node/issues/48886,
 * which was introduced in Node 18.17.0.
 */
url.URL = class Node_18_17_Issue_48886_URL extends url.URL {
  constructor(input: string, base?: string | url.URL) {
    super(input, base)
    this.searchParams
  }
}

declare module 'mocha' {
  namespace Mocha {
    interface MochaOptions { }
  }
}

import chai, { Assertion } from 'chai'
import asPromised from 'chai-as-promised'
import sinonChai from 'sinon-chai'
import { AppRequest, AppRequestContext } from '../src/app.api/app.api.global'
import { Arg } from '@fluffy-spoon/substitute'
import { Argument } from '@fluffy-spoon/substitute/dist/src/Arguments'
import deepEqual from 'deep-equal'
chai.use(sinonChai)

declare global {
  namespace Chai {
    interface Eventually {
      rejectWith: PromisedThrow
    }
  }
}

Arg.deepEquals = <T>(expected: T): Argument<T> & T => {
  return new Argument<T>(`deeply equal to ${JSON.stringify(expected)}`, (x: T): boolean => deepEqual(x, expected)) as Argument<T> & T
}

Arg.requestTokenMatches = (expected: AppRequest | AppRequestContext) => {
  let expectedContext = expected
  if ('context' in expectedContext) {
    expectedContext = expectedContext.context
  }
  return new Argument(`request token ${JSON.stringify(expectedContext.requestToken) || String(expectedContext.requestToken)}`,
    (actual: AppRequest | AppRequestContext): boolean => {
      let actualContext = actual
      if ('context' in actualContext) {
        actualContext = actualContext.context
      }
      return actualContext.requestToken === (expectedContext as AppRequestContext).requestToken
    }
  )
}

Arg.sameStringValueAs = <T>(expected: T) => {
  return Arg.is(x => String(x) === String(expected))
}

before(function () {
  chai.use(asPromised)
  const assertionProto = Assertion.prototype as any
  const rejectedWith = assertionProto.rejectedWith as Function
  Assertion.addMethod('rejectWith', function (...args: any[]): any {
    return rejectedWith.apply(this, args)
  })
})

import * as mongoSupport from './mongo.test'
import { waitForDefaultMongooseConnection } from '../lib/adapters/adapters.db.mongoose'
import { runDatabaseMigrations } from '../lib/migrate'
import mongoose from 'mongoose'

before('initialize default mongo database', mongoSupport.mongoTestBeforeAllHook({ instance: { dbName: 'mage_test_default' } }))
before('initialize default mongoose connection', async function () {
  await waitForDefaultMongooseConnection(mongoose, this.mongo!.uri, 1000, 1000, {
  })
  console.log('default mongoose connection open')
})
before('migrate default test db', async function () {
  this.timeout(10000)
  await runDatabaseMigrations(this.mongo!.uri)
})
after('close mongoose connection', async function () {
  await mongoose.disconnect()
})
after('destroy default mongo database', mongoSupport.mongoTestAfterAllHook())
