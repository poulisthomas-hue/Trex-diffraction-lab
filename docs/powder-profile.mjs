import {DETECTOR, DEG, RAD, clamp, detectorEfficiency, dot} from './geometry.mjs';
import {FWHM_TO_SIGMA, radialBaseline, sampleWidths} from './line-width.mjs';
import {braggExitLength, slabInteraction} from './sample-attenuation.mjs';
import {exitTransmission} from './slab-stack.mjs';
import {gasTransmission} from './photon-path.mjs';
import {surfaceCosine} from './sample-surface.mjs';

const TAU = 2 * Math.PI;
const POLE_STEPS = 24;
const CRYSTAL_STEPS = 128;
const AZIMUTH_COUNT = 64;
const azimuths = Float64Array.from({length: AZIMUTH_COUNT}, (_, i) => TAU * (i + 0.5) / AZIMUTH_COUNT);
const FULL_TURNS = azimuths.map(angle => Math.cos(angle));

export function makeTexture(settings, preferredNormal) {
  const ratio = settings.textureRatio;
  const length = Math.hypot(...preferredNormal);
  if (!length) throw Error('Enter a nonzero preferred plane (h k l).');
  const sinTilt = Math.sin(settings.textureTilt * RAD);
  const axis = [sinTilt * Math.cos(settings.textureAzimuth * RAD),
    sinTilt * Math.sin(settings.textureAzimuth * RAD), Math.cos(settings.textureTilt * RAD)];
  const normal = preferredNormal.map(value => value / length);
  const columns = POLE_STEPS + 1;
  const rowValues = new Float64Array((CRYSTAL_STEPS + 1) * columns);
  const equator = 1 / ratio;
  const contrast = ratio * ratio - equator;
  // Average over rotations of the crystal around the scattering vector.
  for (let c = 0; c <= CRYSTAL_STEPS; c++) {
    const a = c / CRYSTAL_STEPS;
    for (let l = 0; l <= POLE_STEPS; l++) {
      const b = l / POLE_STEPS;
      const parallel = a * b;
      const transverse = Math.sqrt((1 - a * a) * (1 - b * b));
      let sum = 0;
      for (const cosine of FULL_TURNS) {
        const projection = parallel + transverse * cosine;
        const dr = equator + contrast * projection * projection;
        sum += 1 / (dr * Math.sqrt(dr));
      }
      rowValues[c * columns + l] = sum / FULL_TURNS.length;
    }
  }
  return {axis, normal, columns, rowValues};
}

export function addTextureWeights(weights, texture, reflection, g, intensity) {
  const coordinate = clamp(Math.abs(dot(reflection, texture.normal)) / g, 0, 1) * CRYSTAL_STEPS;
  const bin = Math.min(Math.floor(coordinate), CRYSTAL_STEPS - 1);
  const mix = coordinate - bin;
  let left = bin * texture.columns;
  for (let i = 0; i < texture.columns; i++, left++) {
    weights[i] += intensity * (texture.rowValues[left] * (1 - mix) + texture.rowValues[left + texture.columns] * mix);
  }
}

function angularBins(sigma) {
  // The coarser grids keep the cost per peak bounded even for very broad rings.
  return 2 ** Math.max(5, Math.ceil(Math.log2(6 * Math.PI / sigma)));
}

function envelope(ring, grid, write) {
  const cutoff = 5 * ring.sigma;
  const begin = Math.max(0, Math.ceil((ring.angle - cutoff) * grid.toBin));
  const end = Math.min(grid.bins, Math.floor((ring.angle + cutoff) * grid.toBin));
  for (let i = begin; i <= end; i++) {
    const delta = (i * grid.step - ring.angle) / ring.sigma;
    write(i, Math.exp(-0.5 * delta * delta));
  }
}

function addRingProfile(ring, grid) {
  envelope(ring, grid, (i, value) => {
    const start = i * grid.columns;
    for (let c = 0; c < grid.columns; c++) grid.profile[start + c] += value * ring.amplitude[c];
  });
}

function densityAtPole(profile, start, cosine) {
  const coordinate = Math.min(1, Math.abs(cosine)) * POLE_STEPS;
  const base = Math.min(POLE_STEPS - 1, Math.floor(coordinate));
  const fraction = coordinate - base;
  return profile[start + base] * (1 - fraction) + profile[start + base + 1] * fraction;
}

function integrateProfile(grid, texture) {
  let total = 0;
  const {bins, columns, profile, step} = grid;
  const shells = new Float64Array(bins);
  const transverse = texture && Math.hypot(texture.axis[0], texture.axis[1]);
  for (let i = 1; i < bins; i++) {
    const angle = i * step;
    const start = i * columns;
    let average = profile[start];
    if (texture) {
      const parallel = -Math.sin(angle / 2) * texture.axis[2];
      const amplitude = Math.cos(angle / 2) * transverse;
      average = 0;
      for (const azimuthCosine of FULL_TURNS) {
        average += densityAtPole(profile, start, parallel + amplitude * azimuthCosine);
      }
      average /= FULL_TURNS.length;
    }
    shells[i] = average * Math.sin(angle) * step * TAU;
    total += shells[i];
  }
  grid.shells = shells;
  return total;
}

