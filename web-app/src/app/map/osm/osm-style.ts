/** Flat per-layer style contract shared with the server (see OSM style API). */
export type OsmPointSymbol = 'circle' | 'square' | 'triangle' | 'diamond'

export interface OsmStyle {
  /** Normalized PNG carried by the API; stored as a layer-owned resource on the server. */
  pointImage?: string
  pointSymbol: OsmPointSymbol
  pointSize: number
  pointColor: string
  lineColor: string
  lineWidth: number
  polygonFill: string
  polygonOutline: string
  polygonWidth: number
  polygonOpacity: number
}

export interface OsmStyleResponse {
  style: OsmStyle | null
  version: number
  events: Array<{ id: number, name: string }>
}

export const OSM_POINT_SYMBOLS: OsmPointSymbol[] = ['circle', 'square', 'triangle', 'diamond']

export const DEFAULT_OSM_STYLE: Readonly<OsmStyle> = Object.freeze({
  pointSymbol: 'circle',
  pointSize: 16,
  pointColor: '#2563eb',
  lineColor: '#2563eb',
  lineWidth: 3,
  polygonFill: '#2563eb',
  polygonOutline: '#1e3a8a',
  polygonWidth: 2,
  polygonOpacity: 0.3
})

export interface OsmStylePreset { id: string, label: string, style: OsmStyle }

export const OSM_STYLE_PRESETS: OsmStylePreset[] = [
  { id: 'default', label: 'Default blue', style: { ...DEFAULT_OSM_STYLE } },
  { id: 'medical', label: 'Medical red', style: { pointSymbol: 'square', pointSize: 18, pointColor: '#c92a2a', lineColor: '#c92a2a', lineWidth: 3, polygonFill: '#fa5252', polygonOutline: '#862e2e', polygonWidth: 2, polygonOpacity: 0.3 } },
  { id: 'hazard', label: 'Hazard orange', style: { pointSymbol: 'triangle', pointSize: 20, pointColor: '#e8590c', lineColor: '#e8590c', lineWidth: 4, polygonFill: '#fd7e14', polygonOutline: '#7c2d12', polygonWidth: 3, polygonOpacity: 0.35 } },
  { id: 'water', label: 'Water teal', style: { pointSymbol: 'circle', pointSize: 14, pointColor: '#0c8599', lineColor: '#0c8599', lineWidth: 2, polygonFill: '#3bc9db', polygonOutline: '#0b5563', polygonWidth: 2, polygonOpacity: 0.25 } },
  { id: 'shelter', label: 'Shelter green', style: { pointSymbol: 'diamond', pointSize: 18, pointColor: '#2b8a3e', lineColor: '#2b8a3e', lineWidth: 3, polygonFill: '#51cf66', polygonOutline: '#1b4d26', polygonWidth: 2, polygonOpacity: 0.3 } },
  { id: 'infrastructure', label: 'Infrastructure violet', style: { pointSymbol: 'square', pointSize: 14, pointColor: '#6741d9', lineColor: '#6741d9', lineWidth: 5, polygonFill: '#9775fa', polygonOutline: '#3b2483', polygonWidth: 2, polygonOpacity: 0.2 } }
]

const HEX = /^#[0-9a-fA-F]{6}$/

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback
  const v = n
  return Math.min(max, Math.max(min, v))
}

function hex(v: unknown, fallback: string): string {
  return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fallback
}

/**
 * Returns a complete, in-range copy for SAFE DRAWING ONLY. Never send its result or
 * write it back into user input: valid values are kept exactly (no rounding), and
 * only missing/invalid/out-of-range values are replaced for rendering.
 */
export function normalizeOsmStyle(input: Partial<OsmStyle> | null | undefined): OsmStyle {
  const s: any = input || {}
  const d = DEFAULT_OSM_STYLE
  return {
    ...(safePointImage(s.pointImage) ? { pointImage: s.pointImage } : {}),
    pointSymbol: OSM_POINT_SYMBOLS.includes(s.pointSymbol) ? s.pointSymbol : d.pointSymbol,
    pointSize: clamp(s.pointSize, 8, 48, d.pointSize),
    pointColor: hex(s.pointColor, d.pointColor),
    lineColor: hex(s.lineColor, d.lineColor),
    lineWidth: clamp(s.lineWidth, 1, 12, d.lineWidth),
    polygonFill: hex(s.polygonFill, d.polygonFill),
    polygonOutline: hex(s.polygonOutline, d.polygonOutline),
    polygonWidth: clamp(s.polygonWidth, 1, 12, d.polygonWidth),
    polygonOpacity: clamp(s.polygonOpacity, 0, 1, d.polygonOpacity)
  }
}

/** Validation for user-entered values; returns messages keyed by field. */
export function validateOsmStyle(s: Partial<OsmStyle> | null | undefined): string[] {
  const errors: string[] = []
  if (!s) return ['Style is missing.']
  if (s.pointImage != null && !safePointImage(s.pointImage)) errors.push('Choose a supported PNG symbol.')
  if (!OSM_POINT_SYMBOLS.includes(s.pointSymbol as OsmPointSymbol)) errors.push('Choose a point symbol.')
  const num = (v: any, min: number, max: number, label: string) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) errors.push(`${label} must be between ${min} and ${max}.`)
  }
  num(s.pointSize, 8, 48, 'Point size')
  num(s.lineWidth, 1, 12, 'Line width')
  num(s.polygonWidth, 1, 12, 'Outline width')
  num(s.polygonOpacity, 0, 1, 'Fill opacity')
  for (const [k, label] of [['pointColor', 'Point color'], ['lineColor', 'Line color'], ['polygonFill', 'Fill color'], ['polygonOutline', 'Outline color']] as const) {
    if (typeof s[k] !== 'string' || !HEX.test(s[k] as string)) errors.push(`${label} must be #RRGGBB.`)
  }
  return errors
}

