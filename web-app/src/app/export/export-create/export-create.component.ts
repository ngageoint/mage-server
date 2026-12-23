import { Component, inject, output, signal, viewChild, computed } from '@angular/core';
import { AsyncPipe, DecimalPipe, NgClass } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { FormsModule, ReactiveFormsModule, AbstractControl, FormControl, ValidationErrors } from '@angular/forms';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatAutocompleteModule, MatAutocompleteSelectedEvent } from '@angular/material/autocomplete';
import { MatChipsModule, MatChipSelectionChange } from '@angular/material/chips';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { MatListModule } from '@angular/material/list';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatDividerModule } from '@angular/material/divider';
import { ExportService } from '../export.service';
import moment from 'moment';
import { FilterService } from '../../filter/filter.service';
import { FilterChoice, INTERVAL_CHOICES } from '../../filter/filter.types';
import { MageEvent as FilterEvent, Form } from '../../entities/event/entities.event';
import { Export, ExportFormat, ExportFormProjection, ExportRequest, FormProjection } from '../entities.export';
import { Condition, ObservationFieldFilter } from '../../entities/observation/filter/entities.observation.filter'
import { EventMemberFilterComponent, MemberFilterSelection } from '../../event/event-member-filter.component';
import { catchError, debounceTime, EMPTY, map, Observable, startWith, Subject, switchMap } from 'rxjs';
import { EventService } from '../../event/event.service';
import { ObservationService, ObservationsPage, ObservationsPageRequestOptions } from '../../observation/observation.service';
import { SessionService } from '../../http/session.service';
import { LocationService } from '../../user/location/location.service';
import { ObservationFieldFilterComponent } from '../../observation/observation-filter/observation-field-filter.component';
import { ObservationPreviewItemComponent } from './observation-preview-item.component';
import { DatetimePickerComponent } from '../../datetime-picker/datetime-picker.component';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

const EXPORT_FORMATS: ExportFormatOption[] = [
  {
    text: 'CSV',
    value: ExportFormat.CSV
  }, {
    text: 'KML',
    value: ExportFormat.KML
  }, {
    text: 'GeoPackage',
    value: ExportFormat.GEOPACKAGE
  }, {
    text: 'GeoJSON',
    value: ExportFormat.GEOJSON
  }
]

type ExportFormatOption = {
  text: string
  value: ExportFormat
}

type ObservationFilterToggle = 'hasAttachments' | 'isFavorite' | 'isImportant'

const filterDefinitions = {
  members: { icon: 'group', tooltip: 'Members' },
  attachments: { icon: 'attach_file', tooltip: 'Has attachments' },
  favorites: { icon: 'favorite', tooltip: 'Favorites' },
  important: { icon: 'flag', tooltip: 'Important' },
  fieldFilters: { icon: 'tune', tooltip: 'Field filters' }
}

@Component({
  selector: 'export-create',
  templateUrl: 'export-create.component.html',
  styleUrls: ['./export-create.component.scss'],
  imports: [
    AsyncPipe, DecimalPipe, NgClass, A11yModule, FormsModule, ReactiveFormsModule,
    MatToolbarModule, MatIconModule, MatFormFieldModule, MatInputModule, MatAutocompleteModule,
    MatChipsModule, MatExpansionModule, MatTooltipModule, MatCheckboxModule, MatSelectModule,
    MatButtonModule, MatListModule, MatPaginatorModule, MatProgressSpinnerModule, MatDividerModule,
    EventMemberFilterComponent, ObservationFieldFilterComponent, ObservationPreviewItemComponent,
    DatetimePickerComponent
  ]
})
export class ExportCreateComponent{
  readonly closed = output<Export | null>()
  readonly conditionFilter = viewChild(ObservationFieldFilterComponent)

  readonly events = signal<FilterEvent[]>([]);
  readonly exportEvent = signal<FilterEvent | null>(null);
  readonly eventControl = new FormControl<FilterEvent | null>(null, (control: AbstractControl): ValidationErrors | null => {
    return control.value?.id ? null : { required: true }
  })

  filteredEvents?: Observable<FilterEvent[]>

  // Update corresponding .html template
  readonly exportObservations = signal(false);
  readonly exportLocations = signal(false);
  readonly showTypeRequiredError = signal(false);
  readonly showIncompleteConditionError = signal(false);

