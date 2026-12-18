import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiService } from '../../api/api.service';
import { MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import { toSignal } from '@angular/core/rxjs-interop';
import { IngressComponent } from '../ingress.component';

@Component({
    selector: 'authentication-dialog',
    templateUrl: 'authentication-dialog.component.html',
    styleUrls: ['./authentication-dialog.component.scss'],
    imports: [
		MatDialogModule,
		IngressComponent
	]
})
export class AuthenticationDialogComponent {
	protected readonly dialogTitle = signal('Sign in to Mage')

	private readonly apiService = inject(ApiService);
	private readonly router = inject(Router);
	private readonly dialogRef = inject<MatDialogRef<AuthenticationDialogComponent>>(MatDialogRef);

	protected readonly api = toSignal(this.apiService.getApi());

	onIngress(): void {
		this.dialogRef.close()
	}

	onCancel(): void {
		this.router.navigate(['landing'])
		this.dialogRef.close()
	}
}
