import {binDetectorFrame, detectorBinIndex} from './detector-binning.mjs';
import {DETECTOR, projectRay} from './geometry.mjs';
import {surfaceCosine} from './sample-surface.mjs';

export const APERTURE_SIGMA = 3;
export const VISIBILITY_THRESHOLD = 5;

export function measureAperture(frame, reflectionFrame) {
  let signal = 0;
  let background = 0;
  let peakSignal = 0;
  let peakBackground = 0;
  let pixels = 0;
  for (let index = 0; index < reflectionFrame.length; index++) {
    const counts = reflectionFrame[index];
    if (counts <= 0) continue;
    const other = Math.max(0, frame[index] - counts);
    signal += counts;
    background += other;
    if (counts > peakSignal) {
      peakSignal = counts;
      peakBackground = other;
    }
    pixels++;
  }
  return {signal, background, peakSignal, peakBackground, pixels};
}

function localContrast(signal, total) {
  if (signal <= 0) return 0;
  const background = Math.max(0, total - signal);
  // Two equal-area reference bins add half the local background variance.
  return signal / Math.sqrt(signal + 1.5 * background);
}

function binsOnRing(angle, geometry, mask, bins) {
  const indices = new Set();
  const {width, height} = DETECTOR;
  const size = bins?.size ?? 1;
  const columns = bins?.columns ?? width;
  const area = size * size;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const {surface} = geometry;
  const steps = size === 1 ? 28_800 : 7_200;
  for (let step = 0; step < steps; step++) {
    const phi = 2 * Math.PI * step / steps;
    const y = sin * Math.sin(phi);
    if (surface?.grazing && surfaceCosine(surface, y, cos) >= 0) continue;
    const point = projectRay(geometry, [sin * Math.cos(phi), y, cos]);
    if (!point) continue;
    const col = Math.floor(point.col + 0.5);
    const row = Math.floor(point.row + 0.5);
    if (col < 0 || col >= width || row < 0 || row >= height) continue;
    const bin = detectorBinIndex(col, row, size, columns);
    const complete = bins ? bins.active[bin] === area : !mask[bin];
    if (complete) indices.add(bin);
  }
  return indices;
}

export function measureVisibility({frame, reflectionFrame, mask, bins, angle, geometry, single}) {
  const signal = bins ? binDetectorFrame(reflectionFrame, mask, bins.size).values : reflectionFrame;
  const total = bins?.values ?? frame;
  if (single) {
    let brightest = 0;
    for (let index = 1; index < signal.length; index++) {
      if (signal[index] > signal[brightest]) brightest = index;
    }
    return signal[brightest] > 0 ? [localContrast(signal[brightest], total[brightest])] : [];
  }
  const contrasts = Array.from(binsOnRing(angle, geometry, mask, bins), bin => localContrast(signal[bin], total[bin]));
  return contrasts.sort((first, second) => second - first);
}

export function framesForVisibility(contrasts, frames, coverage) {
  if (coverage <= 0 || coverage > 1) return null;
  const contrast = contrasts[Math.ceil(coverage * contrasts.length) - 1];
  if (!(contrast > 0 && frames > 0)) return null;
  return Math.max(1, Math.ceil(frames * (VISIBILITY_THRESHOLD / contrast) ** 2));
}

export function idealTransmissionThickness(mu, twoTheta) {
  if (!(mu > 0) || !(twoTheta >= 0 && twoTheta < Math.PI / 2)) return null;
  const cosine = Math.cos(twoTheta);
  const difference = 1 - cosine;
  if (difference < 1e-8) return 1 / mu;
  return -cosine * Math.log(cosine) / (mu * difference);
}
