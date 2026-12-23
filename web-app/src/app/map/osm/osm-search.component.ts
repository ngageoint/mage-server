import { ChangeDetectorRef, Component, Inject, Input, Optional, OnDestroy } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { MatDialogModule } from '@angular/material/dialog'
import { MatButtonModule } from '@angular/material/button'
import { MatIconModule } from '@angular/material/icon'
import { MatFormFieldModule } from '@angular/material/form-field'
import { MatInputModule } from '@angular/material/input'
import { MatChipsModule } from '@angular/material/chips'
import { MatListModule } from '@angular/material/list'
import { MatCheckboxModule } from '@angular/material/checkbox'
import { MatDividerModule } from '@angular/material/divider'
import { MatProgressBarModule } from '@angular/material/progress-bar'
import { MatTooltipModule } from '@angular/material/tooltip'
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog'
import { HttpEventType, HttpResponse } from '@angular/common/http'
import { Subscription, filter, timer, switchMap, exhaustMap, take, timeout, tap, defaultIfEmpty } from 'rxjs'
import { GeoJSON as LeafletGeoJSON, Map as LeafletMap, geoJSON, marker, divIcon, circleMarker } from 'leaflet'
import { OsmService } from './osm.service'
import { AreaShape, OsmAreaDrawing } from './osm-area-drawing'
import { OsmBounds, OsmFeature, OsmSearchResponse, OsmExportFormat, OSM_ALIASES, OSM_MAX_SEARCH_LENGTH, OSM_MAX_DEGREES, OSM_MAX_AREA_KM2 } from './osm.types'
import { FilterService } from '../../filter/filter.service'
import { EventService } from '../../event/event.service'
import { SessionService } from '../../http/session.service'
import { LayersService, Layer } from '../../admin/admin-layers/layers.service'
import { DEFAULT_OSM_STYLE, OsmStyle, normalizeOsmStyle, pathStyle, pointSvg, validateOsmStyle } from './osm-style'
import { OsmStyleEditorComponent } from './osm-style-editor.component'
import { OsmStyleSymbolComponent } from './osm-style-symbol.component'

export interface LocalOsmLayerPayload {
  name: string;
  features: OsmFeature[];
  style: OsmStyle | null;
  attribution: string;
}

export interface OsmSearchDialogData {
  map: LeafletMap;
  admin?: boolean;
  onLayerSaved?: (layerId: number | string) => void;
  onShowLocalLayer?: (layer: LocalOsmLayerPayload) => void;
  onAdminLayerSaved?: (layer: Layer) => void;
  onAdminDraftReset?: () => void;
}

type Phase = 'idle' | 'searching' | 'results' | 'error'

const PREVIEW_PANE = 'osmPreviewPane'
/** Legacy preview appearance, kept until the user opts into a style. */
const STYLE_SELECTED = { color: '#d9480f', weight: 2, opacity: 0.95, fillColor: '#ff922b', fillOpacity: 0.35 }
const STYLE_UNSELECTED = { color: '#868e96', weight: 1, opacity: 0.6, fillColor: '#adb5bd', fillOpacity: 0.1 }

@Component({
  selector: 'osm-search',
  templateUrl: './osm-search.component.html',
  styleUrls: ['./osm-search.component.scss'],
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatIconModule,
    MatFormFieldModule, MatInputModule, MatChipsModule, MatListModule, MatCheckboxModule,
    MatDividerModule, MatProgressBarModule, MatTooltipModule,
    OsmStyleEditorComponent, OsmStyleSymbolComponent]
})
export class OsmSearchComponent implements OnDestroy {
  readonly aliases = OSM_ALIASES
  readonly maxLength = OSM_MAX_SEARCH_LENGTH
  readonly maxDegrees = OSM_MAX_DEGREES
  readonly maxArea = OSM_MAX_AREA_KM2.toLocaleString('en-US')

  search = ''
  phase: Phase = 'idle'
  errorMessage = ''
  result: OsmSearchResponse | null = null
  selected = new Set<string>()
  searchedEventName = ''

