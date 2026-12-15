import {trexMask} from './trex-mask.mjs';
import {prepareStructureFactor, spaceGroup, validateCell} from './crystal-structure.mjs';
import {MATERIALS, selectedStructure} from './materials.mjs';
import {beamStrips, illuminate, surviving} from './finite-beam.mjs';
import {braggExitLength, sampleAttenuation, slabInteraction} from './sample-attenuation.mjs';
import {SOURCES, reflectionKey, sourceSpectrum} from './xray-source.mjs';
import {gasTransmission, photonResponse} from './photon-path.mjs';
import {CENTER_X, CENTER_Y, DETECTOR, RAD, DEG, axisRotation, clamp, cross, detectorGeometry,
  dot, eulerRotation, pixelIndex, projectRay} from './geometry.mjs';
import {addTextureWeights, forEachPowderExit, makeTexture, preparePowder, renderPowder, renderPowderAperture} from './powder-profile.mjs';
import {braggRay, projectSpot, spotWidths} from './spot-profile.mjs';
import {sampleSurface, surfaceCosine} from './sample-surface.mjs';
import {cartesianAngles} from './orientation.mjs';
import {ABSORBING_SUBSTRATES, COMMON_CRYSTALLINE_SUBSTRATES, substrateAttenuation, substrateLabel} from './substrate-materials.mjs';
import {exitTransmission, layerGeometry, stackDepths, tallyExit} from './slab-stack.mjs';
import {addDirectBeam, addPxsBackground, addPxsSpuriousSpot, addTubeBackground, TUBE_REFERENCE_POSE} from './detector-signal.mjs';
import {MAX_EXPOSURE_FRAMES} from './exposure.mjs';
import {APERTURE_SIGMA, measureAperture, measureVisibility} from './experiment-planning.mjs';
import {BIN_SIZES, DEFAULT_BIN_SIZE, binDetectorFrame} from './detector-binning.mjs';

export {DETECTOR, DEG, RAD, angleAt, detectorGeometry, pixelIndex, projectRay} from './geometry.mjs';

const ELECTRON_RADIUS_ANGSTROM = 2.8179403205e-5;
const ANGSTROM_PER_MM = 1e7;
const NORMAL_DENSITY = 1 / Math.sqrt(2 * Math.PI);

export const DEFAULTS = Object.freeze({
  mode: 'powder', material: 'lab6',
  ...MATERIALS.lab6.cell,
  ...TUBE_REFERENCE_POSE, detPitch: 0, detYaw: 0, detRoll: 0,
  powderWidth: 0.16, textureRatio: 1, textureH: 0, textureK: 0, textureL: 1, textureTilt: 45, textureAzimuth: 0,
  rx: 12.29, ry: -29.03, rz: 25.14, mosaic: 0.45, spotWidth: 6, footprint: 0,
  divergence: 0, domainSize: 0, microstrain: 0,
  source: 'tube', flux: null, frames: 1, backgroundScale: 1,
  alphaSpectrum: 'effective', includeBeta: false, betaRatio: 15, gas: 'air',
  geometryMode: 'transmission', grazingAngle: 1, filmLength: 10, filmWidth: 10, beamHeight: 100, beamWidth: 100, beamOffset: 0,
  attenuationMode: 'auto', attenuationKind: 'photoelectric', thickness: 10, packing: 100, manualMu: 0,
});

export function activeMask(extraMask) {
  const mask = trexMask(DETECTOR.width, DETECTOR.height);
  if (extraMask) {
    if (extraMask.length !== mask.length) throw Error('The mask needs 1,614 rows and 1,030 columns.');
    for (let index = 0; index < mask.length; index++) mask[index] |= extraMask[index] ? 1 : 0;
  }
  return mask;
}

