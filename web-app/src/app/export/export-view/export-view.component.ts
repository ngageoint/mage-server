import { Component, DestroyRef, OnInit, TemplateRef, computed, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgPlural, NgPluralCase } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatCardModule } from '@angular/material/card';
import { MatChipsModule } from '@angular/material/chips';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { ExportService } from '../export.service';
import moment from 'moment';
import { EventService } from 'src/app/event/event.service';
import { SidebarService } from 'src/app/sidebar/sidebar.service';
import { SessionService } from '../../http/session.service';
import { LocalStorageService } from '../../http/local-storage.service';
import { Export, ExportStatus, FormProjection } from '../entities.export';
import { Condition } from '../../entities/observation/filter/entities.observation.filter';
import { Team } from '../../entities/team/entities.team';
import { Form } from '../../entities/event/entities.event';

type ConditionTerm = { field: string, operator: string, value?: string }

@Component({
  selector: 'export-view',
  templateUrl: 'export-view.component.html',
  styleUrls: ['./export-view.component.scss'],
  imports: [
    NgPlural, NgPluralCase, A11yModule,
    MatToolbarModule, MatIconModule, MatButtonModule, MatTooltipModule, MatCardModule,
    MatChipsModule, MatProgressSpinnerModule, MatExpansionModule, MatCheckboxModule, MatDialogModule
  ]
})
export class ExportViewComponent implements OnInit {
  readonly item = input.required<Export>()
  readonly closed = output<void>()

  readonly deleteDialog = viewChild.required<TemplateRef<void>>('deleteDialog')

  private readonly destroyRef = inject(DestroyRef)
  readonly exportService = inject(ExportService)
  private readonly dialog = inject(MatDialog)
  private readonly eventService = inject(EventService)
  private readonly sidebarService = inject(SidebarService)
  private readonly localStorageService = inject(LocalStorageService)

  readonly currentItem = linkedSignal(() => this.item())

  protected readonly exportStatus = ExportStatus
  readonly token: string | null