  downloading = false
  downloadError = ''

  layerName = ''

  /** Opt-in only: until the user enables or edits a style, export requests omit it. */
  styleEnabled = false
  styleExpanded = false
  osmStyle: OsmStyle = { ...DEFAULT_OSM_STYLE }
  saving = false
  saveError = ''
  savedLayer: Layer | null = null
  uncertainUpload: { name: string; filename: string } | null = null
  savedEventId: number | string | null = null
  sharing = false
  shared = false
  shareError = ''
  localLayerShown = false
  localLayerName = ''

  private map: LeafletMap
  admin = false
  assigning = false
  @Input() set context(value: OsmSearchDialogData) {
    this.data = value
    this.initialize(value)
  }
  private previewLayer: LeafletGeoJSON | null = null
  private layersById: Record<string, any> = {}
  private subscriptions: Subscription[] = []
  private expiryTimer: any = null
  private eventSubscription: Subscription
  private contextEventId: string
  private destroyed = false
  eventChanged = false
  expired = false
  areaDrawing: OsmAreaDrawing

  constructor(
    private dialogRef: MatDialogRef<OsmSearchComponent>,
    @Optional() @Inject(MAT_DIALOG_DATA) private data: OsmSearchDialogData,
    private osmService: OsmService,
    private filterService: FilterService,
    private eventService: EventService,
    private sessionService: SessionService,
    private layersService: LayersService,
    private cdr: ChangeDetectorRef
  ) {
    if (data?.map) this.initialize(data)
  }

  private initialize(data: OsmSearchDialogData): void {
    this.eventSubscription?.unsubscribe()
    this.subscriptions.forEach(s => s.unsubscribe())
    this.subscriptions = []
    clearTimeout(this.expiryTimer)
    this.clearPreview()
    this.areaDrawing?.destroy()
    this.destroyed = false
    this.eventChanged = false
    this.map = data.map
    this.admin = !!data.admin
    this.areaDrawing = new OsmAreaDrawing(this.map, () => this.cdr.markForCheck())
    this.contextEventId = String(this.event?.id ?? '')
    this.eventSubscription = this.filterService.event$.subscribe(event => {
      // Admin uses its independent preview map and explicit event assignments.
      if (this.admin) return
      if (String(event?.id ?? '') === this.contextEventId) return
      this.eventChanged = true
      this.clearPreview()
      this.areaDrawing.destroy()
      clearTimeout(this.expiryTimer)
      // Do not interrupt an explicitly requested irreversible write. It stays
      // pinned to its original event; hide its old results until it finishes.
      if (!this.closeLocked) {
        this.subscriptions.forEach(s => s.unsubscribe())
        this.dialogRef.close()
      }
      this.cdr.markForCheck()
    })
    this.subscriptions.push(this.dialogRef.beforeClosed().subscribe(() => {
      this.destroyed = true
      this.subscriptions.forEach(s => s.unsubscribe())
      this.areaDrawing.destroy()
      clearTimeout(this.expiryTimer)
      this.clearPreview()
    }))
  }

  private get currentContext(): boolean {
    return !this.destroyed && !this.eventChanged && String(this.event?.id ?? '') === this.contextEventId
  }

  private static readonly OSM_SAVE_ROLES = new Set(['ADMIN_ROLE', 'EVENT_MANAGER_ROLE'])

