import { Component, computed, input, inject } from '@angular/core';
import { NgPlural, NgPluralCase } from '@angular/common';
import { MatRippleModule } from '@angular/material/core';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { SessionService } from '../../http/session.service';
import { Export, ExportStatus, getSummaryBounds } from '../entities.export';
import { MomentModule } from '../../moment/moment.module';

@Component({
  selector: 'export-list-item',
  templateUrl: 'export-list-item.component.html',
  styleUrls: ['./export-list-item.component.scss'],
  imports: [NgPlural, NgPluralCase, MatRippleModule, MatProgressSpinnerModule, MatIconModule, MatButtonModule, MomentModule]
})
export class ExportListItemComponent {
  readonly item = input.required<Export>()

  protected readonly exportStatus = ExportStatus

  private readonly summaryBounds = computed(() => {
    return getSummaryBounds(this.item())
  })

  protected readonly summaryStart = computed(() => this.summaryBounds().start)
  protected readonly summaryEnd = computed(() => this.summaryBounds().end)

  protected readonly token = inject(SessionService).getToken()
}
