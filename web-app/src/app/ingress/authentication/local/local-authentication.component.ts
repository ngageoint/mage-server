import { Component, ElementRef, input, output, SecurityContext, viewChild, signal, inject, effect } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { LinkGenerator } from '../../../contact/utilities/link-generator'
import { animate, style, transition, trigger } from '@angular/animations';
import { Api, AuthenticationStrategy } from '../../../../app/api/api.entity';
import { UserService } from '../../../user/user.service';
import { DomSanitizer } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';

@Component({
  selector: 'local-authentication',
  templateUrl: './local-authentication.component.html',
  styleUrls: ['./local-authentication.component.scss'],
  imports: [
    MatFormFieldModule,
    MatIconModule,
    ReactiveFormsModule,
    MatInputModule,
    MatButtonModule
  ]
})
export class LocalAuthenticationComponent {
  readonly api = input<Api>();
  readonly strategy = input<AuthenticationStrategy>();
  readonly landing = input<boolean>();

  readonly signup = output<void>();
  readonly authenticated = output<any>();

  private readonly errorElement = viewChild<ElementRef>('errorElement');

  readonly showPassword = signal(false);

  readonly authenticationForm = new FormGroup({
    username: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    password: new FormControl('', { nonNullable: true, validators: [Validators.required] })
  })

  readonly error = signal<{ title: string, message: string | null } | undefined>(undefined);

  private readonly router = inject(Router);
  private readonly userService = inject(UserService);
  private readonly sanitizer = inject(DomSanitizer);

  constructor() {
    effect(() => {
      if (this.error()) {
        this.errorElement()?.nativeElement.scrollIntoView({ behavior: 'smooth' });
      }
    });
  }

  onSignin(): void {
    if (this.authenticationForm.invalid) {
      return
    }

    const { username, password } = this.authenticationForm.getRawValue()

    this.userService.signin(username, password).subscribe({
      next: (response) => {
        this.authenticated.emit(response)
      },
      error: (response: any) => {
        let message = response.error || 'Please check your username and password and try again.'
        const contactInfo = this.api()?.contactInfo
        if (contactInfo?.email || contactInfo?.phone) {
          const email = LinkGenerator.emailLink(contactInfo, response.error, username, this.strategy())

          const phone = LinkGenerator.phoneLink(contactInfo)
          message = `${message} Should you need further assistance you may contact your Mage administrator via ${[`<a href="${email}">email</a>`, `<a href="${phone}">phone</a>`].join(' or ')}.`
        }

        this.error.set({
          title: 'Error Signing In',
          message: this.sanitizer.sanitize(SecurityContext.HTML, message)
        })
      }
    })
  }

  onSignup(): void {
    this.signup.emit()
  }

  onAboutClick(): void {
    this.router.navigate(['about']);
  }
}
