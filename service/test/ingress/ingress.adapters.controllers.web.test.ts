import { Arg, Substitute as Sub, SubstituteOf } from '@fluffy-spoon/substitute'
import { expect } from 'chai'
import express from 'express'
import { beforeEach, describe, it } from 'mocha'
import supertest from 'supertest'
import { WebAppRequestFactory } from '../../lib/adapters/adapters.controllers.web'
import { entityNotUnique, invalidInput, MageError, permissionDenied } from '../../lib/app.api/app.api.errors'
import { AppRequest, AppRequestContext, AppResponse } from '../../lib/app.api/app.api.global'
import { UsersPermission } from '../../lib/entities/authorization/entities.permissions'
import { EnrollmentAppLayer, EnrollmentRoutes } from '../../lib/ingress/ingress.enrollment.adapters.controllers.web'
import { EnrollLocalUserByProxyRequest, ExoUserEnrollmentResult } from '../../lib/ingress/ingress.enrollment.app.api'
import { AuthenticationProtocolId } from '../../lib/ingress/ingress.entities'

const rootPath = '/test/users'
const jsonMimeType = /^application\/json/

describe('enrollment web controller', function() {

  const context: AppRequestContext = Object.freeze({
    requestToken: Symbol(),
    requestingPrincipal() { return 'admin' },
    locale() { return null }
  })
  const createAppRequest: WebAppRequestFactory = <P extends object>(_req: express.Request, params?: P): AppRequest & P => {
    return { ...params, context } as AppRequest & P
  }

  let enrollmentApp: SubstituteOf<EnrollmentAppLayer>
  let client: supertest.SuperTest<supertest.Test>

  beforeEach(function() {
    enrollmentApp = Sub.for<EnrollmentAppLayer>()
    // the routes must parse request bodies without help from the parent app
    const app = express().use(rootPath, EnrollmentRoutes(enrollmentApp, createAppRequest))
    client = supertest(app)
  })

  describe('POST /', function() {

    const now = new Date('2026-12-03T12:00:00.000Z')
    const enrolled: ExoUserEnrollmentResult = Object.freeze({
      account: {
        id: 'user1',
        username: 'squidward',
        displayName: 'Squidward Tentacles',
        email: 'squidward@krustykrab.com',
        phones: [ { type: 'Main', number: '+13035551234' } ],
        active: true,
        enabled: true,
        roleId: 'cashier',
        createdAt: now,
        lastUpdated: now,
      },
      authentication: {
        identityProvider: {
          id: 'idp:local',
          name: 'local',
          title: 'Mage Username/Password',
          protocol: AuthenticationProtocolId.Local,
          userEnrollmentPolicy: {
            accountApprovalRequired: false,
            assignRole: 'guest',
            assignToEvents: [],
            assignToTeams: [],
          },
          deviceEnrollmentPolicy: {
            deviceApprovalRequired: true,
          }
        },
        local: {
          id: 'local:1',
          username: 'squidward',
          createdAt: now,
          lastUpdated: now,
          security: {
            invalidLoginAttempts: 0,
            locked: false,
            lockedUntil: null,
            numberOfTimesLocked: 0,
          }
        }
      },
      authorization: {
        role: { id: 'cashier', name: 'Cashier', permissions: [] }
      }
    })
    // the flat user document that clients expect from the legacy user routes
    const enrolledUserJson = Object.freeze({
      id: 'user1',
      username: 'squidward',
      displayName: 'Squidward Tentacles',
      email: 'squidward@krustykrab.com',
      phones: [ { type: 'Main', number: '+13035551234' } ],
      icon: { type: 'none' },
      active: true,
      enabled: true,
      recentEventIds: [],
      createdAt: now.toISOString(),
      lastUpdated: now.toISOString(),
      role: { id: 'cashier', name: 'Cashier', permissions: [] },
      authentication: {
        type: 'local',
        security: {
          locked: false,
          invalidLoginAttempts: 0,
          numberOfTimesLocked: 0,
        },
        createdAt: now.toISOString(),
        lastUpdated: now.toISOString(),
        authenticationConfiguration: {
          _id: 'idp:local',
          id: 'idp:local',
          name: 'local',
          type: 'local',
          title: 'Mage Username/Password',
        },
      },
    })
    const minimalForm = Object.freeze({
      username: 'squidward',
      password: 'crabbypatty',
      roleId: 'cashier',
    })
    const fullForm = Object.freeze({
      ...minimalForm,
      displayName: 'Squidward Tentacles',
      email: 'squidward@krustykrab.com',
      phone: '+13035551234',
    })

    describe('with a valid enrollment form', function() {

      let appReqs: EnrollLocalUserByProxyRequest[]

      beforeEach(function() {
        appReqs = []
        enrollmentApp.enrollLocalUserByProxy(Arg.all()).mimicks(async req => {
          appReqs.push(req)
          return AppResponse.success(enrolled)
        })
      })

      for (const bodyType of [ 'json', 'form' ]) {
        it(`enrolls the user from a ${bodyType} body`, async function() {
          const res = await client.post(rootPath).type(bodyType).send(fullForm)

          expect(res.status).to.equal(200)
          expect(res.type).to.match(jsonMimeType)
          expect(res.body).to.deep.equal(enrolledUserJson)
          expect(appReqs).to.have.length(1)
          expect(appReqs[0].context).to.equal(context)
          expect(appReqs[0].account).to.deep.equal(fullForm)
        })
      }

      it('regards blank optional fields as absent', async function() {
        // the web app sends an empty string when the user leaves the email input blank
        const res = await client.post(rootPath).send({ ...minimalForm, displayName: '', email: '', phone: '' })

        expect(res.status).to.equal(200)
        expect(appReqs).to.have.length(1)
        expect(appReqs[0].account).to.deep.equal({
          ...minimalForm,
          displayName: 'squidward',
          email: undefined,
          phone: undefined,
        })
      })

      it('defaults the display name to the username and allows absent contact information', async function() {
        const res = await client.post(rootPath).send(minimalForm)

        expect(res.status).to.equal(200)
        expect(appReqs).to.have.length(1)
        expect(appReqs[0].account).to.deep.equal({
          ...minimalForm,
          displayName: 'squidward',
          email: undefined,
          phone: undefined,
        })
      })

      it('trims the username and role id but not the password', async function() {
        const res = await client.post(rootPath)
          .send({ username: ' squidward ', password: ' crabby patty ', roleId: ' cashier ' })

        expect(res.status).to.equal(200)
        expect(appReqs).to.have.length(1)
        expect(appReqs[0].account).to.include({ username: 'squidward', password: ' crabby patty ', roleId: 'cashier' })
      })

      for (const phone of [ '303-555-1234', '(303) 555-1234 x56', '+13035551234' ]) {
        it(`accepts phone number ${phone}`, async function() {
          const res = await client.post(rootPath).send({ ...fullForm, phone })

          expect(res.status).to.equal(200)
          expect(appReqs).to.have.length(1)
          expect(appReqs[0].account.phone).to.equal(phone)
        })
      }

      it('does not pass unknown form fields to the app layer', async function() {
        const res = await client.post(rootPath)
          .send({ ...fullForm, passwordconfirm: 'crabbypatty', active: false, id: 'user666' })

        expect(res.status).to.equal(200)
        expect(appReqs).to.have.length(1)
        expect(appReqs[0].account).to.deep.equal(fullForm)
      })
    })

    describe('with an invalid enrollment form', function() {

      const invalidForms: [string, object][] = [
        [ 'the body is empty', {} ],
        [ 'username is missing', { ...fullForm, username: undefined } ],
        [ 'username is blank', { ...fullForm, username: '  ' } ],
        [ 'password is missing', { ...fullForm, password: undefined } ],
        [ 'password is empty', { ...fullForm, password: '' } ],
        [ 'role id is missing', { ...fullForm, roleId: undefined } ],
        [ 'role id is blank', { ...fullForm, roleId: '  ' } ],
        [ 'email is invalid', { ...fullForm, email: 'squidward' } ],
        [ 'phone is not a string', { ...fullForm, phone: { number: '303-555-1234' } } ],
      ]

      for (const [ condition, form ] of invalidForms) {
        it(`responds 400 when ${condition}`, async function() {
          const res = await client.post(rootPath).send(form)

          expect(res.status).to.equal(400)
          enrollmentApp.didNotReceive().enrollLocalUserByProxy(Arg.all())
        })
      }
    })

    it('does not support multipart bodies', async function() {
      const res = await client.post(rootPath).field(fullForm)

      expect(res.status).to.equal(400)
      enrollmentApp.didNotReceive().enrollLocalUserByProxy(Arg.all())
    })

    it('responds 500 when the app layer throws an unexpected error', async function() {
      enrollmentApp.enrollLocalUserByProxy(Arg.all()).rejects(new Error('unexpected'))

      const res = await client.post(rootPath).send(fullForm)

      expect(res.status).to.equal(500)
    })

    describe('when the app layer returns an error', function() {

      const appErrors: [number, string, MageError<any, any>][] = [
        [ 403, 'the requesting user does not have permission', permissionDenied(UsersPermission.CREATE_USER, 'admin') ],
        [ 400, 'the password is invalid', invalidInput('Invalid password', [ 'too short', 'password' ]) ],
        // the web app depends on this status to flag the username field
        [ 409, 'the username already exists', entityNotUnique('User', 'A user with that username already exists') ],
      ]

      for (const [ status, condition, error ] of appErrors) {
        it(`responds ${status} when ${condition}`, async function() {
          enrollmentApp.enrollLocalUserByProxy(Arg.all()).resolves(AppResponse.error(error))

          const res = await client.post(rootPath).send(fullForm)

          expect(res.status).to.equal(status)
          enrollmentApp.received(1).enrollLocalUserByProxy(Arg.all())
        })
      }
    })
  })
})