  readonly isFavorite = signal(false);
  readonly isImportant = signal(false);
  readonly hasAttachments = signal(false);
  readonly includeAttachments = signal(true);

  readonly exportFormats = EXPORT_FORMATS;

  readonly exportTimeOptions: FilterChoice[] = INTERVAL_CHOICES

  readonly exportFormat = signal<ExportFormat>(this.exportFormats[0].value);
  readonly defaultStartDate: Date
  readonly defaultEndDate: Date

  readonly observationExportTime = signal<string | number>(86400);
  readonly observationStartDate = signal<Date | undefined>(undefined);
  readonly observationEndDate = signal<Date | undefined>(undefined);

  readonly locationExportTime = signal<string | number>(86400);
  readonly locationStartDate = signal<Date | undefined>(undefined);
  readonly locationEndDate = signal<Date | undefined>(undefined);

  readonly formProjections = signal<FormProjection[]>([]);
  readonly filter = signal<ObservationFieldFilter | null>(null);
  readonly keywordControl = new FormControl('')
  readonly currentCondition = signal<Condition | undefined>(undefined);
  readonly memberFilter = signal<MemberFilterSelection | null>(null);
  readonly locationMemberFilter = signal<MemberFilterSelection | null>(null);

  readonly activeObservationFilters = computed<{ icon: string, tooltip: string }[]>(() => {
    const filters: { icon: string, tooltip: string }[] = [];
    const memberFilter = this.memberFilter();
    const filter = this.filter();

    if (memberFilter && (memberFilter.teamIds.length > 0 || memberFilter.userIds.length > 0)) {
      filters.push({ icon: filterDefinitions.members.icon, tooltip: this.memberFilterTooltip(memberFilter) })
    }
    if (this.hasAttachments()) filters.push(filterDefinitions.attachments)
    if (this.isFavorite()) filters.push(filterDefinitions.favorites)
    if (this.isImportant()) filters.push(filterDefinitions.important)
    if (filter && (filter.condition != null || filter.keyword)) filters.push(filterDefinitions.fieldFilters)
    return filters
  })

  readonly activeLocationFilters = computed<{ icon: string, tooltip: string }[]>(() => {
    const filters: { icon: string, tooltip: string }[] = [];
    const locationMemberFilter = this.locationMemberFilter();

    if (locationMemberFilter && (locationMemberFilter.teamIds.length > 0 || locationMemberFilter.userIds.length > 0)) {
      filters.push({ icon: filterDefinitions.members.icon, tooltip: this.memberFilterTooltip(locationMemberFilter) })
    }
    return filters
  })

  readonly showObservationPreview = signal(false);

  readonly preview = signal<ObservationsPage | undefined>(undefined)

  readonly locationPreview = signal<{ totalCount: number } | undefined>(undefined)
  readonly loadingLocationPreview = signal(true)

  readonly exportSizeWarningLimit = signal(10000);
  readonly loadingPreview = signal(true)

  readonly pageIndex = signal(0);
  readonly pageSize = signal(0);

  private readonly getObservations$ = new Subject<ObservationsPageRequestOptions>()
  private readonly getLocations$ = new Subject<{ startDate?: string, endDate?: string, users?: string[], teams?: string[] }>()

  readonly exportService = inject(ExportService)
  private readonly eventService = inject(EventService);
  private readonly filterService = inject(FilterService);
  private readonly observationService = inject(ObservationService);
  private readonly locationService = inject(LocationService);
  private readonly sessionService = inject(SessionService);