function reciprocalCell(settings) {
  const [cosA, cosB, cosG] = ['alpha', 'beta', 'gamma'].map(angle => Math.cos(settings[angle] * RAD));
  const sinG = Math.sin(settings.gamma * RAD);
  const cy = (cosA - cosB * cosG) / sinG;
  const czSquared = 1 - cosB * cosB - cy * cy;
  if (czSquared <= 1e-8) throw Error('These cell angles do not define a valid three-dimensional unit cell.');
  const a = [settings.a, 0, 0];
  const b = [settings.b * cosG, settings.b * sinG, 0];
  const c = [settings.c * cosB, settings.c * cy, settings.c * Math.sqrt(czSquared)];
  const volume = dot(a, cross(b, c));
  return [cross(b, c), cross(c, a), cross(a, b)].map(vector => vector.map(value => value / volume));
}

function forEachReflection(settings, waveNumber, callback) {
  const structure = selectedStructure(settings);
  validateCell(settings, settings.material === 'custom' ? spaceGroup(structure.group) : null);
  const [a, b, c] = reciprocalCell(settings);
  const limit = 2 * waveNumber;
  const bounds = [settings.a, settings.b, settings.c].map(length => Math.floor(length * limit + 1e-9));
  const [hMax, kMax, lMax] = bounds;
  const intensityAt = prepareStructureFactor(structure, bounds);
  for (let h = -hMax; h <= hMax; h++) {
    for (let k = -kMax; k <= kMax; k++) {
      const x = h * a[0] + k * b[0];
      const y = h * a[1] + k * b[1];
      const z = h * a[2] + k * b[2];
      for (let l = -lMax; l <= lMax; l++) {
        if (h === 0 && k === 0 && l === 0) continue;
        const gz = z + l * c[2];
        const gSquared = x * x + y * y + gz * gz;
        if (gSquared > limit * limit * (1 + 1e-12)) continue;
        const intensity = intensityAt(h, k, l, gSquared);
        if (intensity < 1e-9) continue;
        callback(h, k, l, x, y, gz, gSquared, intensity);
      }
    }
  }
}

function betterPowderLabel(candidate, current) {
  const negatives = hkl => hkl.filter(value => value < 0).length;
  const diff = negatives(candidate) - negatives(current);
  if (diff !== 0) return diff < 0;
  for (let i = 0; i < 3; i++) {
    if (candidate[i] !== current[i]) return candidate[i] > current[i];
  }
  return false;
}

function polarization(angle) {
  return (1 + Math.cos(angle) ** 2) / 2;
}

function textureFor(settings) {
  if ((settings.textureRatio ?? 1) === 1) return null;
  const reciprocal = reciprocalCell(settings);
  const hkl = [settings.textureH, settings.textureK, settings.textureL];
  const preferred = reciprocal[0].map((_, axis) => hkl.reduce((sum, index, i) => sum + index * reciprocal[i][axis], 0));
  return makeTexture(settings, preferred);
}

export function powderReflections(settings, texture = textureFor(settings)) {
  const groups = new Map();
  const waveNumber = 1 / (settings.wavelength ?? sourceSpectrum(settings)[0].wavelength);
  forEachReflection(settings, waveNumber, (h, k, l, x, y, z, gSquared, structure) => {
    const key = Math.round(gSquared * 1e8);
    const hkl = [h, k, l];
    const g = Math.sqrt(gSquared);
    let group = groups.get(key);
    if (group) {
      group.multiplicity++;
      group.structure += structure;
      if (betterPowderLabel(hkl, group.hkl)) group.hkl = hkl;
    } else {
      const angle = 2 * Math.asin(Math.min(1, g / (2 * waveNumber)));
      group = {hkl, multiplicity: 1, structure, angle, d: 1 / g,
        textureWeights: texture && new Float64Array(texture.columns)};
      groups.set(key, group);
    }
    if (texture) addTextureWeights(group.textureWeights, texture, [x, y, z], g, structure);
  });
  const rings = [...groups.values()].sort((first, second) => first.angle - second.angle);
  for (const ring of rings) ring.weight = ring.structure * ring.d * polarization(ring.angle);
  return rings;
}

