import { Component, DestroyRef, HostListener, OnDestroy, OnInit, inject, signal, viewChildren } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MageEvent } from 'mage-web-app/entities/event/entities.event';
import { SessionService } from 'mage-web-app/http/session.service';
import { AdminBreadcrumbService } from '../../admin-breadcrumb/admin-breadcrumb.service';
import { AdminEventsService } from '../../services/admin-events.service';
import { EventDetailsComponent } from '../event-details/event-details.component';

interface OpenEvent {
  id: string;
  name: string;
  complete?: boolean;
  /** Created in this workspace visit (vs. opened from the saved events list). */
  created: boolean;
}

/**
 * Full-page event manager modeled after the Layer Workspace.
 * Keeps created and opened events in the left rail so switching preserves drafts.
 */
@Component({
  selector: 'mage-event-workspace',
  templateUrl: './event-workspace.component.html',
  styleUrls: ['./event-workspace.component.scss'],
  standalone: true,
  imports: [
    FormsModule,
    ReactiveFormsModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    EventDetailsComponent
  ]
})
export class EventWorkspaceComponent implements OnInit, OnDestroy {
  private readonly eventsService = inject(AdminEventsService);
  private readonly session = inject(SessionService);
  private readonly breadcrumbs = inject(AdminBreadcrumbService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly route = inject(ActivatedRoute);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);

  readonly mode = signal<'add' | 'event'>('add');
  readonly selectedId = signal<string | null>(null);
  readonly openEvents = signal<OpenEvent[]>([]);
  readonly createBusy = signal(false);
  readonly createError = signal('');

  readonly catalog = signal<(MageEvent & { complete?: boolean })[]>([]);
  readonly catalogError = signal('');
  readonly catalogLoading = signal(false);
  catalogChoice: string | null = null;

  readonly eventForm = this.fb.group({
    name: ['', [Validators.required]],
    description: ['']
  });

  private readonly details = viewChildren(EventDetailsComponent);

  get canCreate(): boolean {
    return this.session.hasPermission('CREATE_EVENT');
  }

  ngOnInit(): void {
    this.breadcrumbs.setBreadcrumbs([
      { title: 'Events', icon: 'event' }
    ]);
    this.breadcrumbs.setActions(null);

    const routeEventId = this.route.snapshot.paramMap.get('eventId') || this.route.snapshot.paramMap.get('id');
    if (routeEventId) {
      this.trackById(routeEventId, 'Loading event…');
      this.select(routeEventId);
    }

    this.loadCatalog();
  }

  ngOnDestroy(): void {
    this.breadcrumbs.setActions(null);
  }

  loadCatalog(): void {
    this.catalogLoading.set(true);
    this.catalogError.set('');
    this.eventsService.getEvents({ page: 0, page_size: 200, state: 'all' })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: page => {
          const items = (page?.items ?? []).slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
          this.catalog.set(items);
          this.catalogLoading.set(false);
          // Sync names/status for any already-open events (e.g. opened via route param).
          this.openEvents.update(list => list.map(open => {
            const match = items.find(ev => String(ev.id) === open.id);
            return match ? { ...open, name: match.name || open.name, complete: (match as any).complete } : open;
          }));
        },
        error: err => {
          this.catalogLoading.set(false);
          this.catalogError.set(`Saved events could not be listed${err?.status ? ` (HTTP ${err.status})` : ''}.`);
        }
      });
  }

  showAdd(): void {
    this.mode.set('add');
    this.selectedId.set(null);
  }

  select(id: string): void {
    this.mode.set('event');
    this.selectedId.set(id);
  }

  resetCreateForm(): void {
    this.eventForm.reset({ name: '', description: '' });
    this.createError.set('');
  }

  createEvent(): void {
    if (this.createBusy()) return;
    if (this.eventForm.invalid) {
      this.eventForm.markAllAsTouched();
      this.createError.set('Please enter an event name.');
      return;
    }

    this.createError.set('');
    this.createBusy.set(true);
    const payload = {
      name: (this.eventForm.value.name ?? '').trim(),
      description: this.eventForm.value.description ?? ''
    };

    this.eventsService.createEvent(payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: savedEvent => {
          this.createBusy.set(false);
          this.resetCreateForm();
          if (savedEvent?.id != null) {
            this.track(savedEvent, true);
            this.loadCatalog();
            const ref = this.snackBar.open(`Created "${savedEvent.name}".`, 'Open', { duration: 5000 });
            ref.onAction().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.select(String(savedEvent.id)));
            this.select(String(savedEvent.id));
          }
        },
        error: err => {
          this.createBusy.set(false);
          if (err?.status === 400 && err?.error?.errors) {
            const fieldErrors = err.error.errors;
            if (fieldErrors.name?.type === 'unique') {
              this.createError.set(fieldErrors.name.message);
            } else {
              this.createError.set(err.error.message ?? 'Validation failed.');
            }
          } else {
            this.createError.set('Failed to create event. Please try again.');
          }
        }
      });
  }

  openFromCatalog(): void {
    const id = this.catalogChoice;
    if (!id) return;
    const ev = this.catalog().find(e => String(e.id) === id);
    if (ev) this.track(ev, false);
    else this.trackById(id, 'Event');
    this.catalogChoice = null;
    this.select(id);
  }

  onEventChange(ev: MageEvent): void {
    if (ev?.id == null) return;
    const id = String(ev.id);
    this.openEvents.update(list => list.map(o => o.id === id
      ? { ...o, name: ev.name || o.name, complete: (ev as any).complete }
      : o));
    this.catalog.update(list => list.map(c => String(c.id) === id ? { ...c, ...ev } : c));
  }

  onDeleted(ev: MageEvent): void {
    const id = String(ev.id);
    this.openEvents.update(list => list.filter(o => o.id !== id));
    this.loadCatalog();
    if (this.selectedId() === id) this.showAdd();
  }

  close(id: string, event?: Event): void {
    event?.stopPropagation();
    const detail = this.details().find(d => d.eventId === id);
    if (detail?.hasUnsavedChanges() && !window.confirm('Discard unsaved edits for this event?')) return;
    this.openEvents.update(list => list.filter(o => o.id !== id));
    if (this.selectedId() === id) this.showAdd();
  }

  hasDraft(id: string): boolean {
    return !!this.details().find(d => d.eventId === id)?.hasUnsavedChanges();
  }

  isOpen(id: string | number | undefined): boolean {
    return this.openEvents().some(o => o.id === String(id));
  }

  get hasUnsaved(): boolean {
    return this.eventForm.dirty || this.details().some(d => d.hasUnsavedChanges());
  }

  canDeactivate(): boolean {
    if (this.createBusy()) {
      window.alert('An event is still being created. Stay on this page until it finishes.');
      return false;
    }
    return !this.hasUnsaved || window.confirm('Leave the event workspace and discard unsaved event details?');
  }

  @HostListener('window:beforeunload', ['$event'])
  beforeUnload(event: BeforeUnloadEvent): void {
    if (!this.createBusy() && !this.hasUnsaved) return;
    event.preventDefault();
    event.returnValue = true;
  }

  private track(ev: MageEvent, created: boolean): void {
    const id = String(ev.id);
    if (this.isOpen(id)) return;
    this.openEvents.update(list => [...list, {
      id,
      name: ev.name || 'Untitled event',
      complete: (ev as any).complete,
      created
    }]);
  }

  private trackById(id: string, fallbackName: string): void {
    if (this.isOpen(id)) return;
    this.openEvents.update(list => [...list, {
      id,
      name: fallbackName,
      created: false
    }]);
  }
}