function buildProfiles(rings, settings, texture) {
  const grids = new Map();
  const baseline = radialBaseline(settings);
  const columns = texture?.columns ?? 1;
  for (const ring of rings) {
    const {radialSize, radialStrain} = sampleWidths(settings, ring.angle);
    ring.sigma = Math.hypot(baseline, radialSize, radialStrain) * FWHM_TO_SIGMA;
    ring.fwhm = ring.sigma * DEG / FWHM_TO_SIGMA;
    const bins = angularBins(ring.sigma);
    if (!grids.has(bins)) {
      grids.set(bins, {bins, columns, step: Math.PI / bins, toBin: bins / Math.PI,
        profile: new Float64Array((bins + 1) * columns), coverage: new Float64Array((bins + 1) * columns)});
    }
    const grid = grids.get(bins);
    ring.grid = grid;
    let normalization = 0;
    envelope(ring, grid, (i, value) => { normalization += value * Math.sin(i * grid.step); });
    if (normalization < 1e-20) continue;
    const scale = ring.weight / (normalization * grid.step * TAU);
    ring.amplitude = texture ? ring.textureWeights.map(weight => scale * weight / ring.structure) : [scale];
    addRingProfile(ring, grid);
  }
  return [...grids.values()];
}

function inspectIntensity(grids, angle, pole, steps, lookups) {
  let density = 0;
  for (let layer = 0; layer < grids.length; layer++) {
    const {columns, profile, bins, toBin} = grids[layer];
    const position = angle * toBin;
    const bin = Math.min(bins - 1, Math.floor(position));
    const radialMix = position - bin;
    const radialOffset = bin * columns + pole;
    let lower = profile[radialOffset];
    let upper = profile[radialOffset + columns];
    if (columns > 1) {
      lower += (profile[radialOffset + 1] - lower) * steps;
      upper += (profile[radialOffset + columns + 1] - upper) * steps;
    }
    const signal = lower + (upper - lower) * radialMix;
    const j = layer * 3;
    lookups[j] = radialOffset;
    lookups[j + 1] = radialMix;
    lookups[j + 2] = signal;
    density += signal;
  }
  return density;
}

function recordCoverage(grids, lookups, steps, value) {
  for (let layer = 0; layer < grids.length; layer++) {
    const j = layer * 3;
    if (lookups[j + 2] === 0) continue;
    const {columns, coverage} = grids[layer];
    const offset = lookups[j];
    const radialMix = lookups[j + 1];
    const lower = value * (1 - radialMix);
    const upper = value * radialMix;
    coverage[offset] += lower * (1 - steps);
    coverage[offset + columns] += upper * (1 - steps);
    if (columns > 1) {
      coverage[offset + 1] += lower * steps;
      coverage[offset + columns + 1] += upper * steps;
    }
  }
}

export function preparePowder(rings, settings, texture, sample, scatteringScale, surface) {
  const grids = sample.thicknessMm && scatteringScale ? buildProfiles(rings, settings, texture) : [];
  const integral = grids.reduce((total, grid) => total + integrateProfile(grid, texture), 0);
  const slab = slabInteraction(sample, integral * scatteringScale, surface.incidence);
  return {slab, rings, grids, texture, scatteringScale};
}

export function forEachPowderExit({grids, slab, scatteringScale, texture}, surface, visit) {
  if (surface.grazing) {
    // At grazing incidence the exit angle changes around each cone. Rotate the
    // quadrature relative to the texture axis as in the total-yield integral.
    const textureAzimuth = texture ? Math.atan2(texture.axis[1], texture.axis[0]) : 0;
    const transverse = texture && Math.hypot(texture.axis[0], texture.axis[1]);
    const rayYs = azimuths.map(angle => Math.sin(angle + textureAzimuth));
    for (const {step, shells, profile, columns} of grids) {
      for (let i = 1; i < shells.length; i++) {
        if (!shells[i]) continue;
        const angle = i * step;
        const sin = Math.sin(angle);
        const cos = Math.cos(angle);
        const parallel = texture && -Math.sin(angle / 2) * texture.axis[2];
        const amplitude = texture && Math.cos(angle / 2) * transverse;
        const scale = scatteringScale * sin * step * TAU / AZIMUTH_COUNT;
        for (let j = 0; j < AZIMUTH_COUNT; j++) {
          const density = texture ? densityAtPole(profile, i * columns, parallel + amplitude * FULL_TURNS[j]) : profile[i];
          const cosine = surfaceCosine(surface, sin * rayYs[j], cos);
          visit(cosine, density * scale * braggExitLength(slab, cosine));
        }
      }
    }
    return;
  }
  for (const {step, shells} of grids) {
    for (let i = 1; i < shells.length; i++) {
      if (!shells[i]) continue;
      const cosine = Math.cos(i * step);
      visit(cosine, shells[i] * scatteringScale * braggExitLength(slab, cosine));
    }
  }
}