function prepareSingle(settings, span = 0) {
  const orient = settings.orientation ?? eulerRotation(settings.rx, settings.ry, settings.rz);
  const waveNumber = 1 / (settings.wavelength ?? sourceSpectrum(settings)[0].wavelength);
  const candidates = [];
  let nearestPlane = null;
  let smallestMismatch = Infinity;
  forEachReflection(settings, waveNumber, (h, k, l, x, y, z, gSquared, structure) => {
    const g = Math.sqrt(gSquared);
    const angle = 2 * Math.asin(Math.min(1, g / (2 * waveNumber)));
    const weight = structure * polarization(angle);
    const widths = spotWidths(settings, angle);
    const gLab = [x, y, z];
    const incidenceAngle = Math.asin(clamp(-dot(orient[2], gLab) / g, -1, 1));
    const mismatch = incidenceAngle - angle / 2;
    if (Math.abs(mismatch) < smallestMismatch) {
      smallestMismatch = Math.abs(mismatch);
      nearestPlane = {hkl: [h, k, l], angle, incidenceAngle};
    }
    if (Math.abs(mismatch) > span * RAD + 5 * widths.rocking) return;
    const vector = orient.map(row => dot(row, gLab) / g);
    // Divide by the random density in the Bragg angle to convert powder
    // reflectivity to the fixed-orientation rocking profile.
    const cosine = Math.max(Math.cos(angle / 2), widths.rocking);
    const reflectivity = 2 * weight * NORMAL_DENSITY / (g * cosine * widths.rocking);
    candidates.push({hkl: [h, k, l], angle, d: 1 / g, vector, weight, reflectivity, widths, mismatch});
  });
  return {candidates, nearestPlane};
}

export function singleReflections(settings) {
  return prepareSingle(settings).candidates.map(({hkl, angle, d, vector, weight, widths, mismatch}) => {
    const ray = braggRay(angle, vector);
    return {hkl, angle, d, mismatch, weight: weight * Math.exp(-0.5 * (mismatch / widths.rocking) ** 2), ray};
  });
}

function crystalInteraction(layer, candidates, scan, selected) {
  const {surface} = layer.geometry;
  const incoming = scan && axisRotation(scan.direction, -scan.offset)([0, 0, 1]);
  const rotate = scan && axisRotation(scan.direction, scan.offset);
  const excited = [];
  let braggRate = 0;
  for (const candidate of candidates) {
    const mismatch = incoming ?
      Math.asin(clamp(-dot(candidate.vector, incoming), -1, 1)) - candidate.angle / 2 : candidate.mismatch;
    const offset = mismatch / candidate.widths.rocking;
    if (Math.abs(offset) > 5) continue;
    const rate = layer.scatteringScale * candidate.reflectivity * Math.exp(-0.5 * offset ** 2);
    braggRate += rate;
    if (!selected || selected === candidate) {
      const vector = rotate ? rotate(candidate.vector) : candidate.vector;
      const [, y, z] = braggRay(candidate.angle, vector);
      excited.push({candidate, rate, vector, cosine: surfaceCosine(surface, y, z)});
    }
  }
  return {excited, slab: slabInteraction(layer.sample, braggRate, surface.incidence)};
}

function renderCrystal(layer, interaction, depth, mask, frame, incident, apertureSigma) {
  const {geometry} = layer;
  const {excited, slab} = interaction;
  const reflections = [];
  let recorded = 0;
  let visibleCount = 0;
  let maskLoss = 0;
  for (const {candidate, rate, vector, cosine} of excited) {
    if (geometry.surface.grazing && cosine >= 0) continue;
    const fraction = rate * braggExitLength(slab, cosine) * exitTransmission(depth, cosine);
    const spot = projectSpot(candidate, vector, geometry, mask, frame, incident * fraction, apertureSigma);
    if (!spot) continue;
    reflections.push(spot);
    recorded += spot.recorded;
    maskLoss += spot.maskLoss;
    if (!spot.inGap) visibleCount++;
  }
  reflections.sort((a, b) => a.angle - b.angle);
  return {reflections, visibleCount, recorded, maskLoss, ewaldCount: excited.length};
}

