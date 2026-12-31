import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { COMMA, ENTER } from '@angular/cdk/keycodes'
import { MatAutocompleteModule, MatAutocompleteSelectedEvent } from '@angular/material/autocomplete'
import { MatButtonModule } from '@angular/material/button'
import { MatChipsModule } from '@angular/material/chips'
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog'
import { MatFormFieldModule } from '@angular/material/form-field'
import { MatIconModule } from '@angular/material/icon'
import { MatInputModule } from '@angular/material/input'
import { MatSelectModule } from '@angular/material/select'
import { catchError, of } from 'rxjs'
import moment from 'moment'
import { User } from '@ngageoint/mage.web-core-lib/user'
import { DatetimePickerComponent } from '../datetime-picker/datetime-picker.component'
import { EventService } from '../event/event.service'
import { FilterService } from './filter.service'
import { DEFAULT_OBSERVATION_FILTER, FilterChoice, INTERVAL_CHOICES, Interval } from './filter.types'
import { Form, MageEvent } from '../entities/event/entities.event'
import { Team } from '../entities/team/entities.team'
import { MemberFilterSelection } from '../event/event-member-filter.component'

@Component({
  selector: 'unified-filter-dialog',
  templateUrl: './unified-filter-dialog.component.html',
  styleUrls: ['./unified-filter-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [
    ReactiveFormsModule,
    DatetimePickerComponent,
    MatAutocompleteModule,
    MatButtonModule,
    MatChipsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule
  ]
})
export class UnifiedFilterDialogComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef)
  private readonly eventService = inject(EventService)
  private readonly filterService = inject(FilterService)
  readonly dialogRef = inject(MatDialogRef<UnifiedFilterDialogComponent>)

  readonly separatorKeysCodes: number[] = [ENTER, COMMA]
  readonly intervalChoices = INTERVAL_CHOICES
  readonly localOffset = moment().format('Z')

  events = signal<MageEvent[]>([])
  selectedEvent = signal<MageEvent | null>(null)
  eventMembers = signal<User[]>([])

  selectedTeams = signal<Team[]>([])
  selectedUsers = signal<User[]>([])
  selectedForms = signal<Form[]>([])

  teamInputControl = new FormControl('')
  userInputControl = new FormControl('')
  formInputControl = new FormControl('')

  teamQuery = signal('')
  userQuery = signal('')
  formQuery = signal('')

  intervalChoice = signal<FilterChoice>(DEFAULT_OBSERVATION_FILTER.timeInterval.choice!)
  timeZone = signal<'local' | 'gmt'>('local')
  defaultStartDate: Date = moment().startOf('day').toDate()
  defaultEndDate: Date = moment().endOf('day').toDate()
  startDate: Date = this.defaultStartDate
  endDate: Date = this.defaultEndDate
  customRangeError = signal<string | null>(null)

  availableTeams = computed<Team[]>(() => {
    const teams = this.selectedEvent()?.teams ?? []
    const chosen = new Set(this.selectedTeams().map(t => t.id))
    const q = this.teamQuery().trim().toLowerCase()
    return teams.filter(t => !chosen.has(t.id) && (!q || t.name.toLowerCase().includes(q)))
  })

  availableUsers = computed<User[]>(() => {
    const chosen = new Set(this.selectedUsers().map(u => u.id))
    const q = this.userQuery().trim().toLowerCase()
    return this.eventMembers()
      .filter(u => !chosen.has(u.id) && (!q || (u.displayName ?? u.username ?? '').toLowerCase().includes(q)))
      .sort((a, b) => (a.displayName ?? '').localeCompare(b.displayName ?? ''))
  })

  availableForms = computed<Form[]>(() => {
    const forms = (this.selectedEvent()?.forms ?? []).filter(f => !f.archived)
    const chosen = new Set(this.selectedForms().map(f => f.id))
    const q = this.formQuery().trim().toLowerCase()
    return forms.filter(f => !chosen.has(f.id) && (!q || f.name.toLowerCase().includes(q)))
  })

  ngOnInit(): void {
    const currentEvent = this.filterService.getEvent()
    if (currentEvent) {
      this.selectedEvent.set(currentEvent)
      this.events.set([currentEvent])
    }

    const obsFilter = this.filterService.getObservationFilter()
    const savedInterval = obsFilter?.timeInterval
    this.intervalChoice.set(savedInterval?.choice ?? DEFAULT_OBSERVATION_FILTER.timeInterval.choice!)
    this.timeZone.set(savedInterval?.options?.localTime === false ? 'gmt' : 'local')
    this.defaultStartDate = savedInterval?.options?.startDate ? new Date(savedInterval.options.startDate) : moment().startOf('day').toDate()
    this.defaultEndDate = savedInterval?.options?.endDate ? new Date(savedInterval.options.endDate) : moment().endOf('day').toDate()
    this.startDate = this.defaultStartDate
    this.endDate = this.defaultEndDate

    if (currentEvent) {
      const teamIds = new Set(obsFilter?.memberFilter?.teamIds ?? [])
      const formIds = new Set(obsFilter?.formIds ?? [])
      this.selectedTeams.set((currentEvent.teams ?? []).filter(t => teamIds.has(t.id)))
      this.selectedForms.set((currentEvent.forms ?? []).filter(f => !f.archived && formIds.has(f.id)))
      this.loadMembers(currentEvent.id, obsFilter?.memberFilter?.userIds ?? [])
    }

    this.eventService.query({ state: 'active' })
      .pipe(catchError(() => of(currentEvent ? [currentEvent] : [])), takeUntilDestroyed(this.destroyRef))
      .subscribe((result: any) => {
        const list: MageEvent[] = Array.isArray(result) ? result : (result?.items ?? [])
        if (list.length) {
          this.events.set(list)
          const active = currentEvent ? list.find(e => e.id === currentEvent.id) ?? currentEvent : list[0]
          if (active && (!this.selectedEvent() || this.selectedEvent()?.id === active.id)) {
            this.selectedEvent.set(active)
          }
        }
      })

    this.teamInputControl.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(v => {
      this.teamQuery.set(typeof v === 'string' ? v : '')
    })
    this.userInputControl.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(v => {
      this.userQuery.set(typeof v === 'string' ? v : '')
    })
    this.formInputControl.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(v => {
      this.formQuery.set(typeof v === 'string' ? v : '')
    })
  }

  onEventChange(event: MageEvent): void {
    if (event?.id === this.selectedEvent()?.id) return
    this.selectedEvent.set(event)
    this.selectedTeams.set([])
    this.selectedUsers.set([])
    this.selectedForms.set([])
    this.teamInputControl.setValue('')
    this.userInputControl.setValue('')
    this.formInputControl.setValue('')
    this.eventMembers.set([])
    if (event) {
      this.loadMembers(event.id, [])
    }
  }

  private loadMembers(eventId: number, initialUserIds: string[]): void {
    this.eventService.getMembers(eventId)
      .pipe(catchError(() => of([] as User[])), takeUntilDestroyed(this.destroyRef))
      .subscribe((page: any) => {
        const members: User[] = Array.isArray(page) ? page : (page?.items ?? [])
        this.eventMembers.set(members)
        if (initialUserIds.length) {
          const idSet = new Set(initialUserIds)
          this.selectedUsers.set(members.filter(u => idSet.has(u.id)))
        }
      })
  }

  onTeamSelected(event: MatAutocompleteSelectedEvent): void {
    const team: Team = event.option.value
    if (team && !this.selectedTeams().some(t => t.id === team.id)) {
      this.selectedTeams.set([...this.selectedTeams(), team])
    }
    this.teamInputControl.setValue('')
  }

  removeTeam(team: Team): void {
    this.selectedTeams.set(this.selectedTeams().filter(t => t.id !== team.id))
  }

  onUserSelected(event: MatAutocompleteSelectedEvent): void {
    const user: User = event.option.value
    if (user && !this.selectedUsers().some(u => u.id === user.id)) {
      this.selectedUsers.set([...this.selectedUsers(), user])
    }
    this.userInputControl.setValue('')
  }

  removeUser(user: User): void {
    this.selectedUsers.set(this.selectedUsers().filter(u => u.id !== user.id))
  }

  onFormSelected(event: MatAutocompleteSelectedEvent): void {
    const form: Form = event.option.value
    if (form && !this.selectedForms().some(f => f.id === form.id)) {
      this.selectedForms.set([...this.selectedForms(), form])
    }
    this.formInputControl.setValue('')
  }

  removeForm(form: Form): void {
    this.selectedForms.set(this.selectedForms().filter(f => f.id !== form.id))
  }

  onStartDate(date: Date): void {
    this.startDate = date
    this.customRangeError.set(null)
  }

  onEndDate(date: Date): void {
    this.endDate = date
    this.customRangeError.set(null)
  }

  onTimezone(): void {
    this.timeZone.update(tz => tz === 'gmt' ? 'local' : 'gmt')
    this.customRangeError.set(null)
  }

  compareEvents = (a: MageEvent | null, b: MageEvent | null): boolean => a?.id === b?.id
  compareIntervalChoices = (a: FilterChoice, b: FilterChoice): boolean => a?.filter === b?.filter
  emptyDisplay = (): string => ''

  onFilter(): void {
    const interval = this.buildTimeInterval()
    if (!interval) return

    const chosenEvent = this.selectedEvent()
    if (chosenEvent && chosenEvent.id !== this.filterService.getEvent()?.id) {
      this.filterService.setEvent(chosenEvent)
    }

    const teamIds = this.selectedTeams().map(t => t.id)
    const userIds = this.selectedUsers().map(u => u.id)
    const memberFilter: MemberFilterSelection | null = (teamIds.length || userIds.length)
      ? { teamIds, userIds }
      : null
    const formIds = this.selectedForms().map(f => f.id)

    const currentObs = this.filterService.getObservationFilter()
    this.filterService.setObservationFilter({
      memberFilter,
      formIds: formIds.length ? formIds : undefined,
      hasAttachments: currentObs?.hasAttachments ?? false,
      isUserFavorite: currentObs?.isUserFavorite ?? false,
      isFlaggedImportant: currentObs?.isFlaggedImportant ?? false,
      timeInterval: interval
    }, currentObs?.fieldFilter?.condition)

    this.filterService.setLocationFilter({
      memberFilter,
      timeInterval: interval
    })

    this.dialogRef.close(true)
  }

  onCancel(): void {
    this.dialogRef.close(false)
  }

  private buildTimeInterval(): Interval | null {
    const choice = this.intervalChoice()
    if (choice.filter !== 'custom') {
      return { choice }
    }
    const localTime = this.timeZone() === 'local'
    const start = this.startDate
    const end = this.endDate
    if (!(start instanceof Date) || isNaN(start.getTime()) || !(end instanceof Date) || isNaN(end.getTime())) {
      this.customRangeError.set('Enter valid start and end dates and times.')
      return null
    }
    if (start.getTime() > end.getTime()) {
      this.customRangeError.set('Start time must be before end time.')
      return null
    }
    return { choice, options: { startDate: start, endDate: end, localTime } }
  }
}
