import { DEFAULT_OSM_STYLE, describeColor, isOsmCompatibleLayer, normalizeOsmStyle, osmStylesEqual, pathStyle, pointSvg, validateOsmStyle, withStyleVersion } from './osm-style'

describe('osm-style', () => {
  it('normalizes into a complete in-range style', () => {
    const s = normalizeOsmStyle({ pointSize: 99, lineWidth: 0, polygonOpacity: 2, pointColor: 'nope' } as any)
    expect(s.pointSize).toBe(48)
    expect(s.lineWidth).toBe(1)
    expect(s.polygonOpacity).toBe(1)
    expect(s.pointColor).toBe(DEFAULT_OSM_STYLE.pointColor)
    expect(Object.keys(s).sort()).toEqual(Object.keys(DEFAULT_OSM_STYLE).sort())
  })

  it('keeps valid fractional values exactly when normalizing for drawing', () => {
    const s = normalizeOsmStyle({ ...DEFAULT_OSM_STYLE, pointSize: 17.5, polygonOpacity: 0.333 })
    expect(s.pointSize).toBe(17.5)
    expect(s.polygonOpacity).toBe(0.333)
    expect(normalizeOsmStyle({ ...DEFAULT_OSM_STYLE, pointSize: '20' as any }).pointSize).toBe(DEFAULT_OSM_STYLE.pointSize)
  })

  it('validates the contract', () => {
    expect(validateOsmStyle({ ...DEFAULT_OSM_STYLE })).toEqual([])
    expect(validateOsmStyle({ ...DEFAULT_OSM_STYLE, polygonWidth: 13 }).length).toBe(1)
    expect(validateOsmStyle({ ...DEFAULT_OSM_STYLE, lineWidth: NaN, polygonFill: 'blue' }).length).toBe(2)
    expect(validateOsmStyle({ ...DEFAULT_OSM_STYLE, lineWidth: 2.5, polygonOpacity: 0.123 })).toEqual([])
    expect(validateOsmStyle({ ...DEFAULT_OSM_STYLE, pointSymbol: 'star' as any }).length).toBe(1)
  })

  it('detects compatible OSM packages', () => {
    expect(isOsmCompatibleLayer({ type: 'GeoPackage', tables: [{ name: 'osm_features', type: 'feature' }] })).toBeTrue()
    expect(isOsmCompatibleLayer({ type: 'GeoPackage', tables: [{ name: 'osm_features', type: 'tile' }] })).toBeFalse()
    expect(isOsmCompatibleLayer({ type: 'Feature' })).toBeTrue()
    expect(isOsmCompatibleLayer({ type: 'GeoPackage', tables: [{ name: 'places', type: 'feature' }] })).toBeTrue()
    expect(isOsmCompatibleLayer({ type: 'Imagery' })).toBeFalse()
  })

  it('cache-busts urls', () => {
    expect(withStyleVersion('/a.png', 3)).toBe('/a.png?v=3')
    expect(withStyleVersion('/a.png?t=1', 3)).toBe('/a.png?t=1&v=3')
    expect(withStyleVersion('/a.png', undefined)).toBe('/a.png')
  })

  it('keeps selection distinct for paths and points', () => {
    const sel = pathStyle(DEFAULT_OSM_STYLE, 'Polygon', true)
    const un = pathStyle(DEFAULT_OSM_STYLE, 'Polygon', false)
    expect(sel['dashArray']).toBeTruthy()
    expect(un['color']).not.toBe(sel['color'])
    expect(pointSvg(DEFAULT_OSM_STYLE, true).html).toContain('stroke-dasharray')
    expect(pointSvg(DEFAULT_OSM_STYLE, false).html).not.toContain('stroke-dasharray')
    expect(pointSvg(DEFAULT_OSM_STYLE, true).size).toBeGreaterThan(pointSvg(DEFAULT_OSM_STYLE, false).size)
  })

  it('names colors and compares styles', () => {
    expect(describeColor('#2563eb')).toContain('blue')
    expect(describeColor('#c92a2a')).toContain('red')
    expect(osmStylesEqual(DEFAULT_OSM_STYLE, { ...DEFAULT_OSM_STYLE, pointColor: '#2563EB' })).toBeTrue()
  })
})
