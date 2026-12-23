const assert = require('assert');
const fs = require('fs-extra');
const os = require('os');
const path = require('path');
const { GeoPackageAPI, FeatureTableStyles, GeometryType, FeatureTiles } = require('@ngageoint/geopackage');
const { Canvas, loadImage } = require('skia-canvas');
const { DEFAULT_STYLE, validateStyle, readStyle, applyStyle, withFeatureStyle, assertCompatible } = require('../../src/utilities/osm-style');
const { exportGeoPackage } = require('../../src/utilities/osm-geopackage');
const { exportCsv, exportKml } = require('../../src/utilities/osm-download');

const features = [
  { type: 'Feature', geometry: { type: 'Point', coordinates: [-77.125, 38.125] } },
  { type: 'Feature', geometry: { type: 'LineString', coordinates: [[-77.127, 38.124], [-77.123, 38.126]] } },
  { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-77.128, 38.123], [-77.128, 38.124], [-77.127, 38.124], [-77.128, 38.123]]] } }
].map((feature, i) => ({ ...feature, properties: {
  osm_id: String(i + 1), osm_type: i ? 'way' : 'node', name: '=<script>&" fixture',
  tags: '{"source":"synthetic"}', source: `https://www.openstreetmap.org/node/${i + 1}`, attribution: 'OSM contributors'
} }));