  constructor() {
    this.defaultStartDate = moment().startOf('day').toDate()
    this.defaultEndDate = moment().endOf('day').toDate()

    // re-defining injections to be used locally
    const observationFilter = this.filterService.getObservationFilter()
    const locationFilter = this.filterService.getLocationFilter()

    this.observationExportTime.set(observationFilter?.timeInterval?.choice?.filter ?? 86400)

    this.locationExportTime.set(locationFilter?.timeInterval?.choice?.filter ?? 86400)

    this.observationStartDate.set(observationFilter?.timeInterval?.options?.startDate ?? this.defaultStartDate)
    this.observationEndDate.set(observationFilter?.timeInterval?.options?.endDate ?? this.defaultEndDate)
    this.locationStartDate.set(locationFilter?.timeInterval?.options?.startDate ?? this.defaultStartDate)
    this.locationEndDate.set(locationFilter?.timeInterval?.options?.endDate ?? this.defaultEndDate)

    this.getObservations$.pipe(
      switchMap(options => {
        const event = this.exportEvent();
        return event ? this.observationService.getObservationsPage(event, options).pipe(
          catchError(() => {
            this.loadingPreview.set(false)
            return EMPTY
          })) : EMPTY}),
        takeUntilDestroyed()
    ).subscribe(result => {
      this.preview.set(result)
      this.loadingPreview.set(false)
    })

    this.getLocations$.pipe(
      switchMap(options => {
        const event = this.exportEvent();
        return event ? this.locationService.getUserLocationsCount(event, options).pipe(
          catchError(() => {
            this.loadingLocationPreview.set(false)
            return EMPTY
          })) : EMPTY}),
        takeUntilDestroyed()
    ).subscribe(result => {
      this.locationPreview.set(result)
      this.loadingLocationPreview.set(false)
    })

    this.keywordControl.valueChanges.pipe(
      debounceTime(300),
      takeUntilDestroyed()
    ).subscribe(() => this.updateFieldFilter())

    const filteredEvent = this.filterService.getEvent()
    this.eventControl.setValue(filteredEvent)
    this.setEvent(filteredEvent)

    this.hasAttachments.set(observationFilter?.hasAttachments ?? false)
    this.isFavorite.set(observationFilter?.isUserFavorite ?? false)
    this.isImportant.set(observationFilter?.isFlaggedImportant ?? false)
    this.memberFilter.set(observationFilter?.memberFilter ?? null)
    this.keywordControl.setValue(observationFilter?.fieldFilter?.keyword ?? '', { emitEvent: false })
    this.currentCondition.set(observationFilter?.fieldFilter?.condition ?? undefined)
    this.updateFieldFilter()

    this.locationMemberFilter.set(locationFilter?.memberFilter ?? null)
    
    this.refreshLocationPreview()

    this.eventService.query().subscribe((events: FilterEvent[]) => {
      this.events.set(events);
      this.filteredEvents = this.eventControl.valueChanges.pipe(
        startWith(''),
        map(value => typeof value === 'string' ? value : (value?.name ?? '')),
        map(name => name ? this.filterEvent(name) : this.events().slice())
      )
    })
  }


  onExportObservationsChange(selected: boolean): void {
    if (this.exportObservations() === selected) return
    this.exportObservations.set(selected)
    if (this.exportObservations()) {
      this.showTypeRequiredError.set(false)
      this.refreshPreview()
    }
  }

  onExportLocationsChange(selected: boolean): void {
    if (this.exportLocations() === selected) return
    this.exportLocations.set(selected)
    if (this.exportLocations()) {
      this.showTypeRequiredError.set(false)
      this.refreshLocationPreview()
    }
  }

  refreshPreview(): void {
    this.pageIndex.set(0);
    this.getObservations()
  }

  showPreview(): void {
    this.showObservationPreview.set(true);
    this.pageSize.set(10);
    this.refreshPreview()
  }

  hidePreview(): void {
    this.showObservationPreview.set(false);
    this.refreshPreview()
  }

  onObservationStartDate(date: Date): void {
    this.observationStartDate.set(date);
    this.refreshPreview()
  }

  onObservationEndDate(date: Date): void {
    this.observationEndDate.set(date);
    this.refreshPreview()
  }

  onLocationStartDate(date: Date): void {
    this.locationStartDate.set(date);
    this.refreshLocationPreview()
  }

  onLocationEndDate(date: Date): void {
    this.locationEndDate.set(date);
    this.refreshLocationPreview()
  }

  refreshLocationPreview(): void {
    this.getLocations()
  }

  getLocations(): void {
    if (!this.exportEvent() || !this.exportLocations()) return

    const options: { startDate?: string, endDate?: string, users?: string[], teams?: string[] } = {}

    const { start: locationStartDate, end: locationEndDate } = this.exportInterval(this.locationExportTime(), this.locationStartDate(), this.locationEndDate())
    if (locationStartDate) options.startDate = locationStartDate
    if (locationEndDate) options.endDate = locationEndDate

    if (this.locationMemberFilter()?.teamIds?.length) options.teams = this.locationMemberFilter()?.teamIds
    if (this.locationMemberFilter()?.userIds?.length) options.users = this.locationMemberFilter()?.userIds

    this.loadingLocationPreview.set(true)
    this.getLocations$.next(options)
  }