  get event(): any { return this.admin ? null : this.filterService.getEvent() }
  get canDownload(): boolean {
    return this.sessionService.hasPermission('READ_LAYER_EVENT') || this.sessionService.hasPermission('READ_LAYER_ALL')
  }
  get canSave(): boolean {
    const roleName = this.sessionService.user?.role?.name
    return this.sessionService.hasPermission('CREATE_LAYER') &&
      typeof roleName === 'string' &&
      OsmSearchComponent.OSM_SAVE_ROLES.has(roleName)
  }
  /** Style sent with export/save, or undefined to keep the default request unchanged. */
  /** Exact entered values; callers must check styleInvalid first. Never normalized. */
  get requestStyle(): OsmStyle | undefined { return this.styleEnabled ? { ...this.osmStyle } : undefined }
  get styleInvalid(): boolean { return this.styleEnabled && validateOsmStyle(this.osmStyle).length > 0 }
  /** Safe copy for drawing only. */
  get previewStyle(): OsmStyle { return normalizeOsmStyle(this.styleEnabled ? this.osmStyle : DEFAULT_OSM_STYLE) }
  /** Legend shown next to the toggle: legacy orange until opted in. */
  readonly legacyLegend: OsmStyle = { pointSymbol: 'circle', pointSize: 14, pointColor: '#ff922b', lineColor: '#d9480f', lineWidth: 2, polygonFill: '#ff922b', polygonOutline: '#d9480f', polygonWidth: 2, polygonOpacity: 0.35 }

  onStyleChange(style: OsmStyle): void {
    const wasEnabled = this.styleEnabled
    this.osmStyle = style
    this.styleEnabled = true
    this.refreshPreview(wasEnabled)
    this.cdr.markForCheck()
  }

  setStyleEnabled(on: boolean): void {
    if (this.busy) return
    const was = this.styleEnabled
    this.styleEnabled = on
    if (on) this.styleExpanded = true
    this.refreshPreview(was)
  }

  resetStyle(): void {
    if (this.busy) return
    const was = this.styleEnabled
    this.osmStyle = { ...DEFAULT_OSM_STYLE }
    this.styleEnabled = false
    this.refreshPreview(was)
  }

  /** Point layers differ between legacy and styled modes, so re-render on mode change. */
  private refreshPreview(wasEnabled: boolean): void {
    if (wasEnabled !== this.styleEnabled && this.previewLayer) this.renderPreview()
    else this.restyleAll()
  }

  get features(): OsmFeature[] { return this.result?.features || [] }
  get selectedCount(): number { return this.selected.size }
  get busy(): boolean { return this.phase === 'searching' || this.downloading || this.saving || this.sharing || this.assigning }
  get allSelected(): boolean { return this.features.length > 0 && this.selected.size === this.features.length }
  get canExport(): boolean { return this.currentContext && !!this.result && !this.expired && !this.localLayerShown && this.selected.size > 0 && !this.busy }
  get canShowLocally(): boolean { return !this.admin && this.currentContext && !!this.result && !this.localLayerShown && this.selected.size > 0 && !this.busy && !this.styleInvalid }
  get draftLocked(): boolean { return this.busy || !!this.uncertainUpload || this.localLayerShown }
  get expiresLabel(): string {
    if (!this.result?.expiresAt) return ''
    const d = new Date(this.result.expiresAt)
    return isNaN(d.getTime()) ? '' : d.toLocaleTimeString()
  }

  currentBounds(): OsmBounds {
    const areaBounds = this.areaDrawing.bounds()
    if (areaBounds) return areaBounds
    const b = this.map.getBounds()
    return { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }
  }

  useAlias(alias: string): void {
    if (this.draftLocked) return
    this.search = alias
  }

  runSearch(): void {
    if (!this.currentContext || this.draftLocked || this.areaDrawing.mode) return
    const event = this.event
    if (!event && !this.admin) { this.fail('Select an event before searching.'); return }
    const searchError = this.osmService.validateSearch(this.search)
    if (searchError) { this.fail(searchError); return }
    const bounds = this.currentBounds()
    const boundsError = this.osmService.validateBounds(bounds)
    if (boundsError) { this.fail(boundsError); return }

    this.resetResults()
    this.phase = 'searching'
    this.searchedEventName = event?.name || ''
    this.subscriptions.push(this.osmService.search(bounds, this.search.trim(), this.areaDrawing.area).subscribe({
      next: response => {
        if (!this.currentContext) return
        this.result = { ...response, features: Array.isArray(response?.features) ? response.features : [] }
        this.features.forEach(f => this.selected.add(String(f.id)))
        this.layerName = `OSM ${this.search.trim()} ${new Date().toISOString().slice(0, 10)}`
        this.phase = 'results'
        this.scheduleExpiry()
        this.renderPreview()
        this.cdr.markForCheck()
      },
      error: err => {
        if (this.currentContext) this.fail(OsmService.errorMessage(err, 'The search failed. Try again.'))
      }
    }))
  }

  drawArea(shape: AreaShape): void {
    if (this.draftLocked) return
    this.resetResults()
    this.phase = 'idle'
    this.areaDrawing.start(shape)
  }

  useVisibleArea(): void {
    if (this.draftLocked) return
    this.resetResults()
    this.phase = 'idle'
    this.areaDrawing.useViewport()
  }

  private fail(message: string): void {
    this.phase = 'error'
    this.errorMessage = message
    this.cdr.markForCheck()
  }

  private resetResults(): void {
    this.clearPreview()
    clearTimeout(this.expiryTimer)
    this.result = null
    this.expired = false
    this.selected.clear()
    this.errorMessage = ''
    this.downloadError = ''
    this.saveError = ''
    this.savedLayer = null
    this.savedEventId = null
    this.shared = false
    this.shareError = ''
    this.localLayerShown = false
    this.localLayerName = ''
  }

  private scheduleExpiry(): void {
    const at = new Date(this.result?.expiresAt || '').getTime()
    if (!Number.isFinite(at)) return
    const ms = at - Date.now()
    if (ms <= 0) { this.expired = true; return }
    this.expiryTimer = setTimeout(() => { this.expired = true; this.cdr.markForCheck() }, Math.min(ms, 2147483647))
  }

  isSelected(f: OsmFeature): boolean { return this.selected.has(String(f.id)) }

  toggle(f: OsmFeature, value: boolean): void {
    const id = String(f.id)
    value ? this.selected.add(id) : this.selected.delete(id)
    this.styleFeature(id)
  }

  selectAll(): void { this.features.forEach(f => this.selected.add(String(f.id))); this.restyleAll() }
  selectNone(): void { this.selected.clear(); this.restyleAll() }

  featureName(f: OsmFeature): string { return f.properties?.name ? String(f.properties.name) : 'Unnamed' }
  featureType(f: OsmFeature): string {
    const tags = this.parseTags(f)
    for (const key of ['amenity', 'shop', 'tourism', 'leisure', 'building', 'highway', 'natural', 'emergency']) {
      if (tags[key]) return `${key}=${tags[key]}`
    }
    return String(f.properties?.osm_type || f.geometry?.type || 'feature')
  }
  osmLink(f: OsmFeature): string | null {
    const src = f.properties?.source
    return typeof src === 'string' && src.startsWith('https://www.openstreetmap.org/') ? src : null
  }

  private parseTags(f: OsmFeature): Record<string, string> {
    try {
      const t = typeof f.properties?.tags === 'string' ? JSON.parse(f.properties.tags) : f.properties?.tags
      return t && typeof t === 'object' ? t : {}
    } catch { return {} }
  }

  zoomTo(f: OsmFeature): void {
    const layer = this.layersById[String(f.id)]
    if (!layer) return
    if (layer.getBounds) this.map.fitBounds(layer.getBounds(), { maxZoom: 17 })
    else if (layer.getLatLng) this.map.setView(layer.getLatLng(), Math.max(this.map.getZoom(), 16))
    layer.openPopup?.()
  }

  // ---- map preview (text-only popups) ----
  private renderPreview(): void {
    this.clearPreview()
    if (!this.features.length) return
    if (!this.map.getPane(PREVIEW_PANE)) {
      this.map.createPane(PREVIEW_PANE)
      this.map.getPane(PREVIEW_PANE).style.zIndex = `${650 * 100}`
    }
    this.previewLayer = geoJSON(this.features as any, {
      pane: PREVIEW_PANE,
      style: (feature: any) => this.featurePathStyle(feature?.geometry?.type, this.selected.has(String(feature?.id))) as any,
      pointToLayer: (feature: any, latlng) => !this.styleEnabled
        ? circleMarker(latlng, { ...(this.selected.has(String(feature?.id)) ? STYLE_SELECTED : STYLE_UNSELECTED), radius: 7, pane: PREVIEW_PANE })
        : marker(latlng, {
        pane: PREVIEW_PANE,
        icon: this.pointIcon(this.selected.has(String(feature?.id))),
        keyboard: true,
        title: this.featureName(feature)
      }),
      onEachFeature: (feature: any, layer: any) => {
        this.layersById[String(feature.id)] = layer
        layer.bindPopup(() => this.popupElement(feature), { className: 'leaflet-material-popup', maxWidth: 300 })
      }
    }).addTo(this.map)
  }

  private popupElement(feature: OsmFeature): HTMLElement {
    const root = document.createElement('div')
    root.className = 'osm-popup'
    const title = document.createElement('strong')
    title.textContent = this.featureName(feature)
    const type = document.createElement('div')
    type.textContent = this.featureType(feature)
    root.append(title, type)
    const link = this.osmLink(feature)
    if (link) {
      const a = document.createElement('a')
      a.href = link
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      a.textContent = 'View on OpenStreetMap'
      root.append(a)
    }
    const attr = document.createElement('div')
    attr.className = 'osm-popup__attribution'
    attr.textContent = String(feature.properties?.attribution || this.result?.attribution || '')
    root.append(attr)
    return root
  }

  private featurePathStyle(geometryType: string | undefined, selected: boolean): Record<string, unknown> {
    if (!this.styleEnabled) return selected ? STYLE_SELECTED : STYLE_UNSELECTED
    return pathStyle(this.previewStyle, geometryType, selected)
  }

  private pointIcon(selected: boolean) {
    const { html, size } = pointSvg(this.previewStyle, selected)
    return divIcon({
      html, className: `osm-point${selected ? ' osm-point--selected' : ''}`,
      iconSize: [size, size], iconAnchor: [size / 2, size / 2], popupAnchor: [0, -size / 2]
    })
  }

  private styleFeature(id: string): void {
    const layer = this.layersById[id]
    if (!layer) return
    const selected = this.selected.has(id)
    if (layer.setIcon) {
      layer.setIcon(this.pointIcon(selected))
      layer.setZIndexOffset?.(selected ? 1000 : 0)
    } else if (layer.setStyle) {
      layer.setStyle(this.featurePathStyle(layer.feature?.geometry?.type, selected))
      if (selected) layer.bringToFront?.()
    }
  }

  private restyleAll(): void { Object.keys(this.layersById).forEach(id => this.styleFeature(id)) }

  private clearPreview(): void {
    if (this.previewLayer) {
      this.previewLayer.eachLayer((l: any) => { l.closePopup?.(); l.unbindPopup?.() })
      this.map.removeLayer(this.previewLayer)
      this.previewLayer = null
    }
    this.layersById = {}
  }

  // ---- export / download ----
  download(format: OsmExportFormat = 'gpkg'): void {
    if (!this.canExport || !this.canDownload || this.styleInvalid) return
    this.downloading = true
    this.downloadError = ''
    this.subscriptions.push(this.osmService.export(this.result!.searchId, [...this.selected], format, this.requestStyle).subscribe({
      next: blob => {
        if (!this.currentContext) return
        this.downloading = false
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `osm-search.${format}`
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        this.cdr.markForCheck()
      },
      error: async err => {
        const message = await OsmService.blobErrorMessage(err, 'Download failed.')
        if (!this.currentContext) return
        this.downloadError = message
        if (err?.status === 404 || err?.status === 410) this.expired = true
        this.downloading = false
        this.cdr.markForCheck()
      }
    }))
  }

  // ---- show locally on this device only (not saved on server) ----
  showLocally(): void {
    if (!this.canShowLocally || !this.result) return
    const name = this.layerName.trim()
    if (!name) return
    const selectedFeatures = this.features.filter(f => this.selected.has(String(f.id)))
    if (!selectedFeatures.length) return
    this.data.onShowLocalLayer?.({
      name,
      features: selectedFeatures,
      style: this.styleEnabled ? this.previewStyle : null,
      attribution: this.result.attribution || 'Data from OpenStreetMap contributors, ODbL'
    })
    this.clearPreview()
    this.localLayerShown = true
    this.localLayerName = name
    this.cdr.markForCheck()
  }

  // ---- save as layer, then share to event ----
  saveLayer(): void {
    if (!this.canExport || !this.canSave || this.savedLayer || this.uncertainUpload) return
    const event = this.event
    if (!event && !this.admin) { this.saveError = 'Select an event before saving.'; return }
    const name = this.layerName.trim()
    if (!name) { this.saveError = 'Enter a layer name.'; return }
    if (this.styleInvalid) { this.saveError = 'Fix the layer style before saving.'; return }
    this.saving = true
    this.saveError = ''
    this.updateCloseLock()
    const eventId = event?.id ?? null
    const prepare = this.osmService.export(this.result!.searchId, [...this.selected], 'gpkg', this.requestStyle)
    this.subscriptions.push((this.admin ? prepare.pipe(timeout(120000)) : prepare).subscribe({
      next: blob => {
        const form = new FormData()
        form.append('name', name)
        form.append('type', 'GeoPackage')
        form.append('description', this.result?.attribution || 'Data from OpenStreetMap contributors, ODbL')
        // MAGE preserves the original filename. Only an exact match with this
        // upload reference can recover a layer whose response was lost.
        const suffix = this.admin
          ? '-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
          : ''
        const filename = `osm-search${suffix}.gpkg`
        const receipt = { name, filename }
        form.append('geopackage', new File([blob], filename, { type: 'application/geopackage+sqlite3' }))
        const response = this.layersService.createLayer(form).pipe(
          filter((e): e is HttpResponse<Layer> => e.type === HttpEventType.Response)
        )
        this.subscriptions.push((this.admin ? response.pipe(timeout(120000)) : response)
          .pipe(defaultIfEmpty(null)).subscribe({
          next: res => {
            this.saving = false
            if (res?.body?.id != null) {
              this.savedLayer = res.body
              this.savedEventId = eventId
              if (this.admin) this.data.onAdminLayerSaved?.(res.body)
              else this.share()
            } else if (this.admin) {
              this.markUploadUncertain(receipt)
            } else {
              this.saveError = 'The server did not confirm the layer save.'
            }
            this.updateCloseLock()
          },
          error: err => {
            this.saving = false
            if (this.admin && (!err?.status || err.status >= 500 || err.status === 408)) {
              this.markUploadUncertain(receipt)
            } else {
              this.saveError = OsmService.errorMessage(err, 'Saving the layer failed.')
            }
            this.updateCloseLock()
          }
        }))
      },
      error: async err => {
        this.saveError = await OsmService.blobErrorMessage(err, 'Preparing the GeoPackage failed.')
        if (err?.status === 404 || err?.status === 410) this.expired = true
        this.saving = false
        this.updateCloseLock()
      }
    }))
  }

  private markUploadUncertain(receipt: { name: string; filename: string }): void {
    this.uncertainUpload = receipt
    this.saveError = `MAGE could not confirm whether "${receipt.name}" was saved. Check for the original layer rather than uploading it again.`
  }

  recoverUpload(): void {
    const receipt = this.uncertainUpload
    if (!this.admin || !receipt || this.busy) return
    this.saving = true
    this.updateCloseLock()
    this.subscriptions.push(this.layersService.getLayers({ includeUnavailable: true, type: 'GeoPackage' }).pipe(
      timeout(15000)
    ).subscribe({
      next: layers => {
        const layer = layers.find(candidate => candidate.id != null && candidate.file?.name === receipt.filename)
        if (layer) {
          this.uncertainUpload = null
          this.saveError = ''
          this.savedLayer = layer
          this.data.onAdminLayerSaved?.(layer)
        } else {
          this.saveError = `MAGE has not found "${receipt.name}". It may still appear in Layers. Check again or finish and review the list before trying to save it again.`
        }
        this.saving = false
        this.updateCloseLock()
      },
      error: () => {
        this.saving = false
        this.saveError = `Could not check for "${receipt.name}". Check again or finish and review Layers before trying to save it again.`
        this.updateCloseLock()
      }
    }))
  }