describe('explicit OSM layer styles', function () {
  this.timeout(30000);
  let dir;
  beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mage-style-test-')); });
  afterEach(async () => { await fs.remove(dir); });
  async function packageFile(style) {
    const file = path.join(dir, 'input.gpkg');
    await fs.writeFile(file, await exportGeoPackage(features, style));
    return file;
  }
  it('rejects remote/SVG payloads, unknown fields and unbounded or coerced values', () => {
    for (const edit of [
      { pointSymbol: '<svg>' }, { pointColor: 'url(https://example.com)' }, { pointSize: 49 },
      { pointSize: 0 }, { lineWidth: '4' }, { polygonWidth: -1 }, { polygonOpacity: NaN },
      { polygonOpacity: 1.1 }, { icon: 'data:image/svg+xml,anything' }
    ]) assert.throws(() => validateStyle({ ...DEFAULT_STYLE, ...edit }), error => error.status === 400);
    assert.throws(() => validateStyle(null));
  });
  it('keeps legacy packages unstyled unless explicitly edited', async () => {
    const gp = await GeoPackageAPI.open(await packageFile());
    try { assert.equal(readStyle(gp), null); assert.equal(gp.getFeatureDao('osm_features').count(), 3); }
    finally { gp.close(); }
  });
  it('styles all vector tables without requiring an OSM schema or changing feature records', async () => {
    const gp = await GeoPackageAPI.create(path.join(dir, 'ordinary.gpkg'));
    try {
      for (const name of ['places', 'routes']) {
        gp.createFeatureTableFromProperties(name, [{ name: 'name', dataType: 'TEXT' }]);
        gp.addGeoJSONFeatureToGeoPackage({ type: 'Feature',
          geometry: { type: 'Point', coordinates: [-77, 38] }, properties: { name: 'Fictional place' } }, name);
      }
      const before = gp.getFeatureTables().map(name => gp.getFeatureDao(name).queryForAll());
      await applyStyle(gp, { ...DEFAULT_STYLE, pointColor: '#ed2034', pointSymbol: 'diamond' });
      assert.equal(readStyle(gp).pointSymbol, 'diamond');
      gp.getFeatureTables().forEach((name, index) => {
        assert.equal(new FeatureTableStyles(gp, name).getTableIcon(GeometryType.POINT).name, 'MAGE diamond #ed2034');
        assert.deepEqual(gp.getFeatureDao(name).queryForAll(), before[index]);
      });
    } finally { gp.close(); }
  });
  it('does not pretend a package without vector features can be recolored', () => {
    assert.throws(() => assertCompatible({ getFeatureTables: () => [] }), error => error.status === 400);
  });
  it('keeps legacy feature styling and data unless a bounded layer style is explicitly supplied', async () => {
    const source = [{ ...features[0], style: { iconUrl: 'original-icon', customValue: 'keep' } }, features[1], features[2]];
    const before = JSON.stringify(source);
    assert.strictEqual(await withFeatureStyle(source, null), source);
    const result = await withFeatureStyle(source, { ...DEFAULT_STYLE, lineColor: '#123456', polygonFill: '#654321' });
    assert.equal(JSON.stringify(source), before);
    assert(result[0].style.iconUrl.startsWith('data:image/png;base64,'));
    assert.equal(result[0].style.customValue, 'keep');
    assert.equal(result[1].style.color, '#123456');
    assert.equal(result[2].style.fillColor, '#654321');
    assert.strictEqual(result[0].geometry, source[0].geometry);
    assert.strictEqual(result[0].properties, source[0].properties);
  });
  it('round-trips styles, embedded icons and all feature data without changing rows', async () => {
    const file = await packageFile({ ...DEFAULT_STYLE, pointSymbol: 'diamond', polygonOpacity: 0 });
    let gp = await GeoPackageAPI.open(file);
    const before = gp.getFeatureDao('osm_features').queryForAll().map(row => JSON.stringify(row));
    assert.equal(readStyle(gp).pointSymbol, 'diamond');
    await applyStyle(gp, { ...DEFAULT_STYLE, pointSymbol: 'triangle', lineColor: '#00ff00', polygonOpacity: 1 });
    gp.close();
    gp = await GeoPackageAPI.open(file);
    try {
      const styles = new FeatureTableStyles(gp, 'osm_features');
      assert.equal(styles.getTableStyle(GeometryType.LINESTRING).getHexColor().toLowerCase(), '#00ff00');
      assert.equal(styles.getTableStyle(GeometryType.POLYGON).getFillOpacity(), 1);
      const icon = styles.getTableIcon(GeometryType.POINT);
      assert.equal(icon.contentType, 'image/png');
      assert.equal(icon.width, 16);
      assert(icon.data.length < 20000);
      assert.equal(readStyle(gp).pointSymbol, 'triangle');
      assert.deepEqual(gp.getFeatureDao('osm_features').queryForAll().map(row => JSON.stringify(row)), before);
      assert.deepEqual(gp.validate().filter(error => error.fatal), []);
    } finally { gp.close(); }
  });
  it('renders distinctly colored symbols through the actual GeoPackage FeatureTiles renderer', async () => {
    const file = await packageFile({ ...DEFAULT_STYLE, pointSize: 40, pointColor: '#ff0000', pointSymbol: 'square',
      lineColor: '#00ff00', polygonFill: '#ffff00', polygonOpacity: 1 });
    const gp = await GeoPackageAPI.open(file);
    let tiles;
    try {
      tiles = new FeatureTiles(gp.getFeatureDao('osm_features'), 256, 256);
      const z = 14, x = Math.floor((-77.125 + 180) / 360 * 2 ** z);
      const y = Math.floor((1 - Math.asinh(Math.tan(38.125 * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
      const uri = await tiles.drawTile(x, y, z);
      const canvas = new Canvas(256, 256), ctx = canvas.getContext('2d');
      ctx.drawImage(await loadImage(uri), 0, 0);
      const pixels = ctx.getImageData(0, 0, 256, 256).data;
      let red = 0, green = 0, yellow = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > 220 && pixels[i + 1] < 40 && pixels[i + 2] < 40 && pixels[i + 3] > 220) red++;
        if (pixels[i] < 40 && pixels[i + 1] > 220 && pixels[i + 2] < 40 && pixels[i + 3] > 220) green++;
        if (pixels[i] > 220 && pixels[i + 1] > 220 && pixels[i + 2] < 40 && pixels[i + 3] > 220) yellow++;
      }
      assert(red > 300, `expected embedded red square, found ${red} red pixels`);
      assert(green > 4, `expected green line, found ${green} green pixels`);
      assert(yellow > 4, `expected yellow polygon, found ${yellow} yellow pixels`);
    } finally { tiles?.cleanup(); gp.close(); }
  });
  it('includes escaped KML definitions and formula-safe, data-only CSV style metadata', () => {
    const kml = exportKml(features, { ...DEFAULT_STYLE, lineColor: '#123456', polygonOpacity: 0.5 }).toString();
    assert(kml.includes('<color>ff563412</color>'));
    assert(kml.includes('<Style id="osm-point">'));
    assert(kml.includes('<styleUrl>#osm-line</styleUrl>'));
    assert(kml.includes('&lt;script&gt;&amp;&quot;'));
    assert(!kml.includes('<script>'));
    const csv = exportCsv(features, DEFAULT_STYLE).toString();
    assert(csv.includes('style_pointSymbol'));
    assert(csv.includes('"\'=<script>'));
    assert(csv.includes('"circle"'));
    assert(!exportCsv(features).toString().includes('style_point'));
    assert(!exportKml(features).toString().includes('<Style'));
  });
});
