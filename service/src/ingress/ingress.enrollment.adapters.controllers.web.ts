import express from 'express'
import zod from 'zod'
import { mageAppErrorHandler, WebAppRequestFactory } from '../adapters/adapters.controllers.web'
import { invalidInputErrorForZodError } from '../adapters/adapters.dto.zod'
import { InvalidInputError } from '../app.api/app.api.errors'
import { EnrollLocalUserByProxy, EnrollLocalUserByProxyRequest, ExoUserEnrollmentResult, LocalUserProxyEnrollmentAccount } from './ingress.enrollment.app.api'

export type EnrollmentAppLayer = {
  enrollLocalUserByProxy: EnrollLocalUserByProxy
}

/**
 * Web forms submit blank optional inputs as empty strings, so regard those as absent.
 */
const blankToUndefined = (value: unknown): unknown => typeof value === 'string' && value.trim() === '' ? undefined : value

const UserProxyEnrollmentFormSchema = zod.object({
  username: zod.string().trim().nonempty(),
  password: zod.string().nonempty(),
  displayName: zod.string().optional(),
  email: zod.preprocess(blankToUndefined, zod.email().optional()).optional(),
  // allow any format, because existing clients and bulk import files do not use a standard format
  phone: zod.preprocess(blankToUndefined, zod.string().trim().optional()).optional(),
  roleId: zod.string().trim().nonempty(),
})

type UserAccountForm = zod.infer<typeof UserProxyEnrollmentFormSchema>

function parseEnrollmentFormFromBody(body: any): UserAccountForm | InvalidInputError {
  const parsedAccount = UserProxyEnrollmentFormSchema.safeParse(body)
  if (parsedAccount.success) {
    return parsedAccount.data
  }
  return invalidInputErrorForZodError(parsedAccount.error)
}

/**
 * Map the enrollment result to the flat user document that clients expect from the legacy user routes, with the role
 * and authentication nested in the user.  Unlike the legacy routes, the authentication configuration includes only the
 * attributes that identify the identity provider, and not its settings.
 */
function legacyUserJsonForEnrollment({ account, authentication, authorization }: ExoUserEnrollmentResult): object {
  const { identityProvider: idp, local } = authentication
  return {
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    email: account.email,
    phones: account.phones,
    // newly enrolled users have no icon or avatar images
    icon: { type: 'none' },
    active: account.active,
    enabled: account.enabled,
    recentEventIds: [],
    createdAt: account.createdAt,
    lastUpdated: account.lastUpdated,
    role: authorization.role,
    authentication: {
      id: account.authenticationId,
      type: idp.protocol,
      ...(local ? {
        security: {
          locked: local.security.locked,
          invalidLoginAttempts: local.security.invalidLoginAttempts,
          numberOfTimesLocked: local.security.numberOfTimesLocked,
          ...(local.security.lockedUntil ? { lockedUntil: local.security.lockedUntil } : {}),
        },
        createdAt: local.createdAt,
        lastUpdated: local.lastUpdated,
      } : {}),
      authenticationConfiguration: {
        _id: idp.id,
        id: idp.id,
        name: idp.name,
        type: idp.protocol,
        title: idp.title,
      },
    },
  }
}

export function EnrollmentRoutes(
  app: EnrollmentAppLayer, createAppRequest: WebAppRequestFactory): express.Router {

  const routes = express.Router()
    .use(
      express.json(),
      express.urlencoded({ extended: true })
    )

  routes.route('/')
    .post(
      async (req: express.Request, res: express.Response, next: express.NextFunction): Promise<any> => {
        const accountSpec = parseEnrollmentFormFromBody(req.body)
        if (accountSpec instanceof Error) {
          return next(accountSpec)
        }
        const enrollment: LocalUserProxyEnrollmentAccount = {
          username: accountSpec.username,
          roleId: accountSpec.roleId,
          displayName: accountSpec.displayName || accountSpec.username,
          email: accountSpec.email,
          phone: accountSpec.phone,
          password: accountSpec.password,
        }
        const appReq: EnrollLocalUserByProxyRequest = createAppRequest(req, { account: enrollment })
        try {
          const appRes = await app.enrollLocalUserByProxy(appReq)
          if (appRes.error) {
            return next(appRes.error)
          }
          return res.json(legacyUserJsonForEnrollment(appRes.success!))
        }
        catch (err) {
          // express 4 does not handle rejected promises
          next(err)
        }
      }
    )

  return routes.use(mageAppErrorHandler)
}
