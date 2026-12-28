import { Component, DestroyRef, signal, input, output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import { AuthenticationStrategy } from '../../../api/api.entity';
import { UserService } from '../../../user/user.service';
import { SignupEvent } from '../@types/signup';
import { User } from '@ngageoint/mage.web-core-lib/user';
import { AuthenticationButtonComponent } from '../button/authentication-button.component';
@Component({
    selector: 'idp-authentication',
    templateUrl: './idp-authentication.component.html',
    styleUrls: ['./idp-authentication.component.scss'],
    imports: [
      AuthenticationButtonComponent
    ]
})
export class IdpAuthenticationComponent {
  readonly strategy = input.required<AuthenticationStrategy>();
  readonly created = output<SignupEvent>();
  readonly authenticated = output<{ user: User, token: string }>();

  readonly error = signal<{title: string, message: string} | undefined>(undefined);

  private readonly destroyRef: DestroyRef = inject(DestroyRef);
  private signinSubscription?: Subscription;

  private readonly userService: UserService = inject(UserService);

  signin() {
    this.error.set(undefined);

    this.signinSubscription?.unsubscribe()
    this.signinSubscription = this.userService.idpSignin(this.strategy().name).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        switch (result.status) {
          case 'authenticated':
            this.authenticated.emit({ user: result.user, token: result.token })
            break
          case 'unauthorized':
            this.created.emit({
              reason: 'signup',
              user: result.user
            })
            break
          case 'popupBlocked':
            this.error.set({
              title: 'Sign In Window Blocked',
              message: 'Your browser blocked the sign in window. Allow pop-ups for this site, then try again.'
            })
            break
          case 'failed':
            this.error.set({
              title: 'Error Signing In',
              message: 'There was a problem signing in, please try again or contact a Mage administrator for assistance.'
            })
            break
        }
      }
    })
  }
}
