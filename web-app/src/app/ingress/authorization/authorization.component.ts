import { Component, input, output, inject } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { UserService } from '../../user/user.service';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';

export interface AuthorizationEvent {
  token: string
}

@Component({
    selector: 'authorization',
    templateUrl: './authorization.component.html',
    styleUrls: ['./authorization.component.scss'],
    imports: [
      MatFormFieldModule,
      MatInputModule,
      MatButtonModule,
      ReactiveFormsModule
    ]
})
export class AuthorizationComponent {
  readonly token = input.required<string>();
  readonly compact = input<boolean>(false);
  readonly authorized = output<AuthorizationEvent>();

  readonly deviceId = new FormControl('', { nonNullable: true, validators: [Validators.required]})

  private readonly userService = inject(UserService);

  authorize(): void {
    this.deviceId.setErrors(null)
    this.userService.authorize(this.token(), this.deviceId.value).subscribe({
      next: (response) => {
         this.authorized.emit({ token: response.token })
      },
      error: () => {
        this.deviceId.setErrors({ invalid: true})
      }
    })
  }
}