export function renderPowder(powder, geometry, depth, mask, frame, incident, escaping, [minAngle, maxAngle] = [0, Math.PI]) {
  const {rings, grids, slab, texture, scatteringScale} = powder;
  if (!incident || !escaping || geometry.planeDistance <= 0) {
    return {reflections: [], visibleCount: 0, recorded: 0, maskLoss: 0};
  }
  for (const grid of grids) grid.coverage.fill(0);
  const scale = incident * scatteringScale;
  const {surface} = geometry;
  const {width, height, pitch} = DETECTOR;
  const [upX, upY, upZ] = geometry.up;
  const colX = new Float64Array(width);
  const colY = new Float64Array(width);
  const colZ = new Float64Array(width);
  for (let col = 0; col < width; col++) {
    const u = (col - geometry.centerX) * pitch;
    colX[col] = geometry.center[0] + u * geometry.right[0];
    colY[col] = geometry.center[1] + u * geometry.right[1];
    colZ[col] = geometry.center[2] + u * geometry.right[2];
  }
  const lookups = new Float64Array(3 * grids.length);
  let recorded = 0;
  let maskLoss = 0;
  for (let row = 0; row < height; row++) {
    const v = (geometry.centerY - row) * pitch;
    const [vx, vy, vz] = [v * upX, v * upY, v * upZ];
    for (let col = 0; col < width; col++) {
      const x = colX[col] + vx;
      const y = colY[col] + vy;
      const z = colZ[col] + vz;
      const projection = surfaceCosine(surface, y, z);
      if (surface?.grazing && projection + geometry.frontDepth >= 0) continue;
      const transverseSquared = x * x + y * y;
      const angle = Math.atan2(Math.sqrt(transverseSquared), z);
      if (angle < minAngle || angle > maxAngle) continue;
      const rangeSquared = transverseSquared + z * z;
      const distance = Math.sqrt(rangeSquared);
      let pole = 0;
      let steps = 0;
      if (texture) {
        const qz = z - distance;
        const qLength = Math.sqrt(transverseSquared + qz * qz);
        const betaCos = qLength > 0 ? Math.abs(x * texture.axis[0] + y * texture.axis[1] + qz * texture.axis[2]) / qLength : 0;
        const position = clamp(betaCos, 0, 1) * POLE_STEPS;
        pole = Math.min(POLE_STEPS - 1, Math.floor(position));
        steps = position - pole;
      }
      const density = inspectIntensity(grids, angle, pole, steps, lookups) * scale;
      if (density <= 0) continue;
      const incidence = geometry.planeDistance / distance;
      const cosine = projection / distance;
      const response = pitch * pitch * incidence / rangeSquared * detectorEfficiency(incidence, geometry.siliconMu) *
        gasTransmission(geometry, distance, cosine);
      const path = braggExitLength(slab, cosine) * exitTransmission(depth, cosine);
      const value = density * response * path;
      const index = row * width + col;
      if (mask[index]) {
        maskLoss += value;
      } else {
        frame[index] += value;
        recorded += value;
        recordCoverage(grids, lookups, steps, response * path * scale);
      }
    }
  }
  const reflections = [];
  for (const ring of rings) {
    if (!ring.amplitude) continue;
    const {grid, amplitude, hkl, angle, d, multiplicity, fwhm} = ring;
    let photons = 0;
    envelope(ring, grid, (i, value) => {
      let row = 0;
      for (let c = 0; c < grid.columns; c++) row += amplitude[c] * grid.coverage[i * grid.columns + c];
      photons += value * row;
    });
    if (photons > 1e-9 * incident * escaping) reflections.push({hkl, angle, d, recorded: photons, multiplicity, fwhm});
  }
  return {reflections, visibleCount: reflections.length, recorded, maskLoss};
}

export function renderPowderAperture(powder, angle, geometry, depth, mask, frame, incident, apertureSigma) {
  const ring = powder.rings.find(ring => ring.angle === angle && ring.amplitude);
  if (!ring) return;
  const grid = {...ring.grid, profile: new Float64Array(ring.grid.profile.length),
    coverage: new Float64Array(ring.grid.coverage.length)};
  addRingProfile(ring, grid);
  const aperture = {...powder, grids: [grid], rings: []};
  const halfWidth = apertureSigma * ring.sigma;
  renderPowder(aperture, geometry, depth, mask, frame, incident, 1, [angle - halfWidth, angle + halfWidth]);
}
