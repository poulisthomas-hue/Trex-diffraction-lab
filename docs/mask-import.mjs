import {DETECTOR} from './physics.mjs';

const MAX_FILE = 48 * 1024 * 1024;
const PIXELS = DETECTOR.width * DETECTOR.height;
const MAX_NPY = 65536 + 8 * PIXELS;
const SHAPE_ERROR = 'Use a mask with 1,614 rows and 1,030 columns.';
const ARRAY_NAMES = ['gap.npy', 'mask.npy', 'flags.npy', 'valid_mask.npy', 'arr_0.npy'];
const decoder = new TextDecoder();

function readNpy(bytes) {
  if (bytes.length < 10 || bytes[0] !== 0x93 || decoder.decode(bytes.subarray(1, 6)) !== 'NUMPY') {
    throw Error('The selected file does not contain a NumPy array.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = bytes[6];
  if (version < 1 || version > 3 || (version > 1 && bytes.length < 12)) throw Error('Unsupported NumPy array version.');
  const start = version === 1 ? 10 : 12;
  const end = start + (version === 1 ? view.getUint16(8, true) : view.getUint32(8, true));
  if (end > bytes.length || end - start > 65536) throw Error('Invalid NumPy array header.');
  const header = decoder.decode(bytes.subarray(start, end));
  const shape = header.match(/['"]shape['"]\s*:\s*\(\s*(\d+)\s*,\s*(\d+)\s*,?\s*\)/);
  if (Number(shape?.[1]) !== DETECTOR.height || Number(shape?.[2]) !== DETECTOR.width) throw Error(SHAPE_ERROR);
  const type = header.match(/['"]descr['"]\s*:\s*['"]([<>|=]?)([biuf?])(1|2|4|8)?['"]/);
  if (!type) throw Error('Use a Boolean or numeric NumPy mask.');
  const [, endian, kind, bytesPerValue] = type;
  const size = Number(bytesPerValue ?? 1);
  const little = endian !== '>';
  const fortran = /['"]fortran_order['"]\s*:\s*True/.test(header);
  if (bytes.length - end !== size * PIXELS) throw Error('The NumPy mask has an unexpected byte length.');

  let valueAt;
  if (size === 1 && kind !== 'f') valueAt = offset => view.getUint8(offset);
  else if (size === 2 && kind !== 'f') valueAt = offset => view.getUint16(offset, little);
  else if (size === 4 && kind === 'f') valueAt = offset => view.getFloat32(offset, little);
  else if (size === 8 && kind === 'f') valueAt = offset => view.getFloat64(offset, little);
  else if (size === 4) valueAt = offset => view.getUint32(offset, little);
  else if (size === 8) valueAt = offset => view.getUint32(offset, little) || view.getUint32(offset + 4, little);
  else throw Error('Unsupported NumPy mask precision.');
  const values = new Uint8Array(PIXELS);
  for (let row = 0; row < DETECTOR.height; row++) {
    for (let col = 0; col < DETECTOR.width; col++) {
      const index = row * DETECTOR.width + col;
      const fileIndex = fortran ? col * DETECTOR.height + row : index;
      const value = valueAt(end + size * fileIndex);
      if (!Number.isFinite(value)) throw Error('The mask contains a non-finite pixel value.');
      values[index] = value !== 0 ? 1 : 0;
    }
  }
  return values;
}

async function inflate(bytes, length) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const result = new Uint8Array(length);
  let offset = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      if (offset + value.length > result.length) throw Error('The compressed mask is larger than its array header.');
      result.set(value, offset);
      offset += value.length;
    }
  } finally {
    await reader.cancel();
  }
  if (offset !== result.length) throw Error('The compressed mask is incomplete.');
  return result;
}

async function readNpz(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  const limit = Math.max(0, end - 65535);
  while (end >= limit && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < limit) throw Error('The NPZ archive could not be opened.');
  const count = view.getUint16(end + 10, true);
  const available = new Map();
  let offset = view.getUint32(end + 16, true);
  for (let entry = 0; entry < count; entry++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) throw Error('Invalid NPZ archive directory.');
    const nameSize = view.getUint16(offset + 28, true);
    const next = offset + 46 + nameSize + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    if (next > end) throw Error('Invalid NPZ array entry.');
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameSize)).split('/').at(-1);
    if (ARRAY_NAMES.includes(name)) available.set(name, offset);
    offset = next;
  }
  const arrayName = ARRAY_NAMES.find(name => available.has(name));
  if (!arrayName) throw Error('The NPZ needs a gap, mask, flags, valid_mask, or arr_0 array.');
  const entry = available.get(arrayName);
  const method = view.getUint16(entry + 10, true);
  const compressed = view.getUint32(entry + 20, true);
  const length = view.getUint32(entry + 24, true);
  const local = view.getUint32(entry + 42, true);
  if (length > MAX_NPY || local + 30 > end || view.getUint32(local, true) !== 0x04034b50) throw Error('Invalid NPZ mask data.');
  const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
  if (start + compressed > end) throw Error('The NPZ mask data are incomplete.');
  let content = bytes.subarray(start, start + compressed);
  if (method === 8) content = await inflate(content, length);
  else if (method !== 0 || content.length !== length) throw Error('Unsupported NPZ compression format.');
  return {values: readNpy(content), arrayName: arrayName.slice(0, -4), suggestedConvention: arrayName === 'valid_mask.npy' ? 'zero' : null};
}

async function readPng(file) {
  const header = new DataView(await file.slice(0, 24).arrayBuffer());
  if (header.byteLength !== 24 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a) {
    throw Error('The selected file does not contain a PNG image.');
  }
  if (header.getUint32(16) !== DETECTOR.width || header.getUint32(20) !== DETECTOR.height) throw Error(SHAPE_ERROR);
  const image = await createImageBitmap(file, {colorSpaceConversion: 'none'});
  const canvas = document.createElement('canvas');
  canvas.width = DETECTOR.width;
  canvas.height = DETECTOR.height;
  const context = canvas.getContext('2d', {willReadFrequently: true});
  context.drawImage(image, 0, 0);
  image.close();
  const {data} = context.getImageData(0, 0, canvas.width, canvas.height);
  const values = new Uint8Array(PIXELS);
  for (let i = 0; i < values.length; i++) {
    const p = i * 4;
    values[i] = data[p + 3] && (data[p] || data[p + 1] || data[p + 2]) ? 1 : 0;
  }
  return {values};
}

export async function loadMask(file) {
  if (file.size > MAX_FILE) throw Error('Choose a mask smaller than 48 MB.');
  const extension = file.name.split('.').at(-1).toLowerCase();
  if (extension === 'png') return readPng(file);
  if (extension !== 'npy' && extension !== 'npz') throw Error('Choose a NumPy mask or PNG.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (extension === 'npy') return {values: readNpy(bytes)};
  return readNpz(bytes);
}
