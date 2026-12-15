import {DETECTOR, detectorEfficiency, dot, projectRay} from './geometry.mjs';
import {FWHM_TO_SIGMA} from './line-width.mjs';
import {PXS_BACKGROUND_ACTIVE_PIXELS, PXS_BACKGROUND_PER_CYCLE, PXS_BACKGROUND_TILES,
  PXS_BEAM_FWHM, PXS_REFERENCE_POSE, PXS_SPURIOUS_SPOT} from './pxs-calibration.mjs';
import {SOURCES} from './xray-source.mjs';
import {gasTransmission} from './photon-path.mjs';

export const TUBE_REFERENCE_POSE = Object.freeze({
  distance: 86, arm: 0, centerX: 496, centerY: 970,
});

const {width, height, pitch} = DETECTOR;
const referencePixels = TUBE_REFERENCE_POSE.distance / pitch;
const beamProfiles = {
  tube: {distance: TUBE_REFERENCE_POSE.distance, fwhm: [4.6, 4.9]},
  pxs: {distance: PXS_REFERENCE_POSE.distance, fwhm: PXS_BEAM_FWHM},
};
const beamDirection = [0, 0, 1];
const pxsSpotVector = [
  (PXS_SPURIOUS_SPOT.col - PXS_REFERENCE_POSE.centerX) * pitch,
  (PXS_REFERENCE_POSE.centerY - PXS_SPURIOUS_SPOT.row) * pitch,
  PXS_REFERENCE_POSE.distance,
];
const pxsSpotLength = Math.hypot(...pxsSpotVector);
const pxsSpotRay = pxsSpotVector.map(value => value / pxsSpotLength);
const pxsSpotReferenceEfficiency = detectorEfficiency(pxsSpotRay[2]);
const quadrature = [-Math.sqrt(3 / 5) / 2, 0, Math.sqrt(3 / 5) / 2];
const quadratureWeights = [5 / 18, 4 / 9, 5 / 18];

// Group-balanced medians of off-beam tile rates at 86 mm. The first
// sample is at radius 150 px, followed by 75 px steps out to 1050 px.
const relativeBackground = [
  3.317, 1.973, 1.764, 1.377, 1.194, 0.772, 0.584,
  0.417, 0.328, 0.248, 0.203, 0.164, 0.141,
];
const firstRadius = 150;
const radialStep = 75;
const lastRadius = firstRadius + radialStep * (relativeBackground.length - 1);
const backgroundUnitRate = 2.967e-6;

function backgroundWeight(radius) {
  const index = Math.max(0, (Math.min(radius, lastRadius) - firstRadius) / radialStep);
  const lower = Math.min(Math.floor(index), relativeBackground.length - 2);
  const value = relativeBackground[lower] + (index - lower) *
    (relativeBackground[lower + 1] - relativeBackground[lower]);
  // Beyond the measured radius continue with a smooth decline per solid angle.
  return radius <= lastRadius ? value : value * ((lastRadius + referencePixels) / (radius + referencePixels)) ** 2;
}

export function addTubeBackground(geometry, mask, frame, incidentPhotons, scale) {
  const totals = {recorded: 0, maskLoss: 0, peak: 0};
  if (incidentPhotons <= 0 || scale <= 0 || geometry.planeDistance <= 0) return totals;
  const distance = TUBE_REFERENCE_POSE.distance;
  const normalization = backgroundUnitRate * scale * (incidentPhotons / SOURCES.tube.photonsPerMs) *
    geometry.planeDistance * distance ** 2;
  const [rightX, rightY, rightZ] = geometry.right.map(component => component * pitch);
  const [upX, upY, upZ] = geometry.up.map(component => component * pitch);
  for (let row = 0; row < height; row++) {
    const vertical = geometry.centerY - row;
    const rowX = geometry.center[0] + vertical * upX - geometry.centerX * rightX;
    const rowY = geometry.center[1] + vertical * upY - geometry.centerX * rightY;
    const rowZ = geometry.center[2] + vertical * upZ - geometry.centerX * rightZ;
    for (let col = 0; col < width; col++) {
      const z = rowZ + col * rightZ;
      if (z <= 0) continue;
      const x = rowX + col * rightX;
      const y = rowY + col * rightY;
      const transverse = x * x + y * y;
      const radius = referencePixels * Math.sqrt(transverse) / z;
      const pathSquared = transverse + z * z;
      const referencePathSquared = 1 + (Math.min(radius, lastRadius) / referencePixels) ** 2;
      const solidAngleRatio = referencePathSquared / pathSquared;
      const value = normalization * solidAngleRatio * Math.sqrt(solidAngleRatio) * backgroundWeight(radius);
      const pixel = row * width + col;
      if (mask[pixel]) {
        totals.maskLoss += value;
      } else {
        frame[pixel] += value;
        totals.recorded += value;
        totals.peak = Math.max(totals.peak, value);
      }
    }
  }
  return totals;
}

function tileAxis(pixels, tiles) {
  return Array.from({length: pixels}, (_, pixel) => {
    const index = Math.max(0, Math.min(tiles - 1, (pixel + 0.5) * tiles / pixels - 0.5));
    const lower = Math.min(Math.floor(index), tiles - 2);
    return [lower, index - lower];
  });
}

const pxsRows = tileAxis(height, PXS_BACKGROUND_TILES.length);
const pxsCols = tileAxis(width, PXS_BACKGROUND_TILES[0].length);