function prepareLayer(settings, sample, geometry, span = 0) {
  // Per millimetre, multiplied by d |F|² P for each randomly oriented hkl.
  const scatteringScale = settings.mode === 'absorber' ? 0 :
    (ELECTRON_RADIUS_ANGSTROM * settings.wavelength / sample.volume) ** 2 * sample.packing * ANGSTROM_PER_MM / 2;
  const layer = {settings, sample, geometry, scatteringScale};
  if (settings.mode === 'powder') {
    const texture = textureFor(settings);
    layer.powder = preparePowder(powderReflections(settings, texture), settings, texture, sample, scatteringScale, geometry.surface);
  } else if (settings.mode === 'single') {
    layer.crystal = prepareSingle(settings, span);
  }
  return layer;
}

function substrateSettings(draft, divergence) {
  const {material} = draft;
  const absorber = ABSORBING_SUBSTRATES[material];
  const common = COMMON_CRYSTALLINE_SUBSTRATES[material];
  const crystal = material === 'custom' ? draft.structure : MATERIALS[material];
  if (!absorber && !crystal) throw Error('Choose a substrate material or set up a custom lattice.');
  return {
    ...DEFAULTS, ...crystal?.cell, rx: 0, ry: 0, rz: 0,
    thickness: absorber?.thickness ?? common?.thickness ?? 100,
    attenuationMode: material === 'customAbsorber' ? 'manual' : 'auto',
    ...draft, divergence, mode: absorber ? 'absorber' : draft.mode ?? common?.mode ?? 'powder',
  };
}

function prepareLine(settings, line, geometry, surface, incident, span) {
  const {wavelength, id, weight} = line;
  const beamSettings = {wavelength, line: id, attenuationKind: settings.attenuationKind};
  const sampleSettings = {...settings, ...beamSettings};
  const sample = sampleAttenuation(sampleSettings);
  const supports = (settings.substrates ?? []).map(draft => {
    const layer = {...substrateSettings(draft, settings.divergence), ...beamSettings};
    return {settings: layer, sample: substrateAttenuation(layer)};
  });
  // Transmission uses layer midpoints. Reflection geometry references the
  // beam at each layer entrance, where grazing illumination is strongest.
  const front = surface.grazing ? 0 : sample.thicknessMm / 2;
  const totalThickness = sample.thicknessMm + supports.reduce((sum, support) => sum + support.sample.thicknessMm, 0);
  const response = photonResponse(wavelength, settings.gas ?? DEFAULTS.gas);
  const sampleGeometry = {...geometry, ...response, surface, frontDepth: front, rearDepth: totalThickness - front};
  const layers = [prepareLayer(sampleSettings, sample, sampleGeometry, span)];
  let layerStart = sample.thicknessMm;
  for (const support of supports) {
    const depth = layerStart + (surface.grazing ? 0 : support.sample.thicknessMm / 2);
    const distanceAlongBeam = surface.grazing ? 0 : depth - front;
    const shifted = {...layerGeometry(sampleGeometry, distanceAlongBeam), frontDepth: depth, rearDepth: totalThickness - depth};
    layers.push(prepareLayer({...support.settings, distance: shifted.distance}, support.sample, shifted));
    layerStart += support.sample.thicknessMm;
  }
  return {settings, line, layers, depths: stackDepths(layers.map(layer => layer.sample)), incident: incident * weight, geometry: sampleGeometry};
}

