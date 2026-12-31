import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { of, Subject } from 'rxjs';
import { SessionService } from '../../../http/session.service';
import { AdminEventsService } from '../../services/admin-events.service';
import { EventWorkspaceComponent } from './event-workspace.component';

describe('Full-page event workspace', () => {
  let permissions: Set<string>;
  let eventsService: jasmine.SpyObj<AdminEventsService>;

  beforeEach(() => {
    permissions = new Set(['CREATE_EVENT', 'READ_EVENT_ALL', 'UPDATE_EVENT', 'DELETE_EVENT']);
    eventsService = jasmine.createSpyObj('AdminEventsService', [
      'getEvents',
      'createEvent',
      'getEventById',
      'getTeamsInEvent',
      'getMembers',
      'getLayersForEvent',
      'getEventAcl'
    ]);
    eventsService.getEvents.and.returnValue(of({
      items: [
        { id: 1, name: 'Training Event', description: 'Saved event', complete: false } as any,
        { id: 2, name: 'Archived Drill', description: 'Done', complete: true } as any
      ],
      totalCount: 2,
      pageSize: 200,
      pageIndex: 0
    }));
    eventsService.createEvent.and.returnValue(of({
      id: 3,
      name: 'Field Exercise',
      description: 'New exercise',
      complete: false
    } as any));
    eventsService.getEventById.and.returnValue(of({
      id: 1,
      name: 'Training Event',
      description: 'Saved event',
      complete: false,
      forms: []
    } as any));
    eventsService.getTeamsInEvent.and.returnValue(of({ items: [], totalCount: 0, pageSize: 100, pageIndex: 0 }));
    eventsService.getMembers.and.returnValue(of({ items: [], totalCount: 0, pageSize: 5, pageIndex: 0 }));
    eventsService.getLayersForEvent.and.returnValue(of([]));
    eventsService.getEventAcl.and.returnValue(of([]));

    TestBed.configureTestingModule({
      imports: [EventWorkspaceComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AdminEventsService, useValue: eventsService },
        { provide: SessionService, useValue: { user: { id: 'admin-user' }, hasPermission: (p: string) => permissions.has(p) } },
        { provide: MatSnackBar, useValue: { open: () => ({ onAction: () => new Subject<void>() }) } }
      ]
    });
  });

  it('renders the inline Add an event form with the left rail and no creation dialog', () => {
    const fixture = TestBed.createComponent(EventWorkspaceComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('nav.rail')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.event-form')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('mat-dialog-content')).toBeNull();
    expect(eventsService.createEvent).not.toHaveBeenCalled();
  });

  it('creates an event inline, tracks it in Open events, and selects it', () => {
    TestBed.overrideComponent(EventWorkspaceComponent, { set: { template: '' } });
    const component = TestBed.createComponent(EventWorkspaceComponent).componentInstance;
    component.ngOnInit();
    component.eventForm.setValue({ name: 'Field Exercise', description: 'New exercise' });
    component.createEvent();

    expect(eventsService.createEvent).toHaveBeenCalledWith({ name: 'Field Exercise', description: 'New exercise' });
    expect(component.openEvents().map(e => e.id)).toEqual(['3']);
    expect(component.mode()).toBe('event');
    expect(component.selectedId()).toBe('3');
  });

  it('opens saved events from the selector and updates or removes them on change/delete', () => {
    TestBed.overrideComponent(EventWorkspaceComponent, { set: { template: '' } });
    const component = TestBed.createComponent(EventWorkspaceComponent).componentInstance;
    component.ngOnInit();

    component.catalogChoice = '1';
    component.openFromCatalog();
    expect(component.openEvents().map(e => e.id)).toEqual(['1']);
    expect(component.selectedId()).toBe('1');

    component.onEventChange({ id: 1, name: 'Renamed Event', complete: true } as any);
    expect(component.openEvents()[0].name).toBe('Renamed Event');
    expect(component.openEvents()[0].complete).toBeTrue();

    component.onDeleted({ id: 1, name: 'Renamed Event' } as any);
    expect(component.openEvents().length).toBe(0);
    expect(component.mode()).toBe('add');
  });

  it('auto-opens an event when navigated with an eventId route param', () => {
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: { snapshot: { paramMap: convertToParamMap({ eventId: '1' }) } }
    });
    TestBed.overrideComponent(EventWorkspaceComponent, { set: { template: '' } });
    const component = TestBed.createComponent(EventWorkspaceComponent).componentInstance;
    component.ngOnInit();

    expect(component.mode()).toBe('event');
    expect(component.selectedId()).toBe('1');
    expect(component.openEvents().some(e => e.id === '1' && e.name === 'Training Event')).toBeTrue();
  });

  it('hides the creation form for roles without CREATE_EVENT permission', () => {
    permissions.clear();
    const fixture = TestBed.createComponent(EventWorkspaceComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.event-form')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Your role cannot create events');
  });
});
