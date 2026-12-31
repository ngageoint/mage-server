const assert = require('assert');
const fs = require('fs-extra');
const path = require('path');
const os = require('os');
const { Canvas, loadImage } = require('skia-canvas');
const { GeoPackageAPI, FeatureTableStyles, GeometryType } = require('@ngageoint/geopackage');
const { normalizeImage, storeStyle, hydrateStyle } = require('../../src/utilities/layer-symbol');
const { DEFAULT_STYLE, applyStyle, readStyle, withFeatureStyle } = require('../../src/utilities/osm-style');

describe('layer-owned custom image symbols', function () {
  this.timeout(30000);
  let dir;
  beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mage-symbol-test-')); });
  afterEach(async () => { await fs.remove(dir); });
  async function image(type = 'png') {
    const canvas = new Canvas(32, 48), ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ff0000'; ctx.fillRect(10, 0, 12, 48); ctx.fillRect(0, 16, 32, 16);
    return `data:image/${type};base64,${(await canvas.toBuffer(type)).toString('base64')}`;
  }
  it('decodes PNG/JPEG, strips metadata and fits the image into a bounded transparent PNG', async () => {
    for (const type of ['png', 'jpeg']) {
      const normalized = await normalizeImage(await image(type));
      assert(normalized.startsWith('data:image/png;base64,'));
      const decoded = await loadImage(Buffer.from(normalized.split(',')[1], 'base64'));
      assert.equal(decoded.width, 128); assert.equal(decoded.height, 128);
    }
  });
  it('rejects SVG, remote URLs, MIME mismatches, malformed bytes, excessive dimensions and byte sizes', async () => {
    const oversized = new Canvas(513, 1);
    const png = await image();
    for (const uri of [
      'https://example.test/cross.png', 'data:image/svg+xml;base64,PHN2Zy8+',
      png.replace('image/png', 'image/jpeg'), 'data:image/png;base64,aGVsbG8=',
      `data:image/png;base64,${(await oversized.toBuffer('png')).toString('base64')}`,
      `data:image/png;base64,${Buffer.alloc(256 * 1024 + 1).toString('base64')}`,
      // Valid header/dimensions but truncated image must fail during decoding.
      `data:image/png;base64,${Buffer.from(png.split(',')[1], 'base64').subarray(0, 24).toString('base64')}`
    ]) await assert.rejects(normalizeImage(uri), error => error.status === 400);
  });
  it('stores only a reference in layer metadata, hydrates after reload and embeds bytes in every vector table', async () => {
    const style = { ...DEFAULT_STYLE, pointImage: await normalizeImage(await image()), pointSize: 28 };
    const stored = await storeStyle(style, dir, 4);
    assert.match(stored.pointImage, /^symbol:[a-f0-9]{64}$/);
    assert(!JSON.stringify(stored).includes('base64'));
    const hydrated = hydrateStyle(stored, dir, 4);
    assert.deepEqual(hydrated, style);
    assert.throws(() => hydrateStyle(stored, dir, 5)); // Layer scoped.
    const features = await withFeatureStyle([{ geometry: { type: 'Point' }, properties: {} }], hydrated);
    assert.equal(features[0].style.iconUrl, style.pointImage);
    const file = path.join(dir, 'styled.gpkg');
    let gp = await GeoPackageAPI.create(file);
    for (const table of ['places', 'medical']) gp.createFeatureTableFromProperties(table, [{ name: 'name', dataType: 'TEXT' }]);
    await applyStyle(gp, hydrated);
    gp.close();
    gp = await GeoPackageAPI.open(file);
    try {
      assert.deepEqual(readStyle(gp), style);
      for (const table of gp.getFeatureTables()) {
        const icon = new FeatureTableStyles(gp, table).getTableIcon(GeometryType.POINT);
        assert.equal(icon.width, 28);
        assert.equal(icon.contentType, 'image/png');
        assert.equal(Buffer.from(icon.data).toString('base64'), style.pointImage.split(',')[1]);
      }
    } finally { gp.close(); }
  });
});