function prepareSimulation(settings, span = 0) {
  const sourceId = settings.source ?? DEFAULTS.source;
  const source = SOURCES[sourceId];
  if (!source) throw Error('Choose an X-ray source.');
  const flux = settings.flux ?? source.photonsPerMs;
  if (!Number.isFinite(flux) || flux < 0) throw Error('Enter a valid incident photon rate.');
  const {frames} = settings;
  if (!Number.isInteger(frames) || frames < 1 || frames > MAX_EXPOSURE_FRAMES) {
    throw Error('Exposure must be between 1 and ' + MAX_EXPOSURE_FRAMES.toLocaleString('en-US') + ' frames.');
  }
  const backgroundScale = settings.backgroundScale ?? DEFAULTS.backgroundScale;
  if (!Number.isFinite(backgroundScale) || backgroundScale < 0) throw Error('Enter a valid background scale.');
  const binSize = settings.binSize ?? DEFAULT_BIN_SIZE;
  if (!BIN_SIZES.includes(binSize)) throw Error('Choose a supported detector bin size.');
  const incident = frames * flux;
  const geometry = detectorGeometry(settings);
  const surface = sampleSurface(settings);
  const lines = sourceSpectrum(settings).map(line => prepareLine(settings, line, geometry, surface, incident, span));
  return {lines, sourceId, incident, geometry, surface, backgroundScale,
    signalReflection: settings.signalReflection, binSize};
}

function layerReport(layer, pattern, incident, incoming, absorbedDirect, slab, index, line) {
  const {settings, geometry, sample} = layer;
  const {mode, distance, powderWidth, divergence, domainSize, microstrain} = settings;
  const name = index ? substrateLabel(settings.material) :
    settings.material === 'custom' ? 'Custom lattice' : MATERIALS[settings.material].name;
  return {
    ...pattern, name, id: index ? settings.id ?? index : 'sample', mode, geometry,
    profile: {mode, distance, powderWidth, divergence, domainSize, microstrain, wavelength: line.wavelength, line: line.id},
    nearestPlane: layer.crystal?.nearestPlane && {...layer.crystal.nearestPlane, line: line.id, wavelength: line.wavelength},
    mu: sample.mu, thickness: sample.thicknessMm * 1000,
    incoming: incident * incoming, directTransmitted: incident * incoming * slab.directTransmission,
    absorbedDirect: incident * absorbedDirect,
  };
}

function sampleSignalStats(results, {mask, frame, bins, reflections, requested}) {
  let strongest;
  let selected;
  for (const reflection of reflections) {
    if (reflection.recorded <= 0) continue;
    if (!strongest || reflection.recorded > strongest.recorded) strongest = reflection;
    if (reflectionKey(reflection) === requested) selected = reflection;
  }
  selected ??= strongest;
  if (!selected) return null;

  const {hkl, angle, line, wavelength} = selected;
  const {run, sampleInteraction} = results.find(item => item.run.line.id === line);
  const [layer] = run.layers;
  const [depth] = run.depths;
  const aperture = new Float32Array(frame.length);
  if (layer.crystal) {
    const key = hkl.join(',');
    const excited = sampleInteraction.excited.filter(({candidate}) => candidate.hkl.join(',') === key);
    renderCrystal(layer, {...sampleInteraction, excited}, depth, mask, aperture, run.incident * sampleInteraction.scale, APERTURE_SIGMA);
  } else {
    renderPowderAperture(sampleInteraction, angle, layer.geometry, depth, mask, aperture, run.incident * sampleInteraction.scale, APERTURE_SIGMA);
  }
  const localContrasts = measureVisibility({
    frame, reflectionFrame: aperture, mask, bins, angle, geometry: layer.geometry, single: Boolean(layer.crystal),
  });
  return {hkl, angle, line, wavelength, ...measureAperture(frame, aperture), localContrasts};
}

