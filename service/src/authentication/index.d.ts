import express from 'express'
import passport from 'passport'
import provision from '../provision'
import { MageLocalIdentityProviderService } from '../local-idp/local-idp.services.api'

declare namespace AuthenticationInitializer {
  export interface AuthenticationStrategy {

  }

  export interface AuthLayer {
    passport: passport.PassportStatic
    bearerAuthentication: express.RequestHandler
    readonly localIdpService: MageLocalIdentityProviderService
  }
}

declare class AuthenticationInitializer {

  static app: express.Application
  static passport: passport.PassportStatic
  static provision: provision.ProvisionStatic
  static localIdpService: MageLocalIdentityProviderService | undefined

  /**
   * Return the injected local identity provider service, or throw an error if the service is not injected.
   */
  static getLocalIdpService(): MageLocalIdentityProviderService

  static initialize(app: express.Application, passport: passport.PassportStatic, provision: provision.ProvisionStatic): AuthenticationInitializer.AuthLayer
}

export = AuthenticationInitializer
