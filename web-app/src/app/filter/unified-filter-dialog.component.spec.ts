import { ComponentFixture, TestBed } from '@angular/core/testing'
import { NoopAnimationsModule } from '@angular/platform-browser/animations'
import { MatDialogRef } from '@angular/material/dialog'
import { of } from 'rxjs'
import { UnifiedFilterDialogComponent } from './unified-filter-dialog.component'
import { EventService } from '../event/event.service'
import { FilterService } from './filter.service'
import { DEFAULT_OBSERVATION_FILTER, INTERVAL_CHOICES } from './filter.types'

describe('UnifiedFilterDialogComponent', () => {
  let component: UnifiedFilterDialogComponent
  let fixture: ComponentFixture<UnifiedFilterDialogComponent>
  let dialogRef: jasmine.SpyObj<MatDialogRef<UnifiedFilterDialogComponent>>
  let eventService: jasmine.SpyObj<EventService>
  let filterService: jasmine.SpyObj<FilterService>

  const event1: any = {
    id: 1,
    name: 'Alpha Event',
    teams: [{ id: 'team-1', name: 'Team One' }],
    forms: [
      { id: 10, name: 'Route Form', archived: false },
      { id: 11, name: 'Archived Form', archived: true }
    ]
  }
  const event2: any = {
    id: 2,
    name: 'Bravo Event',
    teams: [{ id: 'team-2', name: 'Team Two' }],
    forms: [{ id: 20, name: 'Hazard Form', archived: false }]
  }

  beforeEach(async () => {
    dialogRef = jasmine.createSpyObj('MatDialogRef', ['close'])
    eventService = jasmine.createSpyObj('EventService', ['query', 'getMembers'])
    filterService = jasmine.createSpyObj('FilterService', [
      'getEvent',
      'getObservationFilter',
      'setEvent',
      'setObservationFilter',
      'setLocationFilter'
    ])

    filterService.getEvent.and.returnValue(event1)
    filterService.getObservationFilter.and.returnValue({
      ...DEFAULT_OBSERVATION_FILTER,
      memberFilter: { teamIds: ['team-1'], userIds: ['user-1'] },
      formIds: [10]
    })
    eventService.query.and.returnValue(of([event1, event2]))
    eventService.getMembers.and.callFake((id: number) =>
      of((id === 1 ? [{ id: 'user-1', displayName: 'Alice' }] : [{ id: 'user-2', displayName: 'Bob' }]) as any)
    )

    await TestBed.configureTestingModule({
      imports: [UnifiedFilterDialogComponent, NoopAnimationsModule],
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: EventService, useValue: eventService },
        { provide: FilterService, useValue: filterService }
      ]
    }).compileComponents()

    fixture = TestBed.createComponent(UnifiedFilterDialogComponent)
    component = fixture.componentInstance
    fixture.detectChanges()
  })

  it('loads current event selections and excludes archived forms', () => {
    expect(component.selectedEvent()?.id).toBe(1)
    expect(component.selectedTeams().map(t => t.id)).toEqual(['team-1'])
    expect(component.selectedUsers().map(u => u.id)).toEqual(['user-1'])
    expect(component.selectedForms().map(f => f.id)).toEqual([10])
    expect(component.availableForms().some(f => f.id === 11)).toBeFalse()
  })

  it('clears prior selections and reloads members when switching events', () => {
    component.onEventChange(event2)
    expect(component.selectedEvent()?.id).toBe(2)
    expect(component.selectedTeams()).toEqual([])
    expect(component.selectedUsers()).toEqual([])
    expect(component.selectedForms()).toEqual([])
    expect(eventService.getMembers).toHaveBeenCalledWith(2)
  })

  it('updates both observation and location filters on apply', () => {
    component.intervalChoice.set(INTERVAL_CHOICES[2])
    component.onFilter()
    expect(filterService.setObservationFilter).toHaveBeenCalledWith(jasmine.objectContaining({
      memberFilter: { teamIds: ['team-1'], userIds: ['user-1'] },
      formIds: [10],
      timeInterval: { choice: INTERVAL_CHOICES[2] }
    }), undefined)
    expect(filterService.setLocationFilter).toHaveBeenCalledWith({
      memberFilter: { teamIds: ['team-1'], userIds: ['user-1'] },
      timeInterval: { choice: INTERVAL_CHOICES[2] }
    })
    expect(dialogRef.close).toHaveBeenCalledWith(true)
  })
})
