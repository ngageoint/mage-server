import { Component, Input } from '@angular/core'
import { CommonModule } from '@angular/common'
import { OsmStyle, describeColor, normalizeOsmStyle, symbolLabel, symbolPath } from './osm-style'

/**
 * Compact legend: point shape + color, line swatch, polygon swatch.
 * Every swatch has a text label, so color is never the only signal.
 */
@Component({
  selector: 'osm-style-symbol',
  standalone: true,
  imports: [CommonModule],
  template: `
    <span class="sym" [class.sym--compact]="compact" role="img" [attr.aria-label]="label">
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        @if (s.pointImage) {
          <image [attr.href]="s.pointImage" width="14" height="14"></image>
        } @else {
          <path [attr.d]="pointPath" [attr.fill]="s.pointColor" stroke="#1f2937" stroke-width="1"></path>
        }
      </svg>
      <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden="true">
        <line x1="1" y1="11" x2="15" y2="3" [attr.stroke]="s.lineColor" [attr.stroke-width]="lineW" stroke-linecap="round"></line>
      </svg>
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <rect x="1.5" y="1.5" width="11" height="11" rx="1" [attr.fill]="s.polygonFill" [attr.fill-opacity]="fillOpacity"
          [attr.stroke]="s.polygonOutline" stroke-width="1.5"></rect>
      </svg>
      <span *ngIf="!compact" class="sym__text">{{ shortLabel }}</span>
    </span>
  `,
  styles: [`
    :host { display: inline-flex; min-width: 0; }
    .sym { display: inline-flex; align-items: center; gap: 3px; min-width: 0; }
    .sym svg { flex: none; }
    .sym__text { font-size: 11px; line-height: 1.2; opacity: .75; margin-left: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  `]
})
export class OsmStyleSymbolComponent {
  s: OsmStyle = normalizeOsmStyle(null)
  @Input() compact = false
  @Input() set style(value: OsmStyle | null | undefined) { this.s = normalizeOsmStyle(value) }

  get pointPath(): string { return symbolPath(this.s.pointSymbol, 14, 1.5) }
  get lineW(): number { return Math.min(4, Math.max(1.5, this.s.lineWidth / 2)) }
  get fillOpacity(): number { return this.s.polygonOpacity }
  get shortLabel(): string { return this.s.pointImage ? 'Custom image' : `${symbolLabel(this.s.pointSymbol)} ${describeColor(this.s.pointColor)}` }
  get label(): string {
    return `Layer style: ${describeColor(this.s.pointColor)} ${this.s.pointSymbol} points, ` +
      `${describeColor(this.s.lineColor)} lines, ${describeColor(this.s.polygonFill)} areas with ${describeColor(this.s.polygonOutline)} outline`
  }
}