export function addPxsBackground(mask, frame, incidentPhotons, scale) {
  const totals = {recorded: 0, maskLoss: 0, peak: 0};
  if (incidentPhotons <= 0 || scale <= 0) return totals;
  const normalization = PXS_BACKGROUND_PER_CYCLE * scale * (incidentPhotons / SOURCES.pxs.photonsPerMs) /
    (1000 * PXS_BACKGROUND_ACTIVE_PIXELS);
  const columnRates = new Float64Array(PXS_BACKGROUND_TILES[0].length);
  for (let row = 0; row < height; row++) {
    const [tileRow, vertical] = pxsRows[row];
    const lower = PXS_BACKGROUND_TILES[tileRow];
    const upper = PXS_BACKGROUND_TILES[tileRow + 1];
    for (let col = 0; col < columnRates.length; col++) {
      columnRates[col] = normalization * (lower[col] + vertical * (upper[col] - lower[col]));
    }
    const offset = row * width;
    for (let col = 0; col < width; col++) {
      const [tileCol, horizontal] = pxsCols[col];
      const value = columnRates[tileCol] + horizontal * (columnRates[tileCol + 1] - columnRates[tileCol]);
      const pixel = offset + col;
      if (mask[pixel]) {
        totals.maskLoss += value;
      } else {
        frame[pixel] += value;
        totals.recorded += value;
        totals.peak = Math.max(totals.peak, value);
      }
    }
  }
  return totals;
}

function projectedSpotCovariance(geometry, point, ray, profile) {
  const distanceRatio = point.path * ray[2] / profile.distance;
  const [sigmaX, sigmaY] = profile.fwhm.map(width => width * FWHM_TO_SIGMA);
  const correlation = profile.correlation ?? 0;
  const [normalX, normalY] = geometry.normal;
  const [rightX, rightY] = geometry.right;
  const [upX, upY] = geometry.up;
  const rightAlongRay = dot(geometry.right, ray);
  const upAlongRay = dot(geometry.up, ray);
  const xSlope = normalX / point.incidence;
  const ySlope = normalY / point.incidence;
  const u = (rightX - rightAlongRay * xSlope) * distanceRatio * sigmaX;
  const v = -(rightY - rightAlongRay * ySlope) * distanceRatio * sigmaY;
  const s = -(upX - upAlongRay * xSlope) * distanceRatio * sigmaX;
  const t = (upY - upAlongRay * ySlope) * distanceRatio * sigmaY;
  return {
    xx: u * u + v * v + 2 * correlation * u * v,
    yy: s * s + t * t + 2 * correlation * s * t,
    xy: u * s + v * t + correlation * (u * t + v * s),
    determinant: (u * t - v * s) ** 2 * (1 - correlation ** 2),
  };
}

function addGaussianSpot({col, row}, {xx, yy, xy, determinant}, mask, frame, detectedPhotons) {
  const totals = {recorded: 0, maskLoss: 0, peak: 0};
  if (detectedPhotons <= 0 || determinant <= 0) return totals;

  const cutoffX = 5 * Math.sqrt(xx) + 0.5;
  const cutoffY = 5 * Math.sqrt(yy) + 0.5;
  const xmin = Math.max(0, Math.ceil(col - cutoffX));
  const xmax = Math.min(width - 1, Math.floor(col + cutoffX));
  const ymin = Math.max(0, Math.ceil(row - cutoffY));
  const ymax = Math.min(height - 1, Math.floor(row + cutoffY));
  const normalization = detectedPhotons / (2 * Math.PI * Math.sqrt(determinant));
  const invXX = yy / determinant;
  const invYY = xx / determinant;
  const invXY = -xy / determinant;
  for (let y = ymin; y <= ymax; y++) {
    for (let x = xmin; x <= xmax; x++) {
      let weight = 0;
      // Integrate over the pixel, including at distances where the core is less than a pixel wide.
      for (let i = 0; i < quadrature.length; i++) {
        const dy = y - row + quadrature[i];
        const constant = invYY * dy * dy;
        for (let j = 0; j < quadrature.length; j++) {
          const dx = x - col + quadrature[j];
          const squared = (invXX * dx + 2 * invXY * dy) * dx + constant;
          weight += quadratureWeights[i] * quadratureWeights[j] * Math.exp(-0.5 * squared);
        }
      }
      const value = normalization * weight;
      const pixel = y * width + x;
      if (mask[pixel]) {
        totals.maskLoss += value;
      } else {
        frame[pixel] += value;
        totals.recorded += value;
        totals.peak = Math.max(totals.peak, value);
      }
    }
  }
  return totals;
}

export function addDirectBeam(geometry, point, mask, frame, incomingPhotons, sourceId = 'tube') {
  if (!point) return {recorded: 0, maskLoss: 0, peak: 0, width: null};
  const covariance = projectedSpotCovariance(geometry, point, beamDirection, beamProfiles[sourceId]);
  const photons = incomingPhotons * detectorEfficiency(point.incidence, geometry.siliconMu) * gasTransmission(geometry, point.path);
  return {
    ...addGaussianSpot(point, covariance, mask, frame, photons),
    width: [Math.sqrt(covariance.xx) / FWHM_TO_SIGMA, Math.sqrt(covariance.yy) / FWHM_TO_SIGMA],
  };
}

export function addPxsSpuriousSpot(geometry, mask, frame, incidentPhotons, scale) {
  const point = projectRay(geometry, pxsSpotRay);
  if (!point) return {recorded: 0, maskLoss: 0, peak: 0, point: null};
  const covariance = projectedSpotCovariance(geometry, point, pxsSpotRay, PXS_SPURIOUS_SPOT);
  const photons = PXS_SPURIOUS_SPOT.countsPerCycle * scale * (incidentPhotons / SOURCES.pxs.photonsPerMs) *
    detectorEfficiency(point.incidence) / pxsSpotReferenceEfficiency;
  return {...addGaussianSpot(point, covariance, mask, frame, photons), point};
}
