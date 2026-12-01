import {DETECTOR} from './geometry.mjs';

export const DEFAULT_BIN_SIZE = 8;
export const BIN_SIZES = Object.freeze([1, 4, 8]);

export function detectorBinIndex(col, row, size, columns) {
  return Math.floor(row / size) * columns + Math.floor(col / size);
}

export function binDetectorFrame(pixels, mask, size) {
  const {width, height} = DETECTOR;
  const columns = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  const values = new Float64Array(columns * rows);
  const active = new Uint16Array(values.length);
  for (let row = 0; row < height; row++) {
    const binOffset = Math.floor(row / size) * columns;
    const pixelOffset = row * width;
    for (let col = 0; col < width; col++) {
      const pixel = pixelOffset + col;
      if (mask[pixel]) continue;
      const bin = binOffset + Math.floor(col / size);
      values[bin] += pixels[pixel];
      active[bin]++;
    }
  }
  let peak = 0;
  for (const value of values) peak = Math.max(peak, value);
  return {size, columns, values, active, peak};
}