function renderLine(run, mask, frame, scan) {
  const {layers, depths, line, incident} = run;
  const {surface} = run.geometry;
  const footprint = surface.grazing ? beamStrips(run.settings,surface,layers) : null;
  const absorbedBragg = new Float64Array(layers.length);
  const reports = [];
  let incoming = 1;
  let directLoss = 0;
  let generated = 0;
  let escaped = 0;
  let sampleInteraction;
  for (let index = 0; index < layers.length; index++) {
    const layer = layers[index];
    const layerScan = index === 0 ? scan : null;
    let interaction = layer.crystal ?
      crystalInteraction(layer, layer.crystal.candidates, layerScan) : layer.powder;
    let slab = interaction?.slab ?? slabInteraction(layer.sample, 0, surface.incidence);
    if (footprint) {
      ({incoming,slab}=illuminate(footprint,index,slab,layer.sample.thicknessMm));
      interaction={...interaction,slab};
    }
    if (index === 0) sampleInteraction = {...interaction,scale:incoming};
    const absorption = incoming * slab.mu * slab.path;
    const originated = incoming * slab.generated;
    let exitingLayer = 0;
    let escapingStack = 0;
    const visit = (cosine, fraction) => {
      const exiting = fraction * incoming;
      exitingLayer += exiting;
      escapingStack += tallyExit(depths, absorbedBragg, index, cosine, exiting);
    };
    if (layer.crystal) {
      for (const {cosine, rate} of interaction.excited) {
        visit(cosine, rate * braggExitLength(slab, cosine));
      }
    } else if (layer.powder) {
      forEachPowderExit(interaction, surface, visit);
    }
    absorbedBragg[index] += Math.max(0, originated - exitingLayer);
    generated += originated;
    escaped += escapingStack;
    directLoss += incoming * slab.directLoss;

    let pattern = {reflections: [], visibleCount: 0, recorded: 0, maskLoss: 0};
    if (layer.crystal) {
      pattern = renderCrystal(layer, interaction, depths[index], mask, frame, incident * incoming);
    } else if (layer.powder) {
      pattern = renderPowder(interaction, layer.geometry, depths[index], mask, frame, incident * incoming,
        incoming ? escapingStack / incoming : 0);
    }
    for (const reflection of pattern.reflections) {
      reflection.line = line.id;
      reflection.wavelength = line.wavelength;
    }
    reports.push(layerReport(layer, pattern, incident, incoming, absorption, slab, index, line));
    incoming *= slab.directTransmission;
  }
  for (let i = 0; i < reports.length; i++) {
    reports[i].absorbedBragg = incident * absorbedBragg[i];
  }
  if (footprint) incoming=surviving(footprint);
  return {run, reports, sampleInteraction, footprint, incoming, directLoss, generated, escaped};
}

function combinedLayer(results, index) {
  const reports = results.map(result => result.reports[index]);
  const merged = {...reports[0]};
  for (const key of ['incoming', 'directTransmitted', 'absorbedDirect', 'absorbedBragg', 'recorded', 'maskLoss', 'visibleCount']) {
    merged[key] = reports.reduce((sum, report) => sum + report[key], 0);
  }
  if (merged.mode === 'single') merged.ewaldCount = reports.reduce((sum, report) => sum + report.ewaldCount, 0);
  merged.reflections = reports.flatMap(report => report.reflections).sort((a, b) => a.angle - b.angle);
  return merged;
}

