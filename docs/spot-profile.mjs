import {DETECTOR, DEG, RAD, clamp, detectorEfficiency, dot, pixelIndex, projectRay} from './geometry.mjs';
import {FWHM_TO_SIGMA, sampleWidths} from './line-width.mjs';
import {gasTransmission} from './photon-path.mjs';
import {surfaceCosine} from './sample-surface.mjs';

const TAU = 2 * Math.PI;

export function spotWidths(settings, angle) {
  const {size, radialSize, radialStrain, divergence} = sampleWidths(settings, angle);
  const mosaic = settings.mosaic * RAD;
  return {
    rocking: Math.hypot(mosaic, divergence, radialSize / 2, radialStrain / 2) * FWHM_TO_SIGMA,
    radial: Math.hypot(divergence, radialSize, radialStrain) * FWHM_TO_SIGMA,
    tangent: Math.hypot(divergence, 2 * Math.sin(angle / 2) * mosaic, size) * FWHM_TO_SIGMA,
    blur: settings.spotWidth * FWHM_TO_SIGMA,
    footprint: (settings.footprint ?? 0) / 1000 * FWHM_TO_SIGMA,
  };
}

function spotEllipse(geometry, ray, point, angle, cosine, sine, widths) {
  let xx = widths.blur ** 2;
  let yy = xx;
  let xy = 0;
  // The first-order Jacobian of ray/plane intersection in detector pixels.
  const addVariance = (direction, scale) => {
    const projection = dot(geometry.normal, direction) / point.incidence;
    const displacement = direction.map((component, i) => component - projection * ray[i]);
    const x = dot(geometry.right, displacement) * scale / DETECTOR.pitch;
    const y = -dot(geometry.up, displacement) * scale / DETECTOR.pitch;
    xx += x * x;
    yy += y * y;
    xy += x * y;
  };
  const co = Math.cos(angle);
  addVariance([co * cosine, co * sine, -Math.sin(angle)], widths.radial * point.path);
  addVariance([-sine, cosine, 0], widths.tangent * point.path);
  if (widths.footprint > 0) {
    addVariance([1, 0, 0], widths.footprint);
    addVariance([0, 1, 0], widths.footprint);
  }
  return {xx, yy, xy};
}

export function braggRay(angle, vector) {
  const azimuth = Math.atan2(vector[1], vector[0]);
  const sinAngle = Math.sin(angle);
  return [sinAngle * Math.cos(azimuth), sinAngle * Math.sin(azimuth), Math.cos(angle)];
}

export function projectSpot(candidate, vector, geometry, mask, frame, photons, apertureSigma = 5) {
  const {angle, hkl, d, widths} = candidate;
  const azimuth = Math.atan2(vector[1], vector[0]);
  const cosine = Math.cos(azimuth);
  const sine = Math.sin(azimuth);
  const sinAngle = Math.sin(angle);
  const ray = [sinAngle * cosine, sinAngle * sine, Math.cos(angle)];
  const point = projectRay(geometry, ray);
  if (!point) return null;
  const {surface, center, right, up} = geometry;
  const exitCosine = surfaceCosine(surface, ray[1], ray[2]);
  const grazing = surface?.grazing;
  if (grazing && exitCosine * point.path + geometry.frontDepth >= 0) return null;
  const {col, row, incidence} = point;
  const index = pixelIndex(col, row);
  if (index < 0) return null;
  const inGap = Boolean(mask[index]);
  const {xx, yy, xy} = spotEllipse(geometry, ray, point, angle, cosine, sine, widths);
  const det = xx * yy - xy * xy;
  const response = detectorEfficiency(incidence, geometry.siliconMu) * gasTransmission(geometry, point.path, exitCosine);
  const scale = photons * response / (TAU * Math.sqrt(det));
  const majorVariance = (xx + yy + Math.hypot(xx - yy, 2 * xy)) / 2;
  const major = Math.sqrt(majorVariance) / FWHM_TO_SIGMA;
  const minor = Math.sqrt(det / majorVariance) / FWHM_TO_SIGMA;
  const majorAngle = Math.atan2(2 * xy, xx - yy) * DEG / 2;
  const cutoffX = apertureSigma * Math.sqrt(xx);
  const cutoffY = apertureSigma * Math.sqrt(yy);
  const cutoffSquared = apertureSigma ** 2;
  const xmin = Math.max(0, Math.ceil(col - cutoffX));
  const xmax = Math.min(DETECTOR.width - 1, Math.floor(col + cutoffX));
  const ymin = Math.max(0, Math.ceil(row - cutoffY));
  const ymax = Math.min(DETECTOR.height - 1, Math.floor(row + cutoffY));
  const invXX = yy / det;
  const invYY = xx / det;
  const invXY = -xy / det;
  const surfaceDepth = grazing ? geometry.frontDepth + surfaceCosine(surface, center[1], center[2]) : 0;
  const columnSlope = grazing ? DETECTOR.pitch * surfaceCosine(surface, right[1], right[2]) : 0;
  const rowSlope = grazing ? DETECTOR.pitch * surfaceCosine(surface, up[1], up[2]) : 0;
  let recorded = 0;
  let maskLoss = 0;
  let peak = 0;
  for (let iy = ymin; iy <= ymax; iy++) {
    const dy = iy - row;
    const rowDepth = surfaceDepth + (geometry.centerY - iy) * rowSlope;
    const crossTerm = 2 * invXY * dy;
    const constant = invYY * dy * dy;
    for (let ix = xmin; ix <= xmax; ix++) {
      const dx = ix - col;
      const rSquared = (invXX * dx + crossTerm) * dx + constant;
      if (rSquared > cutoffSquared) continue;
      if (grazing && rowDepth + (ix - geometry.centerX) * columnSlope >= 0) continue;
      const value = scale * Math.exp(-0.5 * rSquared);
      const pixel = iy * DETECTOR.width + ix;
      if (inGap || mask[pixel]) {
        maskLoss += value;
      } else {
        if (frame) frame[pixel] += value;
        recorded += value;
        peak = Math.max(value, peak);
      }
    }
  }
  const incidenceAngle = Math.asin(clamp(-vector[2], -1, 1));
  const radialFwhm = widths.radial * DEG / FWHM_TO_SIGMA;
  return {hkl, angle, d, col, row, inGap, recorded, maskLoss, major, minor, majorAngle, peak, incidenceAngle, radialFwhm};
}
