import { Component, OnInit, inject, signal } from '@angular/core'
import { MatDialogRef, MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog'
import { Strategy } from '../../admin-authentication/admin-settings.model'
import { AuthenticationConfigurationService } from '../../services/admin-authentication-configuration.service'
import { MatButtonModule } from '@angular/material/button'
import { MatIconModule } from '@angular/material/icon'
import { A11yModule } from '@angular/cdk/a11y'

@Component({
    selector: 'admin-authentication-delete',
    templateUrl: './admin-authentication-delete.component.html',
    styleUrls: ['./admin-authentication-delete.component.scss'],
    imports: [
      MatDialogModule,
      MatButtonModule,
      MatIconModule,
      A11yModule
    ]
})
export class AuthenticationDeleteComponent implements OnInit {
  private readonly dialogRef: MatDialogRef<AuthenticationDeleteComponent> = inject(MatDialogRef)
  readonly strategy: Strategy = inject(MAT_DIALOG_DATA)
  private readonly authenticationConfigurationService: AuthenticationConfigurationService = inject(AuthenticationConfigurationService)

  readonly userCount = signal(0)
  readonly errorMessage = signal('')

  ngOnInit(): void {
    this.authenticationConfigurationService.countUsers(this.strategy._id).subscribe({
      next: (result: any) => {
        this.userCount.set(result?.data?.count ?? result?.count ?? 0)
      },
      error: (err: any) => {
        console.error(err)
      }
    })
  }

  close(): void {
    this.dialogRef.close('cancel')
  }

  delete(): void {
    this.authenticationConfigurationService.deleteConfiguration(this.strategy).subscribe({
      next: () => {
        this.dialogRef.close('delete')
      },
      error: (err: any) => {
        console.error(err)
        if (err?.status === 409) {
          this.errorMessage.set(err.error)
          return
        }
        this.dialogRef.close('error')
      }
    })
  }
}
