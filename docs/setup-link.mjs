import {DETECTOR} from './geometry.mjs';

const PREFIX = '#setup=';
const VERSION = 1;
const MAX_LINK_SIZE = 320_000;
const MAX_SETUP_BYTES = 800_000;
const PIXELS = DETECTOR.width * DETECTOR.height;

function base64Url(bytes) {
  let binary = '';
  for (let start = 0; start < bytes.length; start += 8192) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decodeBase64(value) {
  if (typeof value !== 'string' || !/^[\w-]+$/.test(value)) throw Error('Invalid setup data.');
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), byte => byte.charCodeAt(0));
}

function packMask(mask) {
  const packed = new Uint8Array(Math.ceil(PIXELS / 8));
  for (let i = 0; i < PIXELS; i++) packed[i >> 3] |= (mask[i] ? 1 : 0) << (i & 7);
  return base64Url(packed);
}

function unpackMask(value) {
  const packed = decodeBase64(value);
  if (packed.length !== Math.ceil(PIXELS / 8)) throw Error('Invalid detector mask.');
  return Uint8Array.from({length: PIXELS}, (_, i) => (packed[i >> 3] >> (i & 7)) & 1);
}

async function decompress(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) return new Blob(chunks).text();
    total += value.byteLength;
    if (total > MAX_SETUP_BYTES) {
      await reader.cancel();
      throw Error('The saved setup is too large.');
    }
    chunks.push(value);
  }
}

export async function encodeSetup(setup, mask, baseUrl) {
  const json = new Blob([JSON.stringify({version: VERSION, setup, mask: mask && packMask(mask)})]);
  if (json.size > MAX_SETUP_BYTES) throw Error('This setup is too large for a link.');
  const compressed = json.stream().pipeThrough(new CompressionStream('gzip'));
  const encoded = base64Url(new Uint8Array(await new Response(compressed).arrayBuffer()));
  if (encoded.length > MAX_LINK_SIZE) throw Error('This mask makes the setup too large for a link.');
  const url = new URL(baseUrl);
  url.hash = PREFIX + encoded;
  return url.href;
}

export async function decodeSetup(hash) {
  if (!hash.startsWith(PREFIX)) return null;
  const encoded = hash.slice(PREFIX.length);
  if (encoded.length > MAX_LINK_SIZE) throw Error('This setup link is too large.');
  const {version, setup, mask} = JSON.parse(await decompress(decodeBase64(encoded)));
  if (version !== VERSION) throw Error('This setup link uses an unsupported format.');
  if (!setup || typeof setup !== 'object' || Array.isArray(setup)) throw Error('Invalid setup data.');
  return {setup, mask: mask === null ? null : unpackMask(mask)};
}