  submit(): void {
    const selectedEvent = this.eventControl.value

    if (this.eventControl.invalid || !selectedEvent) {
      this.eventControl.markAsTouched()
      return
    }

    if (!this.exportObservations() && !this.exportLocations()) {
      this.showTypeRequiredError.set(true);
      return
    }

    if (this.exportObservations() && this.conditionFilter()?.hasIncompleteCondition) {
      this.showIncompleteConditionError.set(true)
      return
    }
    this.showIncompleteConditionError.set(false);

    const exportRequest: ExportRequest = {
      format: this.exportFormat()
    }

    if (this.exportObservations()) {
      const { start, end } = this.exportInterval(this.observationExportTime(), this.observationStartDate(), this.observationEndDate())
      exportRequest.observations = {
        startDate: start,
        endDate: end,
        includeAttachments: this.includeAttachments()
      }
      if (this.memberFilter()?.teamIds?.length) exportRequest.observations.teams = this.memberFilter()?.teamIds
      if (this.memberFilter()?.userIds?.length) exportRequest.observations.users = this.memberFilter()?.userIds
      if (this.isFavorite()) exportRequest.observations.favorites = true
      if (this.isImportant()) exportRequest.observations.important = true
      if (this.hasAttachments()) exportRequest.observations.hasAttachments = true
      if (this.filter()?.keyword) exportRequest.observations.keyword = this.filter()?.keyword
      if (this.filter()?.condition) exportRequest.observations.condition = this.filter()?.condition

      let projection: ExportFormProjection[] | undefined
      const projectAllFields = this.formProjections().every(form => form.selected && form.fieldProjections.every(field => field.selected))
      if (!projectAllFields) {
        projection = this.formProjections()
          .filter(formProjection => {
            return formProjection.fieldProjections.some(fieldProjection => fieldProjection.selected)
          })
          .map(formProjection => {
            const fields = formProjection.fieldProjections
              .filter(fieldProjection => fieldProjection.selected)
              .map(fieldProjection => fieldProjection.field.name)

            return {
              formId: formProjection.form.id,
              fields
            }
          })
      }
      if (projection) {
        exportRequest.observations.projection = projection
      }
    }

    if (this.exportLocations()) {
      const { start, end } = this.exportInterval(this.locationExportTime(), this.locationStartDate(), this.locationEndDate())
      exportRequest.locations = {
        startDate: start,
        endDate: end
      }
      if (this.locationMemberFilter()?.teamIds?.length) exportRequest.locations.teams = this.locationMemberFilter()?.teamIds
      if (this.locationMemberFilter()?.userIds?.length) exportRequest.locations.users = this.locationMemberFilter()?.userIds
    }

    this.exportService.export(selectedEvent.id, exportRequest).subscribe((response: Export) => {
      this.closed.emit(response)
    });
  }

  cancel(): void {
    this.closed.emit(null)
  }

  onConditionChanged(condition: Condition | undefined): void {
    this.currentCondition.set(condition);
    this.updateFieldFilter()
  }

  private updateFieldFilter(): void {
    const keyword = (this.keywordControl.value || '').trim()
    const condition = this.currentCondition()
    this.filter.set((keyword || condition)
      ? { keyword: keyword || undefined, condition: condition }
      : null)
    this.refreshPreview()
  }

  onFilterToggle(toggle: ObservationFilterToggle, change: MatChipSelectionChange): void {
    if (!change.isUserInput) return
    this[toggle].set(change.selected)
    this.refreshPreview()
  }

  onMemberFilterChanged(selection: MemberFilterSelection): void {
    this.memberFilter.set((selection.teamIds.length || selection.userIds.length) ? selection : null)
    this.refreshPreview()
  }

  onLocationMemberFilterChanged(selection: MemberFilterSelection): void {
    this.locationMemberFilter.set((selection.teamIds.length || selection.userIds.length) ? selection : null)
    this.refreshLocationPreview()
  }

