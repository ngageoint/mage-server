import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Api, AuthenticationStrategy } from '../api/api.entity';
import { UserService } from '../user/user.service';
import { SignupEvent } from './authentication/@types/signup';
import { User } from 'core-lib-src/user';
import * as _ from 'underscore';
import { SessionService } from 'mage-web-app/http/session.service';
import { AuthenticationComponent } from './authentication/authentication.component';
import { AuthorizationComponent, AuthorizationEvent } from './authorization/authorization.component';
import { DisclaimerComponent, DisclaimerCloseEvent, DisclaimerCloseReason } from './disclaimer/disclaimer.component';
import { SignupComponent } from './authentication/local/signup.component';
import { AccountStatusComponent } from './account-status/account-status.component';
import { InitializeComponent, InitializedEvent } from './intialize/initialize.component';

enum IngressState {
  Initialize,
  Signin,
  Signup,
  Authorization,
  Disclaimer,
  ActiveAccount,
  DisabledAccount,
  InactiveAccount
}

class Ingress {
  state: IngressState;
}

class Signin extends Ingress {
  state = IngressState.Signin;
}

class Signup extends Ingress {
  state = IngressState.Signup;
}

class Authenticated extends Ingress {
  state = IngressState.Authorization;
  readonly authenticationToken: string;

  constructor(authenticationToken: string) {
    super();
    this.authenticationToken = authenticationToken;
  }
}

class Authorized extends Ingress {
  state = IngressState.Disclaimer;
  readonly apiToken: string;

  constructor(apiToken: string) {
    super();
    this.apiToken = apiToken;
  }
}

class ActiveAccount extends Ingress {
  state = IngressState.ActiveAccount;
}

class InactiveAccount extends Ingress {
  state = IngressState.InactiveAccount;
}

class DisabledAccount extends Ingress {
  state = IngressState.DisabledAccount;
}

class Initialize extends Ingress {
  state = IngressState.Initialize;
}

@Component({
    selector: 'ingress',
    templateUrl: './ingress.component.html',
    styleUrls: ['./ingress.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        AuthenticationComponent,
        AuthorizationComponent,
        DisclaimerComponent,
        SignupComponent,
        AccountStatusComponent,
        InitializeComponent
    ]
})
export class IngressComponent {
  readonly api = input<Api>();
  readonly landing = input<boolean>();
  readonly complete = output<void>();
  readonly cancel = output<void>();
  readonly title = output<string>();

  public readonly IngressState: typeof IngressState = IngressState;

  readonly ingress = signal<Ingress>(new Signin());
  
  strategy: any;
  thirdPartyStrategies: any;
  localAuthenticationStrategy: any;

  private readonly userService = inject(UserService);
  private readonly sessionService = inject(SessionService);

  constructor() {
    effect(() => {
      if (this.api()?.initial === true) {
        untracked(() => {
          this.ingress.set(new Initialize());
          this.emitTitle();
        });
      }
    });
  }

  private emitTitle(): void {
    const titles: Record<IngressState, string> = {
      [IngressState.Initialize]: 'Initialize Mage',
      [IngressState.Signin]: 'Sign in to Mage',
      [IngressState.Signup]: 'Create Account',
      [IngressState.Authorization]: 'Access Code',
      [IngressState.Disclaimer]: this.api()?.disclaimer?.title || 'Terms & Conditions',
      [IngressState.ActiveAccount]: 'Account Created',
      [IngressState.InactiveAccount]: 'Account Pending',
      [IngressState.DisabledAccount]: 'Account Disabled',
    };
    this.title.emit(titles[this.ingress().state]);
  }

  localStrategyFilter(_strategy: AuthenticationStrategy, name: string) {
    return name === 'local';
  }

  getAuthenticationToken(): string | undefined {
    return (this.ingress() as Authenticated)?.authenticationToken;
  }

  onSignup(): void {
    this.ingress.set(new Signup());
    this.emitTitle();
  }

  onCreated($event: SignupEvent): void {
    if ($event.reason === 'signup') {
      if (!$event.user?.active) {
        this.ingress.set(new InactiveAccount());
      } else if (!$event.user?.enabled) {
        this.ingress.set(new DisabledAccount());
      } else {
        this.ingress.set(new ActiveAccount());
      }
    } else {
      this.ingress.set(new Signin());
    }
    this.emitTitle();
  }

  onAuthenticated($event: { user: User; token: string }) {
    this.userService.authorize($event.token, 'refresh').subscribe({
      next: (response) => {
        this.authorized(response.token);
      },
      error: () => {
        this.ingress.set(new Authenticated($event.token));
        this.emitTitle();
      }
    });
  }

  onAuthorized($event: AuthorizationEvent) {
    this.authorized($event.token);
  }

  private authorized(token: string) {
    if (this.api()?.disclaimer?.show === true) {
      this.ingress.set(new Authorized(token));
      this.emitTitle();
    } else {
      this.sessionService.setToken(token);
      this.complete.emit();
    }
  }

  onDisclaimer($event: DisclaimerCloseEvent) {
    if ($event.reason === DisclaimerCloseReason.ACCEPT) {
      const ingress = this.ingress() as Authorized;
      this.sessionService.setToken(ingress.apiToken)
      this.complete.emit();
    } else {
      this.sessionService.clearSession();
      if (this.landing()) {
        this.ingress.set(new Signin());
        this.emitTitle();
      } else {
        this.cancel.emit();
      }
    }
  }

  onAccountStatus(): void {
    this.ingress.set(new Signin());
    this.emitTitle();
  }

  onInitialized($event: InitializedEvent): void {
    this.sessionService.setToken($event.token);
    this.complete.emit();
  }
}
