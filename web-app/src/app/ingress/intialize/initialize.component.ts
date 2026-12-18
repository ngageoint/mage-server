import { Component, DestroyRef, output, signal, inject } from '@angular/core';
import { switchMap } from 'rxjs';
import { PasswordStrength, passwordStrengthScores } from '../../entities/password/password';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { zxcvbn, zxcvbnOptions } from '@zxcvbn-ts/core'
import { InitializeService } from './initialize.service';
import { UserService } from '../../user/user.service';
import { User } from 'core-lib-src/user';
import * as zxcvbnCommonPackage from '@zxcvbn-ts/language-common'
import * as zxcvbnEnPackage from '@zxcvbn-ts/language-en'
import { animate, style, transition, trigger } from '@angular/animations';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

zxcvbnOptions.setOptions({
  dictionary: {
    ...zxcvbnCommonPackage.dictionary,
    ...zxcvbnEnPackage.dictionary,
  },
  graphs: zxcvbnCommonPackage.adjacencyGraphs,
  translations: zxcvbnEnPackage.translations,
})

export interface InitializedEvent {
  token: string
}

@Component({
    selector: 'initialize',
    templateUrl: './initialize.component.html',
    styleUrls: ['./initialize.component.scss'],
    imports: [
      MatFormFieldModule,
      MatInputModule,
      ReactiveFormsModule,
      MatButtonModule,
      MatProgressBarModule
    ]
})
export class InitializeComponent {
  readonly initialized = output<InitializedEvent>();
  readonly passwordStrength = signal<PasswordStrength | undefined>(undefined);

  readonly accountForm = new FormGroup({
    username: new FormControl<string>('', {nonNullable: true, validators: [Validators.required]}),
    password: new FormControl<string>('', {nonNullable: true, validators: [Validators.required]}),
    passwordconfirm: new FormControl<string>('', {nonNullable: true, validators: [Validators.required]}),
    accessCode: new FormControl<string>('', {nonNullable: true, validators: [Validators.required]})
  })

  readonly error = signal<{
    title: string,
    message: string
  } | undefined>(undefined);

  private readonly userService = inject(UserService);
  private readonly initializeService = inject(InitializeService);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    this.accountForm.controls.password.valueChanges.pipe(takeUntilDestroyed())
    .subscribe((password: string) => {
      this.onPasswordChanged(password)
    })
  }

  onPasswordChanged(password: string) {
    if (password && password.length > 0) {
      const score = password?.length ? zxcvbn(password, [this.accountForm.getRawValue().username]).score : 0;
      this.passwordStrength.set(passwordStrengthScores[score]);
    } else {
      this.passwordStrength.set(passwordStrengthScores[0])
    }
  }

  onInitialize(): void {
    const { username, password, passwordconfirm, accessCode } = this.accountForm.getRawValue()

    if (password !== passwordconfirm) {
      this.accountForm.controls.password.setErrors({
        match: true
      });
    } else {
      if (password.length < 1) {
        this.accountForm.controls.password.setErrors({ required: true });
      } else {
        this.accountForm.controls.password.setErrors(null);
      }
    }
    this.accountForm.markAllAsTouched()

    if (this.accountForm.invalid) {
      return
    }

    this.initializeService.initialize(username, password, accessCode).pipe(
      switchMap(() => this.userService.signin(username, password)),
      switchMap((response: { user: User, token: string }) => this.userService.authorize(response.token, accessCode)),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: (response: { user: User, token: string }) => {
        this.initialized.emit({ token: response.token })
      },
      error: (response: any) => {
        this.error.set({
          title: 'Could not create account',
          message: response.error
        })
      }
    })
  }
}
