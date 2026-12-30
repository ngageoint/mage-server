import { Component, inject } from '@angular/core';
import { ApiService } from 'mage-web-app/api/api.service';
import { Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';

@Component({
    selector: 'landing',
    templateUrl: './landing.component.html',
    styleUrls: ['./landing.component.scss'],
    imports: [ ]
})
export class LandingComponent {
  private readonly router = inject(Router);
  private readonly apiService = inject(ApiService);

  protected readonly api = toSignal(this.apiService.getApi());

  onIngress(): void {
    this.router.navigate(['home'])
  }
}
