import { Component, input, output, inject, signal } from '@angular/core'
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms'
import { Api, AuthenticationStrategy } from '../../../api/api.entity'
import { UserService } from '../../../user/user.service'
import { LinkGenerator } from '../../../contact/utilities/link-generator'
import { AuthenticationButtonComponent } from '../button/authentication-button.component'
import { MatFormFieldModule } from '@angular/material/form-field'
import { MatInputModule } from '@angular/material/input'

@Component({
    selector: 'ldap-authentication',
    templateUrl: './ldap-authentication.component.html',
    styleUrls: ['./ldap-authentication.component.scss'],
    imports: [
      AuthenticationButtonComponent,
      MatFormFieldModule,
      MatInputModule,
      ReactiveFormsModule
    ]
  })

export class LdapAuthenticationComponent {
  readonly api = input.required<Api>();
  readonly strategy = input.required<AuthenticationStrategy>();

  // Identify the type
  readonly authenticated = output<any>();
  
  readonly authenticationForm = new FormGroup({
    username: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    password: new FormControl('', {nonNullable: true, validators: [Validators.required]})
  })
  
  readonly contact = signal<string | undefined>(undefined);
  readonly error = signal<{title: string, message: string} | undefined> (undefined);

  private readonly userService = inject(UserService);

  onSignin(): void {
    if (this.authenticationForm.invalid) {
      return
    }

    const { username, password } = this.authenticationForm.getRawValue();
    this.userService.ldapSignin(username, password).subscribe({
      next: (response: any) => {
        this.authenticated.emit(response)
      },
      error: (response: any) => {
        this.error.set({
          title: 'Error Signing In',
          message: response.error || 'Please check your username and password and try again.'
        })

        const email = LinkGenerator.emailLink(this.api()?.contactInfo, response.error, username, this.strategy())
        const phone = LinkGenerator.phoneLink(this.api()?.contactInfo)
        this.contact.set(`Should you need futher assistance you may contact your Mage administrator via ${[`<a href=${email}>email</a>`, `<a href=${phone}>phone</a>`].join(' or ')}.`)
      }
    }) 
  }
}
