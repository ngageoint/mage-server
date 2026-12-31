const fs = require('fs-extra');
const os = require('os');
const path = require('path');
const { GeoPackageAPI } = require('@ngageoint/geopackage');
const { applyStyle } = require('./osm-style');

// Always use the installed Mage GeoPackage implementation. The returned file
// follows the ordinary /api/layers multipart upload/validation/storage path.
async function exportGeoPackage(features, style = undefined, place = false) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mage-osm-'));
  let gp;
  try {
    const file = path.join(directory, 'osm-search.gpkg');
    gp = await GeoPackageAPI.create(file);
    const table = place ? 'place' : 'osm_features';
    const columns = place ? ['name', 'source', 'attribution'] : ['osm_id', 'osm_type', 'name', 'tags', 'source', 'attribution'];
    gp.createFeatureTableFromProperties(table, columns.map(name => ({ name, dataType: 'TEXT' })));
    // Use the synchronous single-feature API: bulk insertion in GeoPackage 4
    // schedules work outside its Promise executor and can fail without rejecting.
    for (const feature of features) gp.addGeoJSONFeatureToGeoPackage(feature, table);
    const contents = gp.contentsDao.queryForId(table);
    contents.description = place ? (features[0].properties.attribution || features[0].properties.source || 'MAGE Places') :
      '© OpenStreetMap contributors · ODbL 1.0 · https://www.openstreetmap.org/copyright';
    let west = 180, south = 90, east = -180, north = -90;
    const visit = coordinates => {
      if (typeof coordinates[0] === 'number') {
        west = Math.min(west, coordinates[0]); east = Math.max(east, coordinates[0]);
        south = Math.min(south, coordinates[1]); north = Math.max(north, coordinates[1]);
      } else coordinates.forEach(visit);
    };
    const visitGeometry = geometry => geometry.type === 'GeometryCollection'
      ? geometry.geometries.forEach(visitGeometry) : visit(geometry.coordinates);
    features.forEach(feature => visitGeometry(feature.geometry));
    Object.assign(contents, { min_x: west, min_y: south, max_x: east, max_y: north });
    gp.contentsDao.update(contents);
    if (style !== undefined) await applyStyle(gp, style);
    gp.close();
    gp = null;
    return await fs.readFile(file);
  } finally {
    if (gp) gp.close();
    await fs.remove(directory);
  }
}

module.exports = { exportGeoPackage };