  private readonly summaryBounds = computed(() => {
    const item = this.currentItem()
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

  formProjections: FormProjection[] = []
  readonly memberFilterLabels = signal<{ type: 'team' | 'user', name: string }[]>([])

  private eventForms: Form[] = []

  constructor() {
    this.token = inject(SessionService).getToken()
  }

  ngOnInit(): void {
    const event = this.eventService.getEventById(this.currentItem().options.event?.id)
    const forms: Form[] = event?.forms || []
    this.eventForms = forms

    const teamIds: string[] = [...new Set([
      ...(this.currentItem().options?.filter?.observations?.teamIsAnyOf || []),
      ...(this.currentItem().options?.filter?.locations?.teamIsAnyOf || [])
    ])]
    const userIds: string[] = [...new Set([
      ...(this.currentItem().options?.filter?.observations?.userIsAnyOf || []),
      ...(this.currentItem().options?.filter?.locations?.userIsAnyOf || [])
    ])]
    if (teamIds.length || userIds.length) {
      const teams: Team[] = event?.teams || []
      const teamLabels = teams
        .filter(team => teamIds.includes(String(team.id)))
        .map(team => ({ type: 'team' as const, name: team.name }))

      if (userIds.length) {
        this.eventService.getMembers(event.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(users => {
          const userLabels = users
            .filter(user => userIds.includes(user.id))
            .map(user => ({ type: 'user' as const, name: user.displayName || user.username }))
          this.memberFilterLabels.set([...teamLabels, ...userLabels])
        })
      } else {
        this.memberFilterLabels.set(teamLabels)
      }
    }

    this.formProjections = forms
      .filter(form => !form.archived)
      .map(form => {
        const fieldProjections = form.fields
          .filter(field => !field.archived)
          .filter(field => field.type !== 'attachment')
          .sort((a, b) => a.id - b.id)
          .map(field => {
            let selected = true
            const projection = this.currentItem().options?.filter?.observations?.projection
            if (projection) {
              const projectedForm = projection.find(projection => projection.formId === form.id)
              selected = projectedForm?.fields.includes(field.name) ?? false
            }

            return {
              field,
              selected
            }
          })

        return {
          form,
          selected: fieldProjections.every(field => field.selected),
          selectedCount: fieldProjections.filter(field => field.selected).length,
          fieldProjections
        }
      })

    this.exportService.exports$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (exports => {
        const item = exports.find(e => e.id === this.currentItem().id)
        if (item) {
          this.currentItem.set(item)
        }
      })
    })
  }

  deleteExport(e: Export): void {
    this.dialog.open(this.deleteDialog()).afterClosed().subscribe(result => {
      if (result === 'delete') {
        this.exportService.deleteExport(e.id).subscribe(() => {
          this.sidebarService.viewExport(null)
        })
      }
    })
  }

  onClose(): void {
    this.closed.emit()
  }

  allFieldsSelected(formProjection: FormProjection): boolean {
    if (formProjection.fieldProjections.length === 0) {
      return false
    }

    return formProjection.fieldProjections.every(field => field.selected)
  }

  someFieldsSelected(formProjection: FormProjection): boolean {
    if (formProjection.fieldProjections.length === 0) {
      return false
    }

    const allSelected = this.allFieldsSelected(formProjection)
    const someSelected = formProjection.fieldProjections.some(field => field.selected)
    return !allSelected && someSelected
  }

  noFieldsSelected(formProjection: FormProjection): boolean {
    if (formProjection.fieldProjections.length === 0) {
      return true
    }

    return !formProjection.fieldProjections.some(field => field.selected)
  }

  formatSummaryDate(timestamp: number): string {
    if (this.localStorageService.getTimeZoneView() === 'gmt') {
      return moment(timestamp).utc().format('MMM D YYYY h:mm A z')
    }
    return moment(timestamp).format('MMM D YYYY h:mm A')
  }

  compare(timestamp1: number | null, timestamp2: number | null, operator: (t1: number, t2: number) => number): number | null {
    if (timestamp1 == null && timestamp2 == null) return null
    if (timestamp1 == null) return timestamp2
    if (timestamp2 == null) return timestamp1

    return operator(timestamp1, timestamp2)
  }

  get hasObservationFilter(): boolean {
    return this.keywordFilter !== null || this.conditionGroups.length > 0
  }

  get keywordFilter(): string | null {
    const keyword = this.currentItem().options?.filter?.observations?.fieldFilter?.keyword
    return keyword?.length ? keyword : null
  }

  get conditionGroups(): ConditionTerm[][] {
    const condition = this.currentItem().options?.filter?.observations?.fieldFilter?.condition
    if (!condition) return []
    return this.parseConditionGroups(condition)
  }

  private parseConditionGroups(condition: Condition): ConditionTerm[][] {
    if ('and' in condition) {
      return condition.and.map(c => this.parseOrGroup(c)).filter(g => g.length > 0)
    }
    const group = this.parseOrGroup(condition)
    return group.length > 0 ? [group] : []
  }

  private parseOrGroup(condition: Condition): ConditionTerm[] {
    if ('or' in condition) {
      return condition.or.map(c => this.formatSimpleCondition(c)).filter((t): t is ConditionTerm => t !== null)
    }
    const term = this.formatSimpleCondition(condition)
    return term ? [term] : []
  }

  private formatSimpleCondition(condition: Condition): ConditionTerm | null {
    if ('and' in condition || 'or' in condition) return null

    const field = this.eventForms
      .find(form => form.id === condition.formId)?.fields
      .find(field => field.name === condition.field)

    if (!field) return null

    const operator = this.operatorDisplay(condition.operator)
    if (!('value' in condition)) {
      return { field: field.title, operator }
    }
    return { field: field.title, operator, value: String(condition.value) }
  }

  private operatorDisplay(operator: string): string {
    const displayMap: Record<string, string> = {
      '=': 'is', '!=': 'is not', 'LIKE': 'contains',
      'IS NULL': 'is empty', 'IS NOT NULL': 'is not empty',
      '>': '>', '>=': '>=', '<': '<', '<=': '<=',
      'IN': 'is one of', 'NOT IN': 'is not one of', 'BETWEEN': 'is between',
    }
    return displayMap[operator] || operator
  }
}
