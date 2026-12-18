import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LandingComponent } from './landing.component';
import { InfoComponent } from './info.component';
import { RouterModule, Routes } from '@angular/router';
import { ApiResolver } from '../api/api.resolver';
import { IngressComponent } from '../ingress/ingress.component';
import { NoSessionGuard } from '../ingress/no-session-guard.service';

const routes: Routes = [{
  path: '',
  component: LandingComponent,
  canActivate: [NoSessionGuard],
  resolve: {
    api: ApiResolver
  }
}];

@NgModule({
  declarations: [
    LandingComponent,
    InfoComponent
  ],
  imports: [
    CommonModule,
    IngressComponent,
    RouterModule.forChild(routes)
  ],
  exports: [ RouterModule ]
})
export class LandingModule { }