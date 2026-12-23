import { HttpEventType, HttpErrorResponse, HttpResponse } from '@angular/common/http'
import { of, throwError, delay, BehaviorSubject, Subject } from 'rxjs'
import { fakeAsync, tick } from '@angular/core/testing'
import { OsmSearchComponent } from './osm-search.component'
import { OsmService } from './osm.service'
import { DEFAULT_OSM_STYLE } from './osm-style'

describe('OsmSearchComponent', () => {
  let component: OsmSearchComponent
  let osm: jasmine.SpyObj<OsmService>
  let layers: any, eventService: any, dialogRef: any, map: any, cdr: any
  let events: BehaviorSubject<any>, closing: Subject<void>
  const event = { id: 3, name: 'Flood' }
  const response: any = {
    searchId: 's1', type: 'FeatureCollection', attribution: 'OSM attr', expiresAt: new Date(Date.now() + 600000).toISOString(), skipped: 2,
    features: [
      { type: 'Feature', id: 'node/1', geometry: { type: 'Point', coordinates: [-77.01, 38.91] },
        properties: { osm_id: 1, osm_type: 'node', name: '<img src=x onerror=alert(1)>', tags: '{"amenity":"cafe"}', source: 'https://www.openstreetmap.org/node/1' } },
      { type: 'Feature', id: 'way/2', geometry: { type: 'Point', coordinates: [-77.02, 38.92] },
        properties: { osm_id: 2, osm_type: 'way', tags: '{}', source: 'javascript:alert(1)' } }
    ]
  }

  beforeEach(() => {
    osm = jasmine.createSpyObj('OsmService', ['search', 'export', 'shareLayer', 'validateSearch', 'validateBounds'])
    osm.validateSearch.and.returnValue(null)
    osm.validateBounds.and.returnValue(null)
    osm.search.and.returnValue(of(response))
    osm.export.and.returnValue(of(new Blob(['gpkg'])))
    osm.shareLayer.and.returnValue(of({}))
    layers = {
      createLayer: jasmine.createSpy('createLayer').and.returnValue(of(new HttpResponse({ body: { id: 42, name: 'L', state: 'processing' } }))),
      getLayerById: jasmine.createSpy('getLayerById').and.returnValue(of({ id: 42, name: 'L', state: 'available' })),
      getLayers: jasmine.createSpy('getLayers').and.returnValue(of([]))
    }
    eventService = { fetchLayers: jasmine.createSpy('fetchLayers') }
    closing = new Subject<void>()
    dialogRef = { close: jasmine.createSpy('close'), beforeClosed: () => closing, disableClose: false }
    cdr = { markForCheck: jasmine.createSpy('markForCheck') }
    const panes: any = {}
    map = {
      getBounds: () => ({ getSouth: () => 38.9, getWest: () => -77.05, getNorth: () => 38.95, getEast: () => -77 }),
      getPane: (n: string) => panes[n], createPane: (n: string) => (panes[n] = { style: {} }),
      addLayer: jasmine.createSpy('addLayer'), removeLayer: jasmine.createSpy('removeLayer'),
      fitBounds: jasmine.createSpy('fitBounds'), setView: jasmine.createSpy('setView'), getZoom: () => 14
    }
    const session: any = {
      user: { role: { name: 'ADMIN_ROLE' } },
      hasPermission: (p: string) => ['READ_LAYER_EVENT', 'CREATE_LAYER'].includes(p)
    }
    events = new BehaviorSubject(event)
    const filter: any = { getEvent: () => events.value, event$: events }
    component = new OsmSearchComponent(dialogRef, { map }, osm, filter, eventService, session, layers, cdr)
    component.search = 'cafe'
  })

  it('allows saving OSM layers only for ADMIN_ROLE and EVENT_MANAGER_ROLE while keeping local display and device downloads for all roles', () => {
    const onShowLocalLayer = jasmine.createSpy('onShowLocalLayer')
    ;(component as any).data.onShowLocalLayer = onShowLocalLayer

    expect(component.canSave).toBeTrue()
    expect(component.canDownload).toBeTrue()

    ;(component as any).sessionService.user = { role: { name: 'EVENT_MANAGER_ROLE' } }
    expect(component.canSave).toBeTrue()

    ;(component as any).sessionService.user = { role: { name: 'USER_ROLE' } }
    expect(component.canSave).toBeFalse()
    expect(component.canDownload).toBeTrue()

    component.runSearch()
    component.layerName = 'Local hospital view'
    component.saveLayer()
    expect(layers.createLayer).not.toHaveBeenCalled()
    expect(osm.shareLayer).not.toHaveBeenCalled()

    expect(component.canShowLocally).toBeTrue()
    component.showLocally()
    expect(onShowLocalLayer).toHaveBeenCalledTimes(1)
    expect(onShowLocalLayer.calls.mostRecent().args[0].name).toBe('Local hospital view')
    expect(onShowLocalLayer.calls.mostRecent().args[0].features.length).toBe(2)
    expect(component.localLayerShown).toBeTrue()
    expect(component.canShowLocally).toBeFalse()
    expect(component.canExport).toBeFalse()
    expect(component.draftLocked).toBeTrue()
    // Clicking again cannot add duplicate local layers
    component.showLocally()
    expect(onShowLocalLayer).toHaveBeenCalledTimes(1)
    expect(layers.createLayer).not.toHaveBeenCalled()

    ;(component as any).sessionService.user = { role: { name: 'CUSTOM_ROLE' } }
    expect(component.canSave).toBeFalse()
  })

  afterEach(() => component.ngOnDestroy())
  it('keeps the Admin preview independent when the operational event changes', () => {
    component.context = { map, admin: true }
    component.runSearch()
    events.next({ id: 4, name: 'Other training event' })
    expect(component.eventChanged).toBeFalse()
    expect(component.canExport).toBeTrue()
    expect(component.result).not.toBeNull()
    expect(dialogRef.close).not.toHaveBeenCalled()
    component.openPlaces()
    expect(dialogRef.close).not.toHaveBeenCalled()
  })

  it('cancels the old event search when reinitialized as an Admin preview', () => {
    const pending = new Subject<any>()
    osm.search.and.returnValue(pending)
    component.runSearch()
    component.context = { map, admin: true }
    pending.next(response)
    expect(component.result).toBeNull()
    events.next({ id: 4, name: 'Other training event' })
    expect(component.eventChanged).toBeFalse()
    expect(dialogRef.close).not.toHaveBeenCalled()
  })
  it('saves an unassigned Admin layer independently of the active event and can create another', () => {
    const onAdminLayerSaved = jasmine.createSpy('onAdminLayerSaved')
    component.context = { map, admin: true, onAdminLayerSaved }
    expect(component.event).toBeNull()
    component.runSearch()
    component.saveLayer()
    expect(layers.createLayer).toHaveBeenCalledTimes(1)
    const form = layers.createLayer.calls.mostRecent().args[0] as FormData
    expect(form.get('type')).toBe('GeoPackage')
    expect(form.has('eventId')).toBeFalse()
    expect(osm.shareLayer).not.toHaveBeenCalled()
    expect(eventService.fetchLayers).not.toHaveBeenCalled()
    expect(onAdminLayerSaved).toHaveBeenCalledWith(jasmine.objectContaining({ id: 42 }))
    component.styleEnabled = true
    component.styleExpanded = true
    component.createAnother()
    expect(component.savedLayer).toBeNull()
    expect(component.selectedCount).toBe(0)
    expect(component.styleEnabled).toBeFalse()
    expect(component.styleExpanded).toBeFalse()
    expect(component.search).toBe('')
    component.search = 'park'
    layers.createLayer.and.returnValue(of(new HttpResponse({ body: { id: 43, name: 'Training parks' } })))
    component.runSearch()
    component.layerName = 'Training parks'
    component.saveLayer()
    expect(layers.createLayer).toHaveBeenCalledTimes(2)
    expect(onAdminLayerSaved).toHaveBeenCalledWith(jasmine.objectContaining({ id: 43, name: 'Training parks' }))
    expect(osm.shareLayer).not.toHaveBeenCalled()
  })

  it('recovers an ambiguous Admin upload only by its original file reference, without another upload', () => {
    const onAdminLayerSaved = jasmine.createSpy('onAdminLayerSaved')
    component.context = { map, admin: true, onAdminLayerSaved }
    layers.createLayer.and.returnValue(throwError(() => new HttpErrorResponse({ status: 502 })))
    component.runSearch()
    component.layerName = 'Training clinics'
    component.saveLayer()
    expect(component.saveError).toContain('could not confirm')
    component.saveLayer()
    component.createAnother()
    component.recoverUpload()
    expect(onAdminLayerSaved).not.toHaveBeenCalled()
    const form = layers.createLayer.calls.mostRecent().args[0] as FormData
    layers.getLayers.and.returnValue(of([
      { id: 98, name: 'Training clinics', file: { name: 'other.gpkg' } },
      { id: 99, name: 'Training clinics', file: { name: (form.get('geopackage') as File).name } }
    ]))
    component.recoverUpload()
    expect(component.uncertainUpload).toBeNull()
    expect(component.savedLayer.id).toBe(99)
    expect(onAdminLayerSaved).toHaveBeenCalledOnceWith(component.savedLayer)
    expect(layers.createLayer).toHaveBeenCalledTimes(1)
    expect(osm.shareLayer).not.toHaveBeenCalled()
  })

  it('locks closing and repeated creation during Admin assignments', () => {
    component.context = { map, admin: true }
    component.runSearch()
    component.assignmentBusy(true)
    component.createAnother()
    component.close()
    expect(dialogRef.disableClose).toBeTrue()
    expect(dialogRef.close).not.toHaveBeenCalled()
    expect(component.result).not.toBeNull()
    component.assignmentBusy(false)
    expect(dialogRef.disableClose).toBeTrue()
    expect(component.closeLocked).toBeFalse()
  })

  it('discards pending search results and errors when the event changes', () => {
    const pending = new Subject<any>()
    osm.search.and.returnValue(pending)
    component.runSearch()
    events.next({ id: 4, name: 'Other training event' })
    pending.next(response)
    pending.error(new Error('late error'))
    expect(dialogRef.close).toHaveBeenCalled()
    expect(component.result).toBeNull()
    expect(map.addLayer).not.toHaveBeenCalled()
    expect(component.errorMessage).toBe('')
  })

  it('removes previews and cancels reads immediately when switching to Places', () => {
    component.runSearch()
    component.openPlaces()
    expect(dialogRef.close).toHaveBeenCalledWith('places')
    closing.next()
    expect(map.removeLayer).toHaveBeenCalled()
    expect(component.canExport).toBeFalse()
  })

  it('does not download a response from the previous mode', () => {
    const pending = new Subject<Blob>()
    osm.export.and.returnValue(pending)
    const click = spyOn(HTMLAnchorElement.prototype, 'click')
    component.runSearch()
    component.download('csv')
    closing.next()
    pending.next(new Blob(['old']))
    expect(click).not.toHaveBeenCalled()
  })

  it('finishes an explicit save on its original event without refreshing the new event', fakeAsync(() => {
    const upload = new Subject<any>()
    layers.createLayer.and.returnValue(upload)
    component.runSearch()
    component.saveLayer()
    events.next({ id: 4, name: 'Other training event' })
    component.openPlaces()
    expect(dialogRef.close).not.toHaveBeenCalled()
    expect(component.eventChanged).toBeTrue()
    expect(map.removeLayer).toHaveBeenCalled()
    upload.next(new HttpResponse({ body: { id: 42, name: 'L', state: 'available' } }))
    tick(1)
    expect(osm.shareLayer).toHaveBeenCalledWith(3, 42)
    expect(eventService.fetchLayers).not.toHaveBeenCalled()
    expect(dialogRef.close).toHaveBeenCalled()
  }))

  it('keeps non-admin permissions and never creates a layer merely by searching', () => {
    ;(component as any).sessionService.hasPermission = (p: string) => p === 'READ_LAYER_EVENT'
    component.runSearch()
    expect(component.canDownload).toBeTrue()
    expect(component.canSave).toBeFalse()
    component.saveLayer()
    expect(layers.createLayer).not.toHaveBeenCalled()
    expect(osm.shareLayer).not.toHaveBeenCalled()
  })
  it('searches the selected shape and its bounds rather than the visible map', () => {
    const area: any = { type: 'Polygon', coordinates: [[[-77.04, 38.91], [-77.02, 38.91], [-77.03, 38.93], [-77.04, 38.91]]] }
    const bounds = { south: 38.91, west: -77.04, north: 38.93, east: -77.02 }
    component.areaDrawing.area = area
    spyOn(component.areaDrawing, 'bounds').and.returnValue(bounds)
    component.runSearch()
    expect(osm.search).toHaveBeenCalledWith(bounds, 'cafe', area)
    component.useVisibleArea()
    expect(component.result).toBeNull()
    expect(component.areaDrawing.area).toBeUndefined()
  })

  it('searches visible bounds, selects all, previews without moving map', () => {
    component.runSearch()
    expect(osm.search).toHaveBeenCalledWith({ south: 38.9, west: -77.05, north: 38.95, east: -77 }, 'cafe', undefined)
    expect(component.selectedCount).toBe(2)
    expect(map.addLayer).toHaveBeenCalled()
    expect(map.fitBounds).not.toHaveBeenCalled()
    expect(cdr.markForCheck).toHaveBeenCalled()
  })

  it('select none / all and per-feature toggle', () => {
    component.runSearch()
    component.selectNone(); expect(component.selectedCount).toBe(0)
    component.toggle(response.features[0], true); expect(component.selectedCount).toBe(1)
    component.selectAll(); expect(component.allSelected).toBeTrue()
  })

  it('popup uses text only and rejects non-OSM links', () => {
    component.runSearch()
    const el: HTMLElement = (component as any).popupElement(response.features[0])
    expect(el.querySelector('img')).toBeNull()
    expect(el.textContent).toContain('<img')
    expect(el.textContent).toContain('OSM attr')
    expect(component.osmLink(response.features[1])).toBeNull()
  })

  it('shows error state and marks for check', () => {
    osm.search.and.returnValue(throwError(() => new HttpErrorResponse({ status: 422, error: { message: 'Zoom in.' } })))
    component.runSearch()
    expect(component.phase).toBe('error')
    expect(component.errorMessage).toBe('Zoom in.')
    expect(cdr.markForCheck).toHaveBeenCalled()
  })

  it('saves via export + createLayer then shares {eventId, layerId} and refreshes layers', async () => {
    component.runSearch()
    component.saveLayer()
    expect(osm.export).toHaveBeenCalledWith('s1', ['node/1', 'way/2'], 'gpkg', undefined)
    const form: FormData = layers.createLayer.calls.mostRecent().args[0]
    expect(form.get('type')).toBe('GeoPackage')
    expect(form.get('description')).toBe('OSM attr')
    expect(form.get('geopackage') instanceof File).toBeTrue()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(osm.shareLayer).toHaveBeenCalledWith(3, 42)
    expect(eventService.fetchLayers).toHaveBeenCalledWith(event)
  })

  it('retry sharing never re-uploads', async () => {
    osm.shareLayer.and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 })))
    component.runSearch()
    component.saveLayer()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(component.shareError).toContain('permission')
    expect(dialogRef.disableClose).toBeFalse()
    osm.shareLayer.and.returnValue(of({}))
    component.share()
    await new Promise(resolve => setTimeout(resolve, 0))
    component.saveLayer()
    expect(layers.createLayer).toHaveBeenCalledTimes(1)
    expect(osm.export).toHaveBeenCalledTimes(1)
    expect(osm.shareLayer).toHaveBeenCalledTimes(2)
    expect(component.shared).toBeTrue()
    expect(eventService.fetchLayers).toHaveBeenCalledWith(event)
  })

  it('waits for optimization before sharing and refreshing the visible layers', async () => {
    layers.getLayerById.and.returnValues(of({ id: 42, state: 'processing' }), of({ id: 42, state: 'available' }))
    component.runSearch()
    component.saveLayer()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(component.sharing).toBeTrue()
    expect(osm.shareLayer).not.toHaveBeenCalled()
    expect(eventService.fetchLayers).not.toHaveBeenCalled()
    await new Promise(resolve => setTimeout(resolve, 1550))
    expect(component.shared).toBeTrue()
    expect(eventService.fetchLayers).toHaveBeenCalledWith(event)
  })

  it('locks close while upload is in flight', () => {
    const upload = new Subject()
    layers.createLayer.and.returnValue(upload)
    component.runSearch()
    component.saveLayer()
    upload.next({ type: HttpEventType.Sent })
    expect(component.closeLocked).toBeTrue()
    expect(dialogRef.disableClose).toBeTrue()
    component.close()
    expect(dialogRef.close).not.toHaveBeenCalled()
  })

  it('lets a status read slower than the polling interval finish, then enables the saved map layer', fakeAsync(() => {
    const show = jasmine.createSpy('showSavedLayer')
    ;(component as any).data.onLayerSaved = show
    layers.getLayerById.and.returnValue(of({ id: 42, state: 'available' }).pipe(delay(2200)))
    component.runSearch()
    component.saveLayer()
    tick(1600)
    expect(layers.getLayerById).toHaveBeenCalledTimes(1)
    expect(component.shared).toBeFalse()
    tick(601)
    expect(component.shared).toBeTrue()
    expect(show).toHaveBeenCalledWith(42)
    expect(eventService.fetchLayers).toHaveBeenCalledWith(event)
  }))

  it('marks expired on 410 export', async () => {
    osm.export.and.returnValue(throwError(() => new HttpErrorResponse({ status: 410, error: new Blob(['{"message":"Search expired"}']) })))
    component.runSearch()
    component.download()
    for (let i = 0; i < 100 && component.downloading; i++) {
      await new Promise(r => setTimeout(r, 10))
    }
    expect(component.expired).toBeTrue()
    expect(component.downloadError).toBe('Search expired')
  })

  for (const format of ['csv', 'kml', 'gpkg'] as const) {
    it(`downloads selected results as ${format} with a matching filename`, () => {
      spyOn(URL, 'createObjectURL').and.returnValue('blob:osm-download')
      spyOn(URL, 'revokeObjectURL')
      const click = spyOn(HTMLAnchorElement.prototype, 'click').and.callFake(function(this: HTMLAnchorElement) {
        expect(this.download).toBe(`osm-search.${format}`)
      })
      component.runSearch()
      component.toggle(response.features[1], false)
      component.download(format)
      expect(osm.export).toHaveBeenCalledWith('s1', ['node/1'], format, undefined)
      expect(click).toHaveBeenCalledTimes(1)
      expect(component.downloading).toBeFalse()
    })
  }

  it('sends style with export and save only after the user opts in', () => {
    component.runSearch()
    component.download('csv')
    expect(osm.export.calls.mostRecent().args[3]).toBeUndefined()
    component.onStyleChange({ ...DEFAULT_OSM_STYLE, pointColor: '#c92a2a' })
    expect(component.styleEnabled).toBeTrue()
    component.download('kml')
    expect(osm.export.calls.mostRecent().args[3]).toEqual(jasmine.objectContaining({ pointColor: '#c92a2a' }))
    component.layerName = 'X'
    component.saveLayer()
    expect(osm.export.calls.mostRecent().args[2]).toBe('gpkg')
    expect(osm.export.calls.mostRecent().args[3]).toEqual(jasmine.objectContaining({ pointColor: '#c92a2a' }))
    const form = layers.createLayer.calls.mostRecent().args[0] as FormData
    expect(form.has('style')).toBeFalse()
  })

  it('sends the exact entered style, never a normalized copy', () => {
    component.runSearch()
    const exact = { ...DEFAULT_OSM_STYLE, pointSize: 17.5, polygonOpacity: 0.333 }
    component.onStyleChange(exact)
    component.download('gpkg')
    expect(osm.export.calls.mostRecent().args[3]).toEqual(exact)
  })

  it('blocks save while a cleared numeric field is invalid', () => {
    component.runSearch()
    component.onStyleChange({ ...DEFAULT_OSM_STYLE, lineWidth: NaN })
    expect(component.styleInvalid).toBeTrue()
    component.layerName = 'X'
    osm.export.calls.reset()
    component.saveLayer()
    expect(osm.export).not.toHaveBeenCalled()
    expect(component.saveError).toContain('style')
  })

  it('blocks export while an opted-in style is invalid', () => {
    component.runSearch()
    component.styleEnabled = true
    component.osmStyle = { ...DEFAULT_OSM_STYLE, pointColor: 'red' }
    osm.export.calls.reset()
    component.download('gpkg')
    expect(osm.export).not.toHaveBeenCalled()
  })

  it('removes preview on destroy and new search', () => {
    component.runSearch()
    component.runSearch()
    expect(map.removeLayer).toHaveBeenCalledTimes(1)
    component.ngOnDestroy()
    expect(map.removeLayer).toHaveBeenCalledTimes(2)
  })
})
