const fs = require('fs-extra');
const path = require('path');
const { createHash, randomUUID } = require('crypto');
const { Canvas, loadImage } = require('skia-canvas');
const MAX_BYTES = 256 * 1024;
const MAX_DIMENSION = 512;
const RESOURCE = /^symbol:([a-f0-9]{64})$/;
const bad = message => Object.assign(new Error(message), { status: 400 });

function imageBytes(uri) {
  if (typeof uri !== 'string' || uri.length > Math.ceil(MAX_BYTES / 3) * 4 + 30 ||
      !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(uri)) {
    throw bad('Choose a PNG or JPEG image up to 256 KB and 512 × 512 pixels.');
  }
  const bytes = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');
  if (!bytes.length || bytes.length > MAX_BYTES) throw bad('The symbol must be at most 256 KB.');
  let width, height;
  if (uri.startsWith('data:image/png;') && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      bytes.length >= 24 && bytes.toString('ascii', 12, 16) === 'IHDR') {
    width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20);
  } else if (uri.startsWith('data:image/jpeg;') && bytes[0] === 255 && bytes[1] === 216) {
    // Read dimensions before asking the native decoder to allocate any pixels.
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (offset + 2 > bytes.length) break;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
        height = bytes.readUInt16BE(offset + 3); width = bytes.readUInt16BE(offset + 5); break;
      }
      offset += length;
    }
  }
  if (!width || !height || width > MAX_DIMENSION || height > MAX_DIMENSION) {
    throw bad('Use a valid PNG or JPEG from 1 × 1 to 512 × 512 pixels.');
  }
  return bytes;
}

async function normalizeImage(uri) {
  const bytes = imageBytes(uri);
  try {
    const image = await loadImage(bytes);
    if (!image.width || !image.height || image.width > MAX_DIMENSION || image.height > MAX_DIMENSION) throw new Error('dimensions');
    const canvas = new Canvas(128, 128);
    const scale = Math.min(128 / image.width, 128 / image.height);
    const w = image.width * scale, h = image.height * scale;
    canvas.getContext('2d').drawImage(image, (128 - w) / 2, (128 - h) / 2, w, h);
    return `data:image/png;base64,${(await canvas.toBuffer('png')).toString('base64')}`;
  } catch (_) { throw bad('The image could not be decoded. Choose a valid PNG or JPEG.'); }
}

function hydrateStyle(style, baseDirectory, id) {
  if (!style?.pointImage || !RESOURCE.test(style.pointImage)) return style;
  const hash = RESOURCE.exec(style.pointImage)[1];
  const file = path.join(baseDirectory, String(id), 'symbols', `${hash}.png`);
  const bytes = fs.readFileSync(file);
  if (bytes.length > MAX_BYTES || createHash('sha256').update(bytes).digest('hex') !== hash) {
    throw new Error('The saved layer symbol is damaged.');
  }
  return { ...style, pointImage: `data:image/png;base64,${bytes.toString('base64')}` };
}

async function storeStyle(style, baseDirectory, id) {
  if (!style?.pointImage) return style;
  const pointImage = await normalizeImage(hydrateStyle(style, baseDirectory, id).pointImage);
  const bytes = imageBytes(pointImage);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const file = path.join(baseDirectory, String(id), 'symbols', `${hash}.png`);
  await fs.ensureDir(path.dirname(file));
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, bytes, { flag: 'wx' });
    // Readers see either the complete old bytes or complete new bytes, even
    // when another service process saves the same content-addressed symbol.
    await fs.rename(temporary, file);
  } finally { await fs.remove(temporary); }
  return { ...style, pointImage: `symbol:${hash}` };
}

module.exports = { imageBytes, normalizeImage, hydrateStyle, storeStyle };