function renderSimulation({lines, sourceId, incident, geometry, surface, backgroundScale, signalReflection, binSize}, mask, scan) {
  const frame = new Float32Array(DETECTOR.width * DETECTOR.height);
  const results = lines.map(run => renderLine(run, mask, frame, scan));
  const reports = lines[0].layers.map((layer, index) => combinedLayer(results, index));
  const mean = key => results.reduce((sum, result) => sum + result.run.line.weight * result[key], 0);
  const incoming = mean('incoming');
  const directLoss = mean('directLoss');
  const generated = mean('generated');
  const braggFraction = clamp(mean('escaped'), 0, generated);
  const braggLoss = generated > 0 ? 1 - braggFraction / generated : null;
  const braggRecorded = reports.reduce((sum, report) => sum + report.recorded, 0);
  let maskLoss = reports.reduce((sum, report) => sum + report.maskLoss, 0);
  let braggPeak = 0;
  for (const pixel of frame) braggPeak = Math.max(braggPeak, pixel);
  const binnedBragg = !scan && binSize > 1 ? binDetectorFrame(frame, mask, binSize) : null;
  const beam = projectRay(geometry, [0, 0, 1]);
  const beamSignal = scan ? null : {recorded: 0, maskLoss: 0, peak: 0, width: null};
  let directAtDetector = 0;
  if (beamSignal) {
    for (const {run, incoming: transmission} of results) {
      const rendered = addDirectBeam(run.geometry, beam, mask, frame, run.incident * transmission, sourceId);
      beamSignal.recorded += rendered.recorded;
      beamSignal.maskLoss += rendered.maskLoss;
      beamSignal.peak += rendered.peak;
      beamSignal.width = rendered.width;
      if (beam) directAtDetector += run.line.weight * transmission * gasTransmission(run.geometry, beam.path);
    }
  }
  const background = sourceId === 'pxs' ? addPxsBackground(mask, frame, incident, backgroundScale) :
    addTubeBackground(geometry, mask, frame, incident, backgroundScale);
  const spuriousSpot = sourceId === 'pxs' ? addPxsSpuriousSpot(geometry, mask, frame, incident, backgroundScale) : null;
  const recorded = braggRecorded + (beamSignal?.recorded ?? 0) + background.recorded + (spuriousSpot?.recorded ?? 0);
  maskLoss += (beamSignal?.maskLoss ?? 0) + background.maskLoss + (spuriousSpot?.maskLoss ?? 0);
  let peak = braggPeak;
  if (beamSignal?.peak || background.peak || spuriousSpot?.peak) {
    for (const pixel of frame) peak = Math.max(peak, pixel);
  }
  const {reflections, nearestPlane, visibleCount, ewaldCount} = reports[0];
  const bins = binnedBragg ? binDetectorFrame(frame, mask, binSize) : null;
  const signalStats = scan ? null : sampleSignalStats(results, {
    mask, frame, bins, reflections, requested: signalReflection,
  });
  const muByLine = Object.fromEntries(lines.map(run => [run.line.id, run.layers[0].sample.mu]));
  return {
    frame, peak, braggPeak, bins, binnedBraggPeak: binnedBragg?.peak, incident, beam, beamSignal, background, spuriousSpot, braggRecorded,
    footprint: surface.grazing ? {film:results[0].footprint.film, miss:results[0].footprint.miss,
      meanPath:results[0].footprint.meanPath, filmIncoming:reports[0].incoming} : null,
    sample: {...lines[0].layers[0].sample, muByLine, directTransmission: incoming, directLoss},
    gasDirectTransmission: beam && beamSignal && incoming > 0 ?
      clamp(directAtDetector / incoming, 0, 1) : null,
    braggLoss, braggGenerated: incident * generated, braggEscaped: incident * braggFraction, braggFraction,
    reflections, nearestPlane: scan ? null : nearestPlane, visibleCount, ewaldCount, recorded, maskLoss,
    layers: reports, signalStats,
  };
}

export function simulate(settings, mask) {
  return renderSimulation(prepareSimulation(settings), mask);
}

export function prepareRocking(settings, {hkl, line, axis, range}) {
  if (settings.mode !== 'single') throw Error('Rocking scans require a single crystal.');
  if (!Number.isFinite(range) || range < 0.05 || range > 20) throw Error('Enter a scan half-range from 0.05° to 20°.');
  const simulation = prepareSimulation(settings, range);
  const run = simulation.lines.find(item => item.line.id === line) ?? simulation.lines[0];
  const crystal = run.layers[0].crystal;
  const selected = crystal.candidates.find(spot => spot.hkl.every((value, index) => value === hkl[index]));
  if (!selected) throw Error('Choose a reflection within the scan range.');
  const [x, y] = selected.vector;
  const transverse = Math.hypot(x, y);
  const axes = {x: [1, 0, 0], y: [0, 1, 0]};
  const direction = axes[axis] ?? (transverse > 1e-8 ? [-y / transverse, x / transverse, 0] : axes.y);
  return {simulation, run, crystal, selected, direction, range};
}

