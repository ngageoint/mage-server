const { ATTRIBUTION } = require('./osm-search');
const { validateStyle } = require('./osm-style');

const xml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
}[char]));

function csvCell(value) {
  let text = String(value ?? '');
  // OSM strings are untrusted. Prevent spreadsheet formula execution.
  if (typeof value !== 'number' && /^[\s]*[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

function exportCsv(features, input) {
  const style = input === undefined ? null : validateStyle(input);
  const fields = ['osm_id', 'osm_type', 'name', 'geometry_type', 'longitude', 'latitude',
    'geometry_geojson', 'tags', 'source', 'attribution'];
  const rows = features.map(feature => {
    const p = feature.properties;
    const point = feature.geometry.type === 'Point' ? feature.geometry.coordinates : [];
    return [p.osm_id, p.osm_type, p.name, feature.geometry.type, point[0], point[1],
      JSON.stringify(feature.geometry), p.tags, p.source, p.attribution || ATTRIBUTION,
      ...(style ? Object.values(style) : [])];
  });
  if (style) fields.push(...Object.keys(style).map(key => `style_${key}`));
  return Buffer.from('\ufeff' + [fields, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n', 'utf8');
}

function geometryKml(geometry) {
  const coords = points => points.map(point => point.join(',')).join(' ');
  const ring = points => `<LinearRing><coordinates>${coords(points)}</coordinates></LinearRing>`;
  const c = geometry.coordinates;
  switch (geometry.type) {
    case 'Point': return `<Point><coordinates>${c.join(',')}</coordinates></Point>`;
    case 'LineString': return `<LineString><coordinates>${coords(c)}</coordinates></LineString>`;
    case 'Polygon': return `<Polygon><outerBoundaryIs>${ring(c[0])}</outerBoundaryIs>${c.slice(1).map(hole => `<innerBoundaryIs>${ring(hole)}</innerBoundaryIs>`).join('')}</Polygon>`;
    case 'MultiPoint':
    case 'MultiLineString':
    case 'MultiPolygon': {
      const type = geometry.type.slice(5);
      return `<MultiGeometry>${c.map(coordinates => geometryKml({ type, coordinates })).join('')}</MultiGeometry>`;
    }
    case 'GeometryCollection': return `<MultiGeometry>${geometry.geometries.map(geometryKml).join('')}</MultiGeometry>`;
    default: throw new Error(`Unsupported KML geometry: ${geometry.type}`);
  }
}

function exportKml(features, input) {
  const style = input === undefined ? null : validateStyle(input);
  const kmlColor = (hex, opacity = 1) => Math.round(opacity * 255).toString(16).padStart(2, '0') + hex.slice(5, 7) + hex.slice(3, 5) + hex.slice(1, 3);
  // Fixed viewer icon URLs only; never fetch user-supplied remote images.
  const icons = { circle: 'paddle/wht-circle', square: 'paddle/wht-square', triangle: 'shapes/triangle', diamond: 'paddle/wht-diamond' };
  const definitions = style ? `<Style id="osm-point"><IconStyle><color>${kmlColor(style.pointColor)}</color><scale>${style.pointSize / 32}</scale><Icon><href>https://maps.google.com/mapfiles/kml/${icons[style.pointSymbol]}.png</href></Icon><hotSpot x="0.5" y="0.5" xunits="fraction" yunits="fraction"/></IconStyle></Style><Style id="osm-line"><LineStyle><color>${kmlColor(style.lineColor)}</color><width>${style.lineWidth}</width></LineStyle></Style><Style id="osm-polygon"><LineStyle><color>${kmlColor(style.polygonOutline)}</color><width>${style.polygonWidth}</width></LineStyle><PolyStyle><color>${kmlColor(style.polygonFill, style.polygonOpacity)}</color><fill>1</fill><outline>1</outline></PolyStyle></Style>` : '';
  const places = features.map(feature => {
    const p = feature.properties;
    const data = { ...p, attribution: p.attribution || ATTRIBUTION, ...(style ? Object.fromEntries(Object.entries(style).map(([key, value]) => [`style_${key}`, value])) : {}) };
    const kind = feature.geometry.type.includes('Point') ? 'point' : feature.geometry.type.includes('Line') ? 'line' : 'polygon';
    return `<Placemark><name>${xml(p.name || feature.id)}</name><ExtendedData>${Object.entries(data)
      .map(([key, value]) => `<Data name="${xml(key)}"><value>${xml(value)}</value></Data>`).join('')}</ExtendedData>${style ? `<styleUrl>#osm-${kind}</styleUrl>` : ''}${geometryKml(feature.geometry)}</Placemark>`;
  }).join('');
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>OSM search results</name><description>${xml(ATTRIBUTION)}</description>${definitions}${places}</Document></kml>`, 'utf8');
}

module.exports = { exportCsv, exportKml };
