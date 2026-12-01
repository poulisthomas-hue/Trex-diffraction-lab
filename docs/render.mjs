import {DETECTOR} from './geometry.mjs';
import {poissonLogMass} from './counting-statistics.mjs';
import {detectorBinIndex} from './detector-binning.mjs';

const COLORS = [
  [0, 21, 39, 50],
  [0.18, 34, 75, 91],
  [0.4, 30, 133, 132],
  [0.62, 101, 175, 129],
  [0.83, 234, 188, 89],
  [1, 255, 240, 176],
];

const palette = new Uint8Array(3 * 1024);
let stop = 1;
for (let i = 0; i < 1024; i++) {
  const position = i / 1023;
  while (position > COLORS[stop][0]) stop++;
  const lower = COLORS[stop - 1];
  const upper = COLORS[stop];
  const mix = (position - lower[0]) / (upper[0] - lower[0]);
  for (let j = 0; j < 3; j++) palette[3 * i + j] = Math.round(lower[j + 1] + mix * (upper[j + 1] - lower[j + 1]));
}

const LOG_RANGE = 90;

export function logRangeForBackground(limit, backgroundLevel) {
  if (backgroundLevel <= 0) return LOG_RANGE;
  // Keep the brightest background near a third of the ramp when Bragg spots are much brighter.
  return Math.min(1e12, Math.max(LOG_RANGE, (limit / backgroundLevel) ** 1.5));
}

export function scaleMidpoint(max, scale, logRange = LOG_RANGE) {
  return scale === 'log' ? max * Math.expm1(Math.log1p(logRange) / 2) / logRange : max / 2;
}

export function detectorViewPixel(col, row, rotated) {
  return rotated ? {col: DETECTOR.width - 1 - col, row: DETECTOR.height - 1 - row} : {col, row};
}

export function paintFrame(image, pixels, mask, max, scale, logRange = LOG_RANGE, rotated = false, bins = null) {
  const rgba = image.data;
  const stretch = max > 0 ? 1 / max : 0;
  const logarithmic = scale === 'log';
  const logMax = Math.log1p(logRange);
  const stride = rotated ? -4 : 4;
  const {width} = DETECTOR;
  let offset = rotated ? (pixels.length - 1) * 4 : 0;
  for (let i = 0; i < pixels.length; i++, offset += stride) {
    if (mask[i]) {
      rgba[offset] = 6;
      rgba[offset + 1] = 14;
      rgba[offset + 2] = 22;
    } else {
      const photons = bins ? bins.values[detectorBinIndex(i % width, Math.floor(i / width), bins.size, bins.columns)] : pixels[i];
      const intensity = photons * stretch;
      const position = intensity >= 1 ? 1 : logarithmic ? Math.log1p(intensity * logRange) / logMax : intensity;
      const color = 3 * Math.round(1023 * position);
      rgba[offset] = palette[color];
      rgba[offset + 1] = palette[color + 1];
      rgba[offset + 2] = palette[color + 2];
    }
    rgba[offset + 3] = 255;
  }
}

function generator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function poisson(mean, random) {
  if (mean < 30) {
    const target = random();
    let mass = Math.exp(-mean);
    let cdf = mass;
    let n = 0;
    while (target > cdf) {
      n++;
      mass *= mean / n;
      cdf += mass;
    }
    return n;
  }
  // Hörmann's transformed rejection method for larger means.
  const b = 0.931 + 2.53 * Math.sqrt(mean);
  const a = -0.059 + 0.02483 * b;
  const inverseAlpha = 1.1239 + 1.1328 / (b - 3.4);
  const squeeze = 0.9277 - 3.6224 / (b - 2);
  const logMean = Math.log(mean);
  while (true) {
    const u = random() - 0.5;
    const v = random();
    const s = 0.5 - Math.abs(u);
    if (s === 0) continue;
    const n = Math.floor((2 * a / s + b) * u + mean + 0.43);
    if (s >= 0.07 && v <= squeeze) return n;
    if (n < 0 || (s < 0.013 && v > s)) continue;
    if (Math.log(v * inverseAlpha / (a / (s * s) + b)) <= poissonLogMass(n, mean, logMean)) return n;
  }
}

export function sampleFrame(expected, seed) {
  const pixels = new Float64Array(expected.length);
  const random = generator(seed);
  let max = 0;
  let total = 0;
  for (let index = 0; index < pixels.length; index++) {
    const mean = expected[index];
    if (mean <= 0) continue;
    const count = poisson(mean, random);
    pixels[index] = count;
    max = Math.max(max, count);
    total += count;
  }
  return {pixels, max, total};
}