  /** Shares the already-saved layer. Never re-uploads, so retry cannot create duplicates. */
  share(): void {
    if (!this.savedLayer?.id || this.savedEventId == null || this.sharing || this.shared) return
    this.sharing = true
    this.shareError = ''
    this.updateCloseLock()
    const eventId = this.savedEventId
    const layerId = this.savedLayer.id
    // The ordinary upload route returns before optimization finishes. Do not
    // refresh the event while its default layer listing still omits this file.
    this.subscriptions.push(timer(0, 1500).pipe(
      // A slow status request must finish, not be cancelled by the next tick.
      exhaustMap(() => this.layersService.getLayerById(String(layerId))),
      tap(layer => { this.savedLayer = layer; this.cdr.markForCheck() }),
      filter(layer => layer.state === 'available' || !!layer.invalid),
      take(1),
      timeout(120000),
      switchMap(layer => {
        if (layer.invalid) throw new Error('The saved GeoPackage failed validation. Review it in Layers.')
        return this.osmService.shareLayer(eventId, layerId)
      })
    ).subscribe({
      next: () => {
        this.sharing = false
        this.shared = true
        const current = this.event
        if (this.currentContext && current && String(current.id) === String(eventId)) {
          this.data.onLayerSaved?.(layerId)
          this.eventService.fetchLayers(current)
        }
        this.updateCloseLock()
      },
      error: err => {
        this.sharing = false
        const msg = OsmService.errorMessage(err, 'The layer may still be processing. Retry sharing shortly, or review it in Layers.')
        this.shareError = err?.status === 403
          ? 'The layer was saved, but you do not have permission to update this event. Ask an event manager to add it.'
          : `The layer was saved, but adding it to the event failed: ${msg}`
        this.updateCloseLock()
      }
    }))
  }

  get layerStateMessage(): string {
    const s = this.savedLayer?.state
    if (s === 'processing') return 'The layer is processing on the server and will appear when ready.'
    if (s === 'unavailable') return 'The server marked the layer unavailable. An administrator can review it under Layers.'
    return ''
  }

  /** Upload and share are irreversible server writes; block closing while they run. */
  get closeLocked(): boolean { return this.saving || this.sharing || this.assigning }

  assignmentBusy(busy: boolean): void {
    this.assigning = busy
    this.updateCloseLock()
  }

  createAnother(): void {
    if (!this.admin || this.draftLocked) return
    this.resetResults()
    this.search = ''
    this.layerName = ''
    this.styleEnabled = false
    this.styleExpanded = false
    this.osmStyle = { ...DEFAULT_OSM_STYLE }
    this.areaDrawing.useViewport()
    this.phase = 'idle'
    this.data.onAdminDraftReset?.()
  }

  private updateCloseLock(): void {
    this.dialogRef.disableClose = this.admin || this.closeLocked
    if (this.eventChanged && !this.closeLocked) this.dialogRef.close()
    this.cdr.markForCheck()
  }

  close(): void {
    if (this.closeLocked) return
    this.dialogRef.close()
  }

  openPlaces(): void {
    if (!this.admin && !this.closeLocked && this.currentContext) this.dialogRef.close('places')
  }

  ngOnDestroy(): void {
    this.destroyed = true
    this.eventSubscription?.unsubscribe()
    this.areaDrawing?.destroy()
    this.subscriptions.forEach(s => s.unsubscribe())
    clearTimeout(this.expiryTimer)
    this.clearPreview()
  }
}
