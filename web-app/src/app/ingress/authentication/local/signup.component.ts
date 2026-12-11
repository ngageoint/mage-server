import { Component, signal, output, inject, DestroyRef } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  Validators,
  ValidationErrors,
  ReactiveFormsModule
} from '@angular/forms';
import { map } from 'rxjs';
import { ApiService } from '../../../api/api.service';
import { UserService } from '../../../user/user.service';
import { zxcvbnOptions } from '@zxcvbn-ts/core';
import * as zxcvbnCommonPackage from '@zxcvbn-ts/language-common';
import * as zxcvbnEnPackage from '@zxcvbn-ts/language-en';

import { SignupEvent } from '../@types/signup';
import { PasswordStrength } from '../../../entities/password/password';

import {
  confirmPasswordValidator,
  evaluatePasswordStrength
} from 'mage-web-app/password/password';
import { emailValidator } from 'mage-web-app/email/email';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';

// runs once rather than everytime the signup form is created (moves to top of file)
zxcvbnOptions.setOptions({
  dictionary: {
    ...zxcvbnCommonPackage.dictionary,
    ...zxcvbnEnPackage.dictionary
  },
  graphs: zxcvbnCommonPackage.adjacencyGraphs,
  translations: zxcvbnEnPackage.translations
});

@Component({
    selector: 'signup',
    templateUrl: './signup.component.html',
    styleUrls: ['./signup.component.scss'],
    imports: [
      MatFormFieldModule,
      ReactiveFormsModule,
      MatInputModule,
      MatButtonModule,
      MatIconModule,
      MatProgressBarModule
    ]
})

// Only remove OnInit and OnDestroy if both are being fully replaced
export class SignupComponent {
  readonly complete = output<SignupEvent>();

  readonly showPassword = signal(false);
  readonly showConfirmPassword = signal(false);
  readonly passwordErrorMessages = signal<string[]>([]);

  readonly signup = new FormGroup({
    username: new FormControl<string>('', {nonNullable: true, validators: [Validators.required]}),
    displayName: new FormControl<string>('', {nonNullable: true, validators:[Validators.required]}),
    email: new FormControl<string>('', {nonNullable: true, validators:[emailValidator]}),
    phone: new FormControl<string>('', {nonNullable: true}),
    password: new FormControl<string>('', {nonNullable: true, validators:[Validators.required]}),
    passwordconfirm: new FormControl<string>('', {nonNullable: true, validators: [Validators.required]}),
    captchaText: new FormControl<string>('', {nonNullable: true, validators: [Validators.required]})
  });

  readonly passwordStrength = signal<PasswordStrength | undefined>(undefined);
  readonly loadingCaptcha = signal(false);
  readonly captcha = signal<{ uri?: string; token?: string }>({});

  private readonly destroyRef = inject(DestroyRef);

  private readonly apiService = inject(ApiService);
  private readonly userService = inject(UserService);

  readonly passwordHelpText = toSignal(
    this.apiService.getApi().pipe(
      map((api:any) => api.authenticationStrategies?.local?.passwordHelpText as string)
    )
  );

  onPasswordChanged(password: string) {
    const username = this.signup.controls.username.value ?? '';
    this.passwordStrength.set(evaluatePasswordStrength(password, username));
    this.passwordErrorMessages.set([]);
    this.signup.controls.password.updateValueAndValidity({ emitEvent: false });
  };

  constructor() {
    this.signup.setControl(
      'passwordconfirm',
      new FormControl('', {
        nonNullable: true,
        validators: [
          Validators.required,
          confirmPasswordValidator(() => this.signup.controls.password.value),
        ],
      })
    );
    this.signup.controls.password.valueChanges.pipe(takeUntilDestroyed()).subscribe(value => this.onPasswordChanged(value));
  };

  getCaptcha(): void {
    this.loadingCaptcha.set(true);
    const username = this.signup.controls.username.value;
    if (!username) {
      this.loadingCaptcha.set(false);
      return;
    }

    this.userService
      .signup(username)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((response: any) => {
        this.captcha.set({
          uri: response.captcha,
          token: response.token
        });
        this.loadingCaptcha.set(false);
      });
  }

  onCancel(): void {
    this.complete.emit({ reason: 'cancel' });
  }

  onSignup(): void {
    const password = this.signup.controls.password.value ?? '';
    const confirm = this.signup.controls.passwordconfirm.value ?? '';

    if (password !== confirm) {
      this.signup.controls.passwordconfirm.setErrors({ match: true });
    } else {
      const confirmControl = this.signup.controls.passwordconfirm;
      const currentErrors: ValidationErrors | null = confirmControl.errors;
      if (currentErrors?.['match']) {
        delete currentErrors['match'];
        confirmControl.setErrors(
          Object.keys(currentErrors).length ? currentErrors : null
        );
      }
    }

    this.signup.markAllAsTouched();

    if (this.signup.valid) {
      const token = this.captcha().token;
      if (!token) return;
      this.userService
        .signupVerify(this.signup.getRawValue(), token)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (response: any) => {
            this.complete.emit({ reason: 'signup', user: response });
          },
          error: (response: any) => {
            if (response.status === 401) {
              this.getCaptcha();
            } else if (response.status === 403) {
              this.signup.controls.captchaText.setErrors({ invalid: true });
            } else if (response.status === 409) {
              this.captcha.set({});
              this.signup.controls.username.setErrors({ exists: true });
            } else if (response.status === 400) {
              this.passwordErrorMessages.set([response.error]);
              this.signup.controls.password.setErrors({ policy: true });
            }
          }
        });
    }
  }

  getPasswordErrorMessages(errors: any): string[] {
    return errors?.['required'] ? ['Password is required'] : [];
  }
}