export function rockingCurve({run, crystal, selected, direction, range}, mask) {
  const points = [];
  let maxPixel = 0;
  const speed = Math.sqrt(Math.max(0, 1 - dot(selected.vector, direction) ** 2));
  const angularStep = selected.widths.rocking * DEG / 2.5;
  const steps = clamp(4 * Math.ceil(range * speed / (2 * angularStep)), 120, 8000);
  for (let i = 0; i <= steps; i++) {
    const offset = (2 * i / steps - 1) * range;
    const {excited, slab} = crystalInteraction(run.layers[0], crystal.candidates, {direction, offset}, selected);
    let spot;
    if (excited.length) {
      const {rate, cosine, vector} = excited[0];
      const hit=run.geometry.surface.grazing ? illuminate(beamStrips(run.settings,run.geometry.surface,run.layers),0,slab,run.layers[0].sample.thicknessMm,cosine) : {incoming:1,slab};
      const fraction = hit.incoming * rate * braggExitLength(hit.slab, cosine) * exitTransmission(run.depths[0], cosine);
      if (fraction > 0) spot = projectSpot(selected, vector, run.geometry, mask, null, run.incident * fraction);
    }
    maxPixel = Math.max(maxPixel, spot?.peak ?? 0);
    points.push({offset, intensity: spot?.recorded ?? 0});
  }
  return {points, maxPixel};
}

export function simulateRockingFrame({simulation, direction}, mask, offset) {
  return renderSimulation(simulation, mask, {direction, offset});
}

function vectorAlignment(source, target) {
  const v = cross(source, target);
  const denominator = 1 + dot(source, target);
  if (denominator < 1e-7) {
    const reference = Math.abs(source[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const axis = cross(source, reference);
    const normSquared = dot(axis, axis);
    return axis.map((a, i) => axis.map((b, j) => 2 * a * b / normSquared - Number(i === j)));
  }
  const skew = [[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]];
  return v.map((a, i) => v.map((b, j) => Number(i === j) + skew[i][j] +
    (a * b - Number(i === j) * dot(v, v)) / denominator));
}

export function alignVisibleSpot(settings, mask) {
  const geometry = detectorGeometry(settings);
  const surface = sampleSurface(settings);
  const azimuth = settings.arm < 0 ? Math.PI : 0;
  const offsets = [7.5, -7.5, 14, -14, 25, -25, 40, -40, 60, -60, 90, -90, 135, -135, 180, 0]
    .map(value => [Math.cos(value * RAD + azimuth), Math.sin(value * RAD + azimuth)]);
  let best = null;
  let bestScore = Infinity;
  const waveNumber = 1 / sourceSpectrum(settings)[0].wavelength;
  forEachReflection(settings, waveNumber, (h, k, l, x, y, z, gSquared) => {
    const g = Math.sqrt(gSquared);
    const halfAngle = Math.asin(Math.min(1, g / (2 * waveNumber)));
    const sinAngle = Math.sin(2 * halfAngle);
    const cosAngle = Math.cos(2 * halfAngle);
    const source = [x / g, y / g, z / g];
    for (const [cosPhi, sinPhi] of offsets) {
      if (surface.grazing && surfaceCosine(surface, sinAngle * sinPhi, cosAngle) >= 0) continue;
      const point = projectRay(geometry, [sinAngle * cosPhi, sinAngle * sinPhi, cosAngle]);
      if (!point) continue;
      const index = pixelIndex(point.col, point.row);
      if (index === -1 || mask[index]) continue;
      const target = [Math.cos(halfAngle) * cosPhi, Math.cos(halfAngle) * sinPhi, -Math.sin(halfAngle)];
      const distance = Math.hypot((point.col - CENTER_X) / DETECTOR.width, (point.row - CENTER_Y) / DETECTOR.height);
      const maskMargin = Math.ceil(settings.spotWidth);
      const centerIsClear = ![-maskMargin, maskMargin].some(offset => {
        const next = pixelIndex(point.col + offset, point.row);
        const below = pixelIndex(point.col, point.row + offset);
        return next < 0 || below < 0 || mask[next] || mask[below];
      });
      const score = distance + 0.14 * (1 - dot(source, target)) + (centerIsClear ? 0 : 0.5);
      if (score >= bestScore) continue;
      bestScore = score;
      best = {source, target, hkl: [h, k, l]};
    }
  });
  if (!best) return null;
  return {...cartesianAngles(vectorAlignment(best.source, best.target)), hkl: best.hkl};
}
