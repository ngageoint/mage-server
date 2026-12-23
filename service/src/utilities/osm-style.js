const { Canvas } = require('skia-canvas');
const { FeatureTableStyles, GeometryType } = require('@ngageoint/geopackage');
const { imageBytes, normalizeImage } = require('./layer-symbol');

const DEFAULT_STYLE = Object.freeze({
  pointSymbol: 'circle', pointSize: 16, pointColor: '#2563eb',
  lineColor: '#2563eb', lineWidth: 3, polygonFill: '#2563eb',
  polygonOutline: '#1e3a8a', polygonWidth: 2, polygonOpacity: 0.3
});
const METADATA = 'mage_osm_style';
function invalid(message) { return Object.assign(new Error(message), { status: 400 }); }

// Deliberately not CSS, SVG, URLs or arbitrary icon bytes.
function validateStyle(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(DEFAULT_STYLE).some(key => !Object.hasOwn(input, key)) ||
      Object.keys(input).some(key => key !== 'pointImage' && !Object.hasOwn(DEFAULT_STYLE, key))) {
    throw invalid('Supply the complete layer style using supported fields only.');
  }
  const result = {};
  if (!['circle', 'square', 'triangle', 'diamond'].includes(input.pointSymbol)) throw invalid('Choose a supported point symbol.');
  result.pointSymbol = input.pointSymbol;
  if (input.pointImage != null) {
    imageBytes(input.pointImage);
    result.pointImage = input.pointImage;
  }
  for (const key of ['pointColor', 'lineColor', 'polygonFill', 'polygonOutline']) {
    if (typeof input[key] !== 'string' || !/^#[0-9a-f]{6}$/i.test(input[key])) throw invalid(`${key} must be a six-digit hex color.`);
    result[key] = input[key].toLowerCase();
  }
  for (const [key, min, max] of [['pointSize', 8, 48], ['lineWidth', 1, 12], ['polygonWidth', 1, 12], ['polygonOpacity', 0, 1]]) {
    const value = input[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw invalid(`${key} must be a number from ${min} to ${max}.`);
    }
    result[key] = value;
  }
  return result;
}

function assertCompatible(gp) {
  const tables = gp.getFeatureTables();
  if (!tables.length) throw invalid('This GeoPackage has no vector feature tables to style.');
  return tables;
}

function readStyle(gp) {
  if (!gp.getAttributesTables().includes(METADATA)) return null;
  const dao = gp.getAttributeDao(METADATA);
  const rows = dao.queryForAll();
  if (rows.length !== 1) throw invalid('The OSM style metadata is invalid.');
  const text = dao.getRow(rows[0]).getValueWithColumnName('style');
  if (typeof text !== 'string' || text.length > 352000) throw invalid('The OSM style metadata is too large.');
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw invalid('The OSM style metadata is invalid.'); }
  assertCompatible(gp);
  return validateStyle(parsed);
}

async function pointPng(style) {
  const s = validateStyle(style);
  if (s.pointImage) return imageBytes(await normalizeImage(s.pointImage));
  // Fixed, bounded canvas. The visible symbol fills its declared pixel size.
  const canvas = new Canvas(96, 96);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = s.pointColor;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 8;
  ctx.beginPath();
  if (s.pointSymbol === 'circle') ctx.arc(48, 48, 42, 0, Math.PI * 2);
  else if (s.pointSymbol === 'square') ctx.rect(6, 6, 84, 84);
  else if (s.pointSymbol === 'triangle') { ctx.moveTo(48, 6); ctx.lineTo(90, 90); ctx.lineTo(6, 90); ctx.closePath(); }
  else { ctx.moveTo(48, 6); ctx.lineTo(90, 48); ctx.lineTo(48, 90); ctx.lineTo(6, 48); ctx.closePath(); }
  ctx.fill();
  ctx.stroke();
  return canvas.toBuffer('png');
}

async function applyStyle(gp, input) {
  const tables = assertCompatible(gp);
  const style = validateStyle(input);
  const iconBytes = await pointPng(style);
  for (const table of tables) {
    const styles = new FeatureTableStyles(gp, table);
    // Explicit uniform-layer editing replaces feature/table symbology, not features.
    if (styles.hasRelationship()) styles.deleteRelationships();
    styles.createRelationships();
    for (const type of ['LINESTRING', 'MULTILINESTRING', 'POLYGON', 'MULTIPOLYGON', 'GEOMETRYCOLLECTION']) {
      const row = styles.getStyleDao().newRow();
      const polygon = type.includes('POLYGON') || type === 'GEOMETRYCOLLECTION';
      row.setColor(polygon ? style.polygonOutline : style.lineColor, 1);
      row.setWidth(polygon ? style.polygonWidth : style.lineWidth);
      if (polygon) row.setFillColor(style.polygonFill, style.polygonOpacity);
      styles.setTableStyle(GeometryType[type], row);
    }
    const icon = styles.getIconDao().newRow();
    icon.data = iconBytes;
    icon.contentType = 'image/png';
    icon.name = `MAGE ${style.pointSymbol} ${style.pointColor}`;
    icon.width = style.pointSize;
    icon.height = style.pointSize;
    icon.anchorU = 0.5;
    icon.anchorV = 0.5;
    styles.setTableIcon(GeometryType.POINT, icon);
    styles.setTableIcon(GeometryType.MULTIPOINT, icon);
  }
  if (!gp.getAttributesTables().includes(METADATA)) {
    gp.createAttributesTableFromProperties(METADATA, [{ name: 'style', dataType: 'TEXT' }]);
  } else {
    const dao = gp.getAttributeDao(METADATA);
    for (const row of dao.queryForAll()) dao.deleteById(dao.getRow(row).id);
  }
  gp.addAttributeRow(METADATA, { style: JSON.stringify(style) });
  return style;
}

// Return render metadata, never overwrite the stored geometry, attributes or
// per-feature source styles. Legacy layers are byte-for-byte unchanged here.
async function withFeatureStyle(features, input) {
  if (!input) return features;
  const style = validateStyle(input);
  const iconUrl = `data:image/png;base64,${(await pointPng(style)).toString('base64')}`;
  return features.map(feature => {
    const polygon = /Polygon|GeometryCollection/.test(feature.geometry?.type || '');
    return {
      ...feature,
      style: {
        ...(feature.style || {}),
        iconUrl,
        iconWidth: style.pointSize,
        iconHeight: style.pointSize,
        color: polygon ? style.polygonOutline : style.lineColor,
        weight: polygon ? style.polygonWidth : style.lineWidth,
        opacity: 1,
        fillColor: style.polygonFill,
        fillOpacity: style.polygonOpacity
      }
    };
  });
}

module.exports = { DEFAULT_STYLE, validateStyle, assertCompatible, readStyle, applyStyle, pointPng, withFeatureStyle };