export function osmStylesEqual(a: OsmStyle | null | undefined, b: OsmStyle | null | undefined): boolean {
  if (!a || !b) return a === b
  return a.pointImage === b.pointImage && (Object.keys(DEFAULT_OSM_STYLE) as Array<keyof OsmStyle>).every(k => String(a[k]).toLowerCase() === String(b[k]).toLowerCase())
}

export function safePointImage(image: unknown): image is string {
  return typeof image === 'string' && image.length <= 350000 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)
}

/** UI-only detection; the server performs authoritative validation. */
export function isOsmCompatibleLayer(layer: { type?: string, tables?: Array<{ name: string, type?: string }> } | null | undefined): boolean {
  return !!layer && (layer.type === 'Feature' || (layer.type === 'GeoPackage' && Array.isArray(layer.tables) &&
    layer.tables.some(t => t?.type === 'feature')))
}

/** Appends a cache-busting version to a tile URL template. */
export function withStyleVersion(url: string, version: number | null | undefined): string {
  if (version == null || !Number.isFinite(Number(version))) return url
  return `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(String(version))}`
}

/** Approximate, human-readable color name so color is never the only signal. */
export function describeColor(value: string): string {
  if (!HEX.test(value)) return value
  const r = parseInt(value.slice(1, 3), 16) / 255
  const g = parseInt(value.slice(3, 5), 16) / 255
  const b = parseInt(value.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  let tone = l < 0.25 ? 'dark ' : l > 0.75 ? 'light ' : ''
  if (s < 0.15) return l < 0.12 ? 'black' : l > 0.92 ? 'white' : `${tone}gray`
  let h = 0
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  h = (h * 60 + 360) % 360
  const names: Array<[number, string]> = [[15, 'red'], [40, 'orange'], [65, 'yellow'], [160, 'green'], [195, 'teal'], [250, 'blue'], [290, 'violet'], [335, 'pink'], [360, 'red']]
  const name = names.find(([limit]) => h < limit)![1]
  if (name === 'orange' && l < 0.35) return 'brown'
  return `${tone}${name}`
}

export function symbolLabel(symbol: OsmPointSymbol): string {
  return symbol.charAt(0).toUpperCase() + symbol.slice(1)
}

/** SVG path for a symbol within a size x size box (inset by pad). */
export function symbolPath(symbol: OsmPointSymbol, size: number, pad = 0): string {
  const a = pad, b = size - pad, c = size / 2
  switch (symbol) {
    case 'square': return `M${a} ${a}H${b}V${b}H${a}Z`
    case 'triangle': return `M${c} ${a}L${b} ${b}L${a} ${b}Z`
    case 'diamond': return `M${c} ${a}L${b} ${c}L${c} ${b}L${a} ${c}Z`
    default: {
      const r = c - pad
      return `M${c - r} ${c}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`
    }
  }
}

/**
 * Point marker SVG markup. Selected markers carry a dashed high-contrast halo;
 * unselected markers are muted gray at reduced opacity, keeping their shape.
 */
export function pointSvg(style: OsmStyle, selected: boolean): { html: string, size: number } {
  const halo = selected ? 6 : 0
  const total = style.pointSize + halo * 2
  if (safePointImage(style.pointImage)) {
    return { size: total, html: `<div style="width:${total}px;height:${total}px;padding:${halo}px;box-sizing:border-box;${selected ? 'outline:2px dashed #111827;' : 'opacity:0.55;'}"><img alt="" src="${style.pointImage}" width="${style.pointSize}" height="${style.pointSize}"></div>` }
  }
  const inner = symbolPath(style.pointSymbol, style.pointSize, 1)
  const fill = selected ? style.pointColor : '#9aa0a6'
  const stroke = selected ? '#ffffff' : '#5f6368'
  const haloMarkup = selected
    ? `<path d="${symbolPath(style.pointSymbol, total, 2)}" fill="none" stroke="#111827" stroke-width="2" stroke-dasharray="4 3"/>`
    : ''
  const html = `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${total}" viewBox="0 0 ${total} ${total}" aria-hidden="true">` +
    haloMarkup +
    `<g transform="translate(${halo} ${halo})" opacity="${selected ? 1 : 0.55}"><path d="${inner}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/></g></svg>`
  return { html, size: total }
}

/** Leaflet path options for lines/polygons in the live search preview. */
export function pathStyle(style: OsmStyle, geometryType: string | undefined, selected: boolean): Record<string, unknown> {
  const polygon = /Polygon/.test(geometryType || '')
  if (!selected) {
    return { color: '#868e96', weight: 1, opacity: 0.5, dashArray: undefined, fillColor: '#adb5bd', fillOpacity: polygon ? 0.08 : 0 }
  }
  return polygon
    ? { color: style.polygonOutline, weight: Math.max(style.polygonWidth, 2), opacity: 1, dashArray: '8 5', fillColor: style.polygonFill, fillOpacity: style.polygonOpacity }
    : { color: style.lineColor, weight: style.lineWidth, opacity: 1, dashArray: undefined, fillOpacity: 0 }
}
