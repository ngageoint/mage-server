import { Component, input, output, computed } from '@angular/core'
import { Api, AuthenticationStrategy } from '../../api/api.entity'
import { User } from 'core-lib-src/user'
import * as _ from 'underscore'
import { SignupEvent } from './@types/signup'
import { LocalAuthenticationComponent } from './local/local-authentication.component'
import { IdpAuthenticationComponent } from './idp/idp-authentication.component'
import { LdapAuthenticationComponent } from './ldap/ldap-authentication.component'

export interface AuthenticationEvent {
  user: User,
  authenticationToken: string
}

@Component({
    selector: 'authentication',
    templateUrl: './authentication.component.html',
    styleUrls: ['./authentication.component.scss'],
    imports: [
      IdpAuthenticationComponent,
      LdapAuthenticationComponent,
      LocalAuthenticationComponent
    ]
})
export class AuthenticationComponent {
  readonly api = input<Api>();
  readonly landing = input<boolean>(false);

  readonly signup = output<void>();
  readonly created = output<SignupEvent>();
  readonly authenticated = output<{ user: User, token: string}>();

  readonly localAuthenticationStrategy = computed(() => {
    const strategy = this.api()?.authenticationStrategies?.['local'];
    return strategy ? { ...strategy, name: 'local' } : undefined;
  });

  readonly thirdPartyStrategies = computed(() =>
    _.map(
      _.omit(this.api()?.authenticationStrategies, this.localStrategyFilter),
      (strategy: AuthenticationStrategy, name: string) => ({ ...strategy, name })
    )
  );

  localStrategyFilter(_strategy: AuthenticationStrategy, name: string) {
    return name === 'local'
  }

  onSignin($event: { user: User, token: string }) {
    this.authenticated.emit($event)
  }

  onCreated($event: SignupEvent) {
    this.created.emit($event)
  }

  onSignup(): void {
    this.signup.emit()
  }
}
