import { OsmStyleEditorComponent } from './osm-style-editor.component'
import { DEFAULT_OSM_STYLE, OsmStyle } from './osm-style'
import { TestBed } from '@angular/core/testing'
import { provideHttpClient } from '@angular/common/http'
import { OsmService } from './osm.service'
import { Subject } from 'rxjs'

describe('OsmStyleEditorComponent', () => {
  let editor: OsmStyleEditorComponent
  let emitted: OsmStyle[]

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient()] })
    editor = TestBed.createComponent(OsmStyleEditorComponent).componentInstance
    editor.style = { ...DEFAULT_OSM_STYLE }
    emitted = []
    editor.styleChange.subscribe(s => emitted.push(s))
  })

  it('emits raw out-of-range and cleared numbers without clamping', () => {
    editor.setNumber('pointSize', 99)
    expect(emitted[0].pointSize).toBe(99)
    editor.setNumber('lineWidth', '')
    expect(Number.isNaN(emitted[1].lineWidth)).toBeTrue()
    expect(editor.numberInvalid('lineWidth')).toBeTrue()
    expect(editor.errors.length).toBe(2)
    expect(editor.safe.pointSize).toBe(48)
  })

  it('emits invalid colors as typed and draws with a safe fallback', () => {
    editor.setColor('pointColor', '#12')
    expect(emitted[0].pointColor).toBe('#12')
    expect(editor.hexInvalid('pointColor')).toBeTrue()
    expect(editor.safe.pointColor).toBe(DEFAULT_OSM_STYLE.pointColor)
  })

  it('keeps fractional values exactly', () => {
    editor.setOpacityPercent(33.3)
    expect(emitted[0].polygonOpacity).toBeCloseTo(0.333, 10)
    editor.setNumber('polygonWidth', 2.5)
    expect(emitted[1].polygonWidth).toBe(2.5)
    expect(editor.errors).toEqual([])
  })

  it('previews, resizes and removes custom symbols without changing the saved input', () => {
    const original = { ...DEFAULT_OSM_STYLE, pointImage: 'data:image/png;base64,iVBORw0KGgo=' }
    editor.style = original
    expect(editor.safe.pointImage).toBe(original.pointImage)
    editor.setNumber('pointSize', 32)
    expect(editor.value.pointImage).toBe(original.pointImage)
    editor.setSymbol('triangle')
    expect(editor.value.pointImage).toBeUndefined()
    expect(editor.value.pointSymbol).toBe('triangle')
    expect(original.pointImage).toBeTruthy()
  })

  it('validates upload files, reports preparation failures and ignores an obsolete layer response', async () => {
    editor.customSymbolLayerId = 9
    const upload = (file: File) => ({ target: { files: [file], value: file.name } }) as unknown as Event
    await editor.selectImage(upload(new File(['<svg/>'], 'bad.svg', { type: 'image/svg+xml' })))
    expect(editor.symbolError).toContain('PNG or JPEG')
    const pending = new Subject<{ image: string }>()
    const prepare = spyOn(TestBed.inject(OsmService), 'prepareLayerSymbol').and.returnValue(pending)
    const file = new File(['fictional image'], 'cross.png', { type: 'image/png' })
    await editor.selectImage(upload(file))
    // FileReader is asynchronous; wait for its load rather than invoking the handler ourselves.
    for (let i = 0; i < 50 && !prepare.calls.count(); i++) await new Promise(resolve => setTimeout(resolve, 10))
    expect(editor.symbolBusy).toBeTrue()
    pending.error(new Error('Invalid image'))
    expect(editor.symbolError).toContain('Invalid image')
    expect(editor.symbolBusy).toBeFalse()
    expect(emitted.length).toBe(0)
    const next = new Subject<{ image: string }>()
    prepare.and.returnValue(next)
    await editor.selectImage(upload(file))
    for (let i = 0; i < 50 && prepare.calls.count() < 2; i++) await new Promise(resolve => setTimeout(resolve, 10))
    editor.customSymbolLayerId = 10
    next.next({ image: 'data:image/png;base64,iVBORw0KGgo=' })
    expect(editor.value.pointImage).toBeUndefined()
    expect(editor.symbolBusy).toBeFalse()
  })
})
