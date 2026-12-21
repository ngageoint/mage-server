import { Component, DestroyRef, HostListener, OnDestroy, OnInit, inject, signal, viewChild, viewChildren } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { SessionService } from 'mage-web-app/http/session.service';
import { AdminBreadcrumbService } from '../../admin-breadcrumb/admin-breadcrumb.service';
import { Layer, LayersService } from '../layers.service';
import { CreateLayerDialogComponent } from '../create-layer/create-layer.component';
import { LayerDetailsComponent } from '../layer-details/layer-details.component';
import { layerIconName } from '../../../entities/layer/entities.layer';

type SourceKind = 'Imagery' | 'Feature' | 'GeoPackage';

interface SourceOption {
  kind: SourceKind;
  label: string;
  formats: string;
  icon: string;
  help: string;
}

interface OpenLayer {
  id: string;
  name: string;
  type?: Layer['type'];
  state?: Layer['state'];
  /** Created in this workspace visit (vs. opened from the catalog). */
  created: boolean;
}

/**
 * Full-page layer manager. Each save is confirmed on its own; saved layers stay
 * open (kept alive, hidden) so unsaved drafts survive switching between them.
 */
@Component({
  selector: 'mage-layer-workspace',
  templateUrl: './layer-workspace.component.html',
  styleUrls: ['./layer-workspace.component.scss'],
  standalone: true,
  imports: [
    FormsModule, RouterModule, MatButtonModule, MatIconModule, MatCardModule, MatFormFieldModule,
    MatSelectModule, MatProgressBarModule, CreateLayerDialogComponent, LayerDetailsComponent
  ]
})
export class LayerWorkspaceComponent implements OnInit, OnDestroy {
  private readonly layersService = inject(LayersService);
  private readonly session = inject(SessionService);
  private readonly breadcrumbs = inject(AdminBreadcrumbService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);

  readonly sources: SourceOption[] = [
    { kind: 'Imagery', label: 'Imagery', formats: 'WMS, XYZ, TMS', icon: 'satellite_alt',
      help: 'Online raster tiles from a map server. Appearance comes from the server; WMS may offer named styles.' },
    { kind: 'Feature', label: 'Feature', formats: 'KML, KMZ', icon: 'polyline',
      help: 'Static vector features. Create the layer, then upload one or more KML/KMZ files.' },
    { kind: 'GeoPackage', label: 'GeoPackage', formats: '.gpkg', icon: 'deployed_code',
      help: 'Downloadable offline package for map tiles and vector features.' }
  ];

  readonly mode = signal<'add' | 'layer'>('add');
  readonly source = signal<SourceKind | null>(null);
  readonly selectedId = signal<string | null>(null);
  readonly openLayers = signal<OpenLayer[]>([]);
  /** Bumped after each successful create so the next form starts clean. */
  readonly formKey = signal(0);
  readonly createBusy = signal(false);

  readonly catalog = signal<Layer[]>([]);
  readonly catalogError = signal('');
  readonly catalogLoading = signal(false);
  catalogChoice: string | null = null;

  private readonly createForm = viewChild(CreateLayerDialogComponent);
  private readonly details = viewChildren(LayerDetailsComponent);

  get canCreate(): boolean { return this.session.hasPermission('CREATE_LAYER'); }

  ngOnInit(): void {
    this.breadcrumbs.setBreadcrumbs([
      { title: 'Layers', icon: 'map' }
    ]);
    this.breadcrumbs.setActions(null);
    this.loadCatalog();
  }

  ngOnDestroy(): void {
    this.breadcrumbs.setActions(null);
  }

  loadCatalog(): void {
    this.catalogLoading.set(true);
    this.catalogError.set('');
    this.layersService.getLayers({ includeUnavailable: true })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: layers => { this.catalog.set(layers ?? []); this.catalogLoading.set(false); },
        error: err => {
          this.catalogLoading.set(false);
          this.catalogError.set(`Saved layers could not be listed${err?.status ? ` (HTTP ${err.status})` : ''}.`);
        }
      });
  }

  chooseSource(kind: SourceKind): void {
    if (!this.canCreate || kind === this.source()) return;
    if (this.createBusy()) return;
    if (this.createForm()?.dirty && !window.confirm('Discard the unsaved new layer details?')) return;
    this.formKey.update(k => k + 1);
    this.source.set(kind);
  }

  showAdd(): void {
    this.mode.set('add');
    this.selectedId.set(null);
  }

  select(id: string): void {
    this.mode.set('layer');
    this.selectedId.set(id);
  }

  onCreated(layer: Layer): void {
    if (layer?.id == null) return;
    this.track(layer, true);
    this.formKey.update(k => k + 1);
    this.loadCatalog();
    const ref = this.snackBar.open(`Saved "${layer.name}". It is not assigned to any event yet.`, 'Open', { duration: 6000 });
    ref.onAction().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.select(String(layer.id)));
    this.select(String(layer.id));
  }

  openFromCatalog(): void {
    const id = this.catalogChoice;
    if (!id) return;
    const layer = this.catalog().find(l => String(l.id) === id);
    if (layer) this.track(layer, false);
    this.catalogChoice = null;
    this.select(id);
  }

  onLayerChange(layer: Layer): void {
    if (layer?.id == null) return;
    this.openLayers.update(list => list.map(o => o.id === String(layer.id)
      ? { ...o, name: layer.name || o.name, type: layer.type, state: layer.state } : o));
  }

  onDeleted(layer: Layer): void {
    const id = String(layer.id);
    this.openLayers.update(list => list.filter(o => o.id !== id));
    this.loadCatalog();
    if (this.selectedId() === id) this.showAdd();
  }

  close(id: string, event?: Event): void {
    event?.stopPropagation();
    const detail = this.details().find(d => d.layerId === id);
    if (detail?.isBusy()) {
      this.snackBar.open('Wait for this layer\'s write to finish before closing it.', 'Close', { duration: 4000 });
      return;
    }
    if (detail?.hasUnsavedChanges() && !window.confirm('Discard unsaved metadata for this layer?')) return;
    this.openLayers.update(list => list.filter(o => o.id !== id));
    if (this.selectedId() === id) this.showAdd();
  }

  hasDraft(id: string): boolean {
    return !!this.details().find(d => d.layerId === id)?.hasUnsavedChanges();
  }

  isOpen(id: string | number | undefined): boolean {
    return this.openLayers().some(o => o.id === String(id));
  }

  icon(layer: { type?: Layer['type'] }): string {
    return layerIconName(layer as Layer);
  }

  get writeInProgress(): boolean {
    return this.createBusy() || this.details().some(d => d.isBusy());
  }

  get hasUnsaved(): boolean {
    return !!this.createForm()?.dirty || this.details().some(d => d.hasUnsavedChanges());
  }

  canDeactivate(): boolean {
    if (this.writeInProgress) {
      window.alert('A layer is still being saved, uploaded or assigned. Stay on this page until it finishes.');
      return false;
    }
    return !this.hasUnsaved || window.confirm('Leave the layer workspace and discard unsaved layer details?');
  }

  @HostListener('window:beforeunload', ['$event'])
  beforeUnload(event: BeforeUnloadEvent): void {
    if (!this.writeInProgress && !this.hasUnsaved) return;
    event.preventDefault();
    event.returnValue = true;
  }

  private track(layer: Layer, created: boolean): void {
    const id = String(layer.id);
    if (this.isOpen(id)) return;
    this.openLayers.update(list => [...list, {
      id, name: layer.name || 'Untitled layer', type: layer.type, state: layer.state, created
    }]);
  }
}
