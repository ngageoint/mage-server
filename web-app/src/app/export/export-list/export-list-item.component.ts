import { Component, computed, input } from '@angular/core';
import { NgPlural, NgPluralCase } from '@angular/common';
import { MatRippleModule } from '@angular/material/core';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import moment from 'moment';
import { SessionService } from '../../http/session.service';
import { Export, ExportStatus } from '../entities.export';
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
  protected readonly token: string

  private readonly summaryBounds = computed(() => {
    const item = this.item()
    const observationStart = moment(item.summary?.observations?.startTimestamp || null)
    const observationEnd = moment(item.summary?.observations?.endTimestamp || null)
    const locationStart = moment(item.summary?.locations?.startTimestamp || null)
    const locationEnd = moment(item.summary?.locations?.endTimeStamp || null)

    return {
      start: this.compare(
        observationStart.isValid() ? observationStart.valueOf() : null,
        locationStart.isValid() ? locationStart.valueOf() : null,
        Math.min
      ),
      end: this.compare(
        observationEnd.isValid() ? observationEnd.valueOf() : null,
        locationEnd.isValid() ? locationEnd.valueOf() : null,
        Math.max
      )
    }
  })

  protected readonly summaryStart = computed(() => this.summaryBounds().start)
  protected readonly summaryEnd = computed(() => this.summaryBounds().end)

  constructor(sessionService: SessionService) {
    this.token = sessionService.getToken()
  }

  compare(timestamp1: number | null, timestamp2: number | null, operator: (t1: number, t2: number) => number): number | null {
    if (timestamp1 == null && timestamp2 == null) return null
    if (timestamp1 == null) return timestamp2
    if (timestamp2 == null) return timestamp1

    return operator(timestamp1, timestamp2)
  }
}
