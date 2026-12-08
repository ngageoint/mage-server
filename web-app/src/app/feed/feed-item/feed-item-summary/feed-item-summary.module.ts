import { NgModule } from '@angular/core'
import { CommonModule } from '@angular/common'
import { MatIconModule } from '@angular/material/icon'
import { MatCardModule } from '@angular/material/card'
import { MatRippleModule } from '@angular/material/core'
import { FeedItemSummaryComponent } from './feed-item-summary.component'
import { MomentModule } from '../../../moment/moment.module'
import { StaticIconModule } from '@ngageoint/mage.web-core-lib/static-icon'

@NgModule({
  declarations: [],
  exports: [FeedItemSummaryComponent],
  imports: [
    CommonModule,
    MatIconModule,
    MatCardModule,
    MatRippleModule,
    MomentModule,
    StaticIconModule,
    FeedItemSummaryComponent
  ]
})
export class FeedItemSummaryModule { }
