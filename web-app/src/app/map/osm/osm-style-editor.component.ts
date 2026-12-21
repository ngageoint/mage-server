import { ChangeDetectorRef, Component, DestroyRef, EventEmitter, Input, Output, inject, OnDestroy } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { OsmService } from './osm.service'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { MatButtonModule } from '@angular/material/button'
import { MatFormFieldModule } from '@angular/material/form-field'
import { MatInputModule } from '@angular/material/input'
import {
  OSM_POINT_SYMBOLS, OSM_STYLE_PRESETS, OsmPointSymbol, OsmStyle, OsmStylePreset,
  describeColor, normalizeOsmStyle, osmStylesEqual, symbolLabel, symbolPath, validateOsmStyle
} from './osm-style'
import { OsmStyleSymbolComponent } from './osm-style-symbol.component'

type ColorKey = 'pointColor' | 'lineColor' | 'polygonFill' | 'polygonOutline'
type NumberKey = 'pointSize' | 'lineWidth' | 'polygonWidth'

const HEX = /^#[0-9a-fA-F]{6}$/
let nextId = 0

/**
 * Reusable editor for the flat OSM style contract.
 * Emits the RAW entered style on every edit (cleared numbers become NaN, invalid
 * colors stay as typed) so parents validate and block sending. Only drawing uses
 * a normalized copy; input is never silently corrected.
 */
@Component({
  selector: 'osm-style-editor',
  standalone: true,
  imports: [CommonModule, FormsModule, MatButtonModule, MatFormFieldModule, MatInputModule, OsmStyleSymbolComponent],
  templateUrl: './osm-style-editor.component.html',
  styleUrls: ['./osm-style-editor.component.scss']
})
export class OsmStyleEditorComponent implements OnDestroy {
  private readonly osm = inject(OsmService)
  private readonly cdr = inject(ChangeDetectorRef)
  private readonly destroyRef = inject(DestroyRef)
  private imageGeneration = 0
  symbolBusy = false
  symbolError = ''
  private symbolLayerId?: number | string
  @Input() set customSymbolLayerId(id: number | string | undefined) {
    if (id !== this.symbolLayerId) { this.imageGeneration++; this.setSymbolBusy(false) }
    this.symbolLayerId = id
  }
  get customSymbolLayerId(): number | string | undefined { return this.symbolLayerId }
  @Output() symbolBusyChange = new EventEmitter<boolean>()
  private setSymbolBusy(value: boolean): void { this.symbolBusy = value; this.symbolBusyChange.emit(value) }
  readonly uid = `osm-style-${++nextId}`
  readonly presets = OSM_STYLE_PRESETS
  readonly symbols = OSM_POINT_SYMBOLS
  readonly colorFields: Array<{ key: ColorKey, label: string }> = [
    { key: 'pointColor', label: 'Point color' },
    { key: 'lineColor', label: 'Line color' },
    { key: 'polygonFill', label: 'Area fill' },
    { key: 'polygonOutline', label: 'Area outline' }
  ]

  /** Raw values exactly as entered. */
  value: OsmStyle = normalizeOsmStyle(null)
  /** Safe copy for drawing only. */
  safe: OsmStyle = this.value

  @Input() disabled = false
  @Input() set style(v: OsmStyle | null | undefined) {
    if (v === this.value) return
    this.value = v ? { ...v } : normalizeOsmStyle(null)
    this.safe = normalizeOsmStyle(this.value)
  }
  @Output() styleChange = new EventEmitter<OsmStyle>()

  get errors(): string[] { return validateOsmStyle(this.value) }
  get opacityPercent(): number | null {
    const o = this.value.polygonOpacity
    return typeof o === 'number' && Number.isFinite(o) ? Math.round(o * 10000) / 100 : null
  }

  isPreset(p: OsmStylePreset): boolean { return osmStylesEqual(p.style, this.value) }
  symbolLabel(s: OsmPointSymbol): string { return symbolLabel(s) }
  symbolPath(s: OsmPointSymbol, size: number, pad = 1.5): string { return symbolPath(s, size, pad) }
  colorName(v: string): string { return HEX.test(v || '') ? describeColor(v) : 'invalid color' }
  hexInvalid(key: ColorKey): boolean { return !HEX.test(this.value[key] || '') }
  numberInvalid(key: NumberKey | 'polygonOpacity'): boolean {
    const n = this.value[key]
    const [min, max] = key === 'pointSize' ? [8, 48] : key === 'polygonOpacity' ? [0, 1] : [1, 12]
    return typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max
  }

  applyPreset(p: OsmStylePreset): void { this.removeImage(); this.update({ ...p.style }) }
  setSymbol(s: OsmPointSymbol): void { this.removeImage(); this.update({ pointSymbol: s }) }
  setColor(key: ColorKey, v: string): void { this.update({ [key]: String(v ?? '') } as Partial<OsmStyle>) }
  setNumber(key: NumberKey, raw: unknown): void { this.update({ [key]: this.toNumber(raw) } as Partial<OsmStyle>) }
  setOpacityPercent(raw: unknown): void { this.update({ polygonOpacity: this.toNumber(raw) / 100 }) }

  ngOnDestroy(): void { this.imageGeneration++ }

  async selectImage(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file || this.disabled || this.customSymbolLayerId == null) return
    this.symbolError = ''
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 256 * 1024) {
      this.symbolError = 'Choose a PNG or JPEG up to 256 KB and 512 × 512 pixels.'
      return
    }
    const generation = ++this.imageGeneration
    const id = this.customSymbolLayerId
    this.setSymbolBusy(true)
    const reader = new FileReader()
    reader.onerror = () => {
      if (generation !== this.imageGeneration) return
      this.setSymbolBusy(false); this.symbolError = 'Could not read this image.'; this.cdr.markForCheck()
    }
    reader.onload = () => {
      if (generation !== this.imageGeneration || id !== this.customSymbolLayerId) return
      this.osm.prepareLayerSymbol(id, String(reader.result)).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: result => {
          if (generation !== this.imageGeneration || id !== this.customSymbolLayerId) return
          this.setSymbolBusy(false)
          this.update({ pointImage: result.image })
          this.cdr.markForCheck()
        },
        error: error => {
          if (generation !== this.imageGeneration || id !== this.customSymbolLayerId) return
          this.setSymbolBusy(false)
          this.symbolError = OsmService.errorMessage(error, 'Could not prepare this symbol. Your saved style is unchanged.')
          this.cdr.markForCheck()
        }
      })
    }
    reader.readAsDataURL(file)
  }

  removeImage(): void { this.imageGeneration++; this.setSymbolBusy(false); this.update({ pointImage: undefined }) }

  private toNumber(raw: unknown): number {
    if (raw === '' || raw == null) return NaN
    return typeof raw === 'number' ? raw : Number(raw)
  }

  private update(patch: Partial<OsmStyle>): void {
    if (this.disabled) return
    this.value = { ...this.value, ...patch }
    this.safe = normalizeOsmStyle(this.value)
    this.styleChange.emit(this.value)
  }
}