  onPageChange(event: PageEvent): void {
    const pageSizeChanged = event.pageSize !== this.pageSize()
    const forward = event.pageIndex > this.pageIndex()

    this.pageSize.set(event.pageSize)
    this.pageIndex.set(pageSizeChanged ? 0 : event.pageIndex)

    let page = 0;
    if (!pageSizeChanged) {
      const links = this.preview()?.links;
      page = (forward ? links?.next : links?.prev) ?? 0
    }

    this.getObservations(page)
  }

  getObservations(page = 0): void {
    if (!this.exportEvent() || !this.exportObservations()) return

    const options: ObservationsPageRequestOptions = {
      states: 'active',
      sort: 'timestamp+-1',
      populate: true,
      page,
      page_size: this.showObservationPreview() ? this.pageSize() : 1,
      include_total_count: true
    }

    const { start: observationStartDate, end: observationEndDate } = this.exportInterval(this.observationExportTime(), this.observationStartDate(), this.observationEndDate())
    if (observationStartDate) options.observationStartDate = observationStartDate
    if (observationEndDate) options.observationEndDate = observationEndDate

    const localFilter = this.filter()
    if (localFilter) options.filter = localFilter
    if (this.isFavorite()) options.favoritedBy = this.sessionService.user.id
    if (this.isImportant()) options.important = true
    if (this.hasAttachments()) options.hasAttachments = true
    if (this.memberFilter()?.teamIds?.length) options.teams = this.memberFilter()?.teamIds
    if (this.memberFilter()?.userIds?.length) options.users = this.memberFilter()?.userIds

    this.loadingPreview.set(true)
    this.getObservations$.next(options)
  }

  onEventSelected(event: MatAutocompleteSelectedEvent): void {
    this.setEvent(event.option.value as FilterEvent)
  }

  private setEvent(event: FilterEvent | null) {
    this.exportEvent.set(event);
    this.filter.set(null);
    this.currentCondition.set(undefined);
    this.conditionFilter()?.clear()
    this.keywordControl.setValue('', { emitEvent: false })
    this.memberFilter.set(null);
    this.locationMemberFilter.set(null);
    this.showObservationPreview.set(false);
    
    const forms = event?.forms || []
    this.formProjections.set(forms
      .filter((form: Form) => !form.archived)
      .map((form: Form) => {
        const projections = form.fields
          .filter(field => !field.archived)
          .filter(field => field.type !== 'attachment')
          .sort((a, b) => a.id - b.id)
          .map(field => ({ field, selected: true }))

        return {
          form,
          selected: true,
          selectedCount: projections.length,
          fieldProjections: projections
        }
      }))

    this.refreshPreview()
    this.refreshLocationPreview()
  }

  onDisplayEvent(event: FilterEvent | null): string {
    return event?.name ?? '';
  }

  private filterEvent(name: string): FilterEvent[] {
    const filterValue = name.toLowerCase();

    return this.events().filter(option => option.name.toLowerCase().startsWith(filterValue));
  }

  fieldSelected(formProjection: FormProjection): void {
    formProjection.selectedCount = formProjection.fieldProjections.filter(fieldProjection => fieldProjection.selected).length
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

  selectedAllFields(formProjection: FormProjection, selected: boolean) {
    formProjection.fieldProjections.forEach(field => (field.selected = selected))
  }

  private memberFilterTooltip(memberFilter: MemberFilterSelection): string {
    const parts: string[] = []
    if (memberFilter.teamIds.length) parts.push(`${memberFilter.teamIds.length} team${memberFilter.teamIds.length === 1 ? '' : 's'}`)
    if (memberFilter.userIds.length) parts.push(`${memberFilter.userIds.length} user${memberFilter.userIds.length === 1 ? '' : 's'}`)
    return `Members: ${parts.join(', ')}`
  }

  private exportInterval(filterValue: string | number, startDate?: Date, endDate?: Date): { start?: string, end?: string } {
    let start: string | undefined
    let end: string | undefined
    if (filterValue === 'all') {
      // no bounds
    } else if (filterValue === 'today') {
      start = moment().startOf('day').toISOString()
      end = moment().endOf('day').toISOString()
    } else if (filterValue === 'custom') {
      start = moment(startDate).toISOString()
      end = moment(endDate).toISOString()
    } else {
      start = moment().subtract(filterValue, 'seconds').toISOString()
    }

    return { start, end }
  }
}
