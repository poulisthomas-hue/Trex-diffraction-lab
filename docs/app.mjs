import {DEFAULTS, DETECTOR, DEG, activeMask, angleAt, detectorGeometry, pixelIndex} from './physics.mjs';
import {CELL_KEYS, parseSite, spaceGroup} from './crystal-structure.mjs';
import {EMPTY_STRUCTURE, MATERIALS, MATERIAL_CATEGORIES} from './materials.mjs';
import {groupLabel, loadCustomStructure, setupStructureEditor, storeCustomStructure} from './structure-editor.mjs';
import {ATOMIC_ATTENUATION} from './atomic-attenuation.mjs';
import {sampleAttenuation} from './sample-attenuation.mjs';
import {SOURCES} from './xray-source.mjs';
import {PXS_BACKGROUND_PER_CYCLE, PXS_REFERENCE_POSE} from './pxs-calibration.mjs';
import {loadMask} from './mask-import.mjs';
import {detectorViewPixel, logRangeForBackground, paintFrame, sampleFrame, scaleMidpoint} from './render.mjs';
import {formatExposure, FRAMES_PER_SECOND, MAX_EXPOSURE_FRAMES} from './exposure.mjs';
import {setupRocking} from './rocking-view.mjs';
import {detectorEdges, eulerRotation, ringAxisRatio} from './geometry.mjs';
import {cartesianAngles, cradleAngles, cradleRotation} from './orientation.mjs';
import {reflectionIntensity, reflectionLabel, setReflectionLayers, setupReflectionAnalysis, spotPosition} from './reflection-view.mjs';
import {renderSubstrateReadouts, setupSubstrates} from './substrate-view.mjs';
import {setupPlanning} from './planning-view.mjs';
import {DEFAULT_BIN_SIZE, binDetectorFrame, detectorBinIndex} from './detector-binning.mjs';

const $ = id => document.getElementById(id);
const form = $('settings-form');
const field = name => form.elements.namedItem(name);
const canvas = $('frame');
const context = canvas.getContext('2d', {alpha: false});
const image = context.createImageData(DETECTOR.width, DETECTOR.height);
const detectorView = $('detector-view');
const detectorBinning = $('detector-binning');
const worker = new Worker(new URL('./simulation-worker.mjs', import.meta.url), {type: 'module'});
const numberFormat = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
const spotWidthFormat = new Intl.NumberFormat('en-US', {maximumFractionDigits: 1});
const exposureFormat = new Intl.NumberFormat('en-US', {maximumFractionDigits: 3});
const percentFormat = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 2});
const elementEdits = new Map();
const elementFields = new Map();
const fluxEdits = new Map();
const backgroundEdits = new Map();
const detectorViewEdits = new Map();
const singleFields = new Set(['mosaic', 'spotWidth', 'footprint']);
const labAxes = ['rx', 'ry', 'rz'];
const cradleAxes = ['omega', 'chi', 'phi'];
const orientationValues = new Map();

let settings = DEFAULTS;
let orientationAxes = labAxes;
let orientation;
let geometry = detectorGeometry(settings);
let expected = null;
let sampled = null;
let seed = 1030;
let displayedPixels = null;
let displayedBins = null;
let mode = 'expected';
let exposureInput = 'frames';
let extraMask = null;
let mask = activeMask();
let pendingMask = null;
let maskGeneration = 0;
let maskSynced = true;
let viewMask = mask;
let selectedPixel = null;
let requestId = 0;
let pending = null;
let running = null;
let timer;
let customStructure = loadCustomStructure();

const substrates = setupSubstrates({
  getCustomStructure: () => customStructure,
  update: immediate => queue('simulate', immediate),
});
const editor = setupStructureEditor(structure => {
  customStructure = structure;
  storeCustomStructure(structure);
  substrates.refreshCustom();
  field('material').value = 'custom';
  updateMaterial();
  syncAttenuationControls();
  queue('simulate', true);
});
const openRocking = setupRocking();
const openReflectionAnalysis = setupReflectionAnalysis();
const planning = setupPlanning({
  counts,
  requestReflection: () => queue('simulate', true),
  applyExposure(frames) {
    const input = field('frames');
    input.value = frames;
    updateExposureFields(input);
    setDetectorSignal('counts');
    queue('simulate', true);
  },
  applyThickness(microns) {
    field('thickness').value = microns;
    queue('simulate', true);
  },
});

function status(message, state = 'ready') {
  $('status-text').textContent = message;
  $('simulation-status').dataset.state = state;
}

function counts(value) {
  if (!value) return '0';
  if (value < 0.01 || value >= 1e10) return value.toExponential(2);
  return numberFormat.format(value);
}

function precision(value) {
  return value < 0.01 && value > 0 ? value.toExponential(2) : Number(value.toPrecision(3)).toLocaleString('en-US');
}

function percentage(value) {
  if (value === null) return '—';
  if (value > 0 && value < 0.00005) return (100 * value).toExponential(2) + '%';
  if (value > 0.99995 && value < 1) return '>99.99%';
  return percentFormat.format(value);
}

function updateSource() {
  const sourceId = field('source').value;
  const source = SOURCES[sourceId];
  const input = field('flux');
  const pxs = sourceId === 'pxs';
  const label = pxs ? 'PXS' : 'Tube';
  $('source-flux-label').textContent = source.name + ' flux';
  $('source-flux').textContent = input.validity.valid ? numberFormat.format(input.valueAsNumber) : '—';
  $('reset-flux').disabled = input.valueAsNumber === source.photonsPerMs;
  $('calibration-open').textContent = label + ' calibration';
  $('background-scale-label').textContent = label + ' background scale';
  $('background-scale-hint').textContent = pxs ?
    '1× gives ' + PXS_BACKGROUND_PER_CYCLE + ' diffuse counts per 1 ms cycle at nominal flux, plus the measured spurious spot.' :
    '1× is about 4.8 diffuse photons per 1 ms frame at the nominal flux and centered 86 mm pose. Set to 0 to disable it.';
  $('pxs-reference-pose').hidden = !pxs;
  $('arm-reference').textContent = pxs ?
    'The PXS reference pose uses 65 mm from the acquisition headers and the fitted beam center.' :
    '0° is the centered 37° tube run pose. +14° and +17° match the runs labeled 23° and 20°.';
}

function useSourceFlux() {
  const source = field('source').value;
  field('flux').value = fluxEdits.get(source) ?? SOURCES[source].photonsPerMs;
}

function setMode(value) {
  const single = value === 'single';
  $('single-controls').hidden = !single;
  $('powder-controls').hidden = single;
  $('footprint-control').hidden = !single;
  $('rock-open').hidden = !single;
  $('broadening-title').textContent = single ? 'Spot broadening' : 'Ring broadening';
  $('domain-label').firstChild.nodeValue = single ? 'Coherent domain size ' : 'Crystallite size ';
}

function setRockingAvailable(available) {
  const button = $('rock-open');
  button.disabled = !available;
  button.title = available ? '' : 'A single-crystal spot is needed to start a scan.';
}

function writeOrientation(values) {
  for (const [name, value] of Object.entries(values)) {
    orientationValues.set(name, value);
    field(name).value = Number(value.toFixed(4));
    field(name).removeAttribute('aria-invalid');
  }
}

function linkOrientation() {
  if (!orientationAxes.every(name => field(name).validity.valid)) return;
  const values = orientationAxes.map(name => orientationValues.get(name));
  if (orientationAxes === labAxes) {
    orientation = eulerRotation(...values);
    writeOrientation(cradleAngles(orientation));
  } else {
    orientation = cradleRotation(...values);
    writeOrientation(cartesianAngles(orientation));
  }
}

function setLabOrientation({rx, ry, rz}) {
  orientationAxes = labAxes;
  writeOrientation({rx, ry, rz});
  linkOrientation();
}

function validNumber(input) {
  const valid = input.validity.valid;
  input.setAttribute('aria-invalid', String(!valid));
  if (!valid) throw Error(input.labels[0].textContent.trim() + '. ' + input.validationMessage);
  return input.valueAsNumber;
}

function updateExposureFields(input) {
  exposureInput = input.name;
  const seconds = exposureInput === 'seconds';
  const paired = field(seconds ? 'frames' : 'seconds');
  const value = input.valueAsNumber;
  paired.value = !input.validity.valid ? '' :
    seconds ? Math.round(value * FRAMES_PER_SECOND) : value / FRAMES_PER_SECOND;
  paired.removeAttribute('aria-invalid');
}

function readSettings(attenuationMode = field('attenuationMode').value) {
  const updated = {...DEFAULTS};
  const choices = ['material', 'mode', 'source'];
  for (const name of choices) updated[name] = field(name).value;
  updated.attenuationMode = attenuationMode;
  if (updated.mode === 'single') {
    for (const name of orientationAxes) validNumber(field(name));
    updated.orientation = orientation;
  }
  if (updated.material === 'custom') {
    if (!customStructure) throw Error('Add atom sites in Edit structure to calculate a custom frame.');
    updated.structure = customStructure;
  }
  const exposure = validNumber(field(exposureInput));
  updated.frames = exposureInput === 'seconds' ? Math.round(exposure * FRAMES_PER_SECOND) : exposure;
  for (const name of Object.keys(DEFAULTS)) {
    if (choices.includes(name) || labAxes.includes(name) || name === 'attenuationMode' || name === 'frames') continue;
    if (updated.mode === 'powder' && singleFields.has(name)) continue;
    if (updated.mode === 'single' && (name === 'powderWidth' || name.startsWith('texture'))) continue;
    if (updated.textureRatio === 1 && name !== 'textureRatio' && name.startsWith('texture')) continue;
    if (updated.attenuationMode !== 'manual' && name === 'manualMu') continue;
    updated[name] = validNumber(field(name));
  }
  if (updated.textureRatio !== 1 && ![updated.textureH, updated.textureK, updated.textureL].some(Boolean)) {
    throw Error('Enter a nonzero preferred plane (h k l).');
  }
  if (updated.attenuationMode === 'auto') {
    updated.elementCoefficients = {};
    for (const [element, input] of elementFields) {
      const valid = input.validity.valid;
      input.setAttribute('aria-invalid', String(!valid));
      if (!valid) throw Error(element + ' mass absorption coefficient. ' + input.validationMessage);
      if (input.value !== '') updated.elementCoefficients[element] = input.valueAsNumber;
    }
  }
  updated.substrates = substrates.read();
  updated.signalReflection = planning.selectedReflection();
  updated.binSize = Number(detectorBinning.value);
  return updated;
}

function refreshDetails(current) {
  $('cell-angle-summary').textContent = [current.alpha, current.beta, current.gamma].map(value => numberFormat.format(value) + '°').join(' / ');
  $('axis-summary').textContent = [current.centerX, current.centerY].map(value => numberFormat.format(value)).join(', ');
  $('tilt-summary').textContent = [current.detPitch, current.detYaw, current.detRoll].map(value => exposureFormat.format(value) + '°').join(' / ');
  $('texture-summary').textContent = current.textureRatio === 1 ? 'Random' : 'r = ' + numberFormat.format(current.textureRatio);
  const {left, right, faceAngle} = detectorEdges(detectorGeometry(current));
  const delta = left - right;
  $('arm-yaw').textContent = (current.arm > 0 ? '+' : '') + numberFormat.format(current.arm) + '°';
  $('face-angle').textContent = numberFormat.format(faceAngle) + '°';
  $('detector-left').textContent = numberFormat.format(left) + ' mm';
  $('detector-right').textContent = numberFormat.format(right) + ' mm';
  $('edge-summary').textContent = Math.abs(delta) < 0.005 ? 'Both edges are at the same position along the beam.' :
    (delta > 0 ? 'Left' : 'Right') + ' edge is ' + numberFormat.format(Math.abs(delta)) + ' mm farther downstream.';
}

function startNext() {
  if (running || !pending) return;
  if (pending.id !== requestId) {
    pending = null;
    return;
  }
  if (!maskSynced) {
    worker.postMessage({type: 'mask', extraMask});
    maskSynced = true;
  }
  running = pending;
  pending = null;
  const {id, type, settings: next} = running;
  worker.postMessage({id, type, settings: next});
}

function queue(type = 'simulate', immediate = false) {
  const id = ++requestId;
  clearTimeout(timer);
  pending = null;
  $('export').disabled = true;
  $('reflection-open').disabled = true;
  planning.pending();
  setRockingAvailable(false);
  $('align').disabled = type === 'align';
  if (type !== 'align') $('align-message').hidden = true;
  setMode(field('mode').value);
  updateSource();
  let next;
  try {
    next = readSettings();
  } catch (error) {
    status(error.message, 'error');
    $('align').disabled = false;
    planning.update(null);
    return;
  }
  refreshDetails(next);
  status(type === 'align' ? 'Finding a visible orientation' : 'Calculating diffraction', 'working');
  const submit = () => {
    pending = {id, type, settings: next, mask};
    startNext();
  };
  if (immediate) submit();
  else timer = setTimeout(submit, 165);
}

function renderReflections() {
  const table = $('reflections');
  const chosen = $('reflection-layer').value;
  const layer = expected.layers.find(item => String(item.id) === chosen) ?? expected.layers[0];
  const {reflections, visibleCount, ewaldCount} = layer;
  const single = layer.mode === 'single';
  const elements = document.createDocumentFragment();
  $('reflection-title').textContent = single ? 'Bragg spots' : 'Powder rings';
  $('reflection-count').textContent = visibleCount;
  $('reflection-count').setAttribute('aria-label', visibleCount + ' visible reflections');
  $('reflection-position-heading').hidden = !single;
  $('reflection-width').textContent = single ? 'FWHM (px)' : 'FWHM (°)';
  $('reflection-width').title = single ? 'Major × minor FWHM' : 'FWHM in 2θ';
  for (const reflection of reflections.slice(0, 300)) {
    const tr = document.createElement('tr');
    const hkl = document.createElement('td');
    hkl.textContent = reflectionLabel(reflection.hkl);
    const angle = document.createElement('td');
    angle.textContent = (reflection.angle * DEG).toFixed(2) + '°';
    const value = document.createElement('td');
    const width = document.createElement('td');
    value.textContent = reflectionIntensity(reflection.recorded);
    if (single) {
      const position = document.createElement('span');
      position.className = 'spot-position';
      position.textContent = spotPosition(reflection);
      hkl.append(position);
      if (reflection.inGap) {
        value.classList.add('lost');
        value.setAttribute('aria-label', '0 expected photons, masked');
        value.title = 'Spot center is masked';
      }
      tr.title = 'Column ' + reflection.col.toFixed(1) + ', row ' + reflection.row.toFixed(1) +
        ' · major axis ' + numberFormat.format(reflection.majorAngle) + '°';
      width.textContent = spotWidthFormat.format(reflection.major) + ' × ' + spotWidthFormat.format(reflection.minor);
    } else {
      tr.title = 'd = ' + reflection.d.toFixed(3) + ' Å · ' + reflection.multiplicity + ' plane normals';
      width.textContent = reflection.fwhm.toFixed(3);
    }
    tr.append(hkl, angle, value, width);
    elements.append(tr);
  }
  table.replaceChildren(elements);
  $('reflection-scroll').hidden = reflections.length === 0;
  $('reflection-units').hidden = reflections.length === 0;
  $('reflection-units').textContent = single ?
    '(x, y) are detector column and row from zero. Photons are summed over active pixels.' :
    'Integrated mean photons on active pixels.';
  $('reflection-empty').hidden = reflections.length > 0 && reflections.length <= 300;
  if (!reflections.length) {
    $('reflection-empty').textContent = single ?
      (ewaldCount ? 'No spot centers within this frame.' : 'No reflections within the rocking acceptance.') :
      'No rings reach active pixels at these settings.';
  } else if (reflections.length > 300) {
    $('reflection-empty').textContent = 'Showing the first 300 by angle. Caglioti plot shows the full list.';
  }
  const projection = $('projection-readout');
  const strongest = reflections.reduce((best, item) => item.recorded > (best?.recorded ?? 0) ? item : best, null);
  projection.hidden = !strongest;
  if (!strongest) return;
  const hkl = reflectionLabel(strongest.hkl);
  if (single) {
    projection.textContent = strongest.major / strongest.minor < 1.01 ? hkl + ' is nearly round.' :
      hkl + ' major axis · ' + numberFormat.format(strongest.majorAngle) + '° from columns, clockwise positive.';
  } else {
    const ratio = ringAxisRatio(layer.geometry, strongest.angle);
    projection.textContent = Number.isFinite(ratio) ?
      hkl + ' ring · major/minor axis ratio ' + numberFormat.format(ratio) + '×' : hkl + ' forms an open arc.';
  }
}

function showPosition(id, col, row) {
  const element = $(id);
  const point = detectorViewPixel(col, row, isDetectorRotated());
  element.style.left = ((point.col + 0.5) / DETECTOR.width * 100) + '%';
  element.style.top = ((point.row + 0.5) / DETECTOR.height * 100) + '%';
  element.hidden = false;
}

function resetReadout() {
  selectedPixel = null;
  $('pixel-guide').hidden = true;
  $('pixel-readout').textContent = 'Point at the frame to inspect a pixel.';
}

function readPixel(col, row) {
  if (!displayedPixels) return;
  selectedPixel = {col, row};
  const index = pixelIndex(col, row);
  if (index < 0) return;
  const angle = angleAt(geometry, col, row);
  const q = 4 * Math.PI * Math.sin(angle / 2) / DETECTOR.wavelength;
  let intensity = counts(displayedPixels[index]) + ' photons';
  if (viewMask[index]) {
    intensity = 'Masked';
  } else if (displayedBins) {
    const {size, columns, values, active} = displayedBins;
    const bin = detectorBinIndex(col, row, size, columns);
    intensity = counts(values[bin]) + ' photons/bin (' + active[bin] + ' active px)';
  }
  const rotated = isDetectorRotated();
  const view = detectorViewPixel(col, row, rotated);
  const detectorPosition = 'Col ' + col + ' · Row ' + row;
  const position = rotated ? detectorPosition + ' · View (' + view.col + ', ' + view.row + ')' : detectorPosition;
  $('pixel-readout').textContent = position + ' · 2θ ' + (angle * DEG).toFixed(2) +
    '° · q ' + q.toFixed(3) + ' Å⁻¹ · ' + intensity;
  showPosition('pixel-guide', col, row);
}

function renderBeam() {
  const point = expected?.beam;
  $('beam-guide').hidden = true;
  $('beam-width').hidden = true;
  if (!point) {
    $('beam-position').textContent = 'Direct beam does not intersect the detector face.';
    return;
  }
  const index = pixelIndex(point.col, point.row);
  if (index < 0) {
    $('beam-position').textContent = 'Direct beam outside the frame.';
    return;
  }
  $('beam-position').textContent = 'Col ' + point.col.toFixed(1) + ' · Row ' + point.row.toFixed(1) +
    (viewMask[index] ? ' · Masked' : '');
  const widths = expected.beamSignal.width;
  if (widths) {
    $('beam-width').textContent = 'Beam FWHM ' + widths.map(width => spotWidthFormat.format(width)).join(' × ') + ' px';
    $('beam-width').hidden = false;
  }
  if ($('show-beam').checked) showPosition('beam-guide', point.col, point.row);
}

function isDetectorRotated() {
  return detectorView.value === 'rotated';
}

function setDetectorSignal(value) {
  mode = value;
  document.querySelector('[name="view"][value="' + value + '"]').checked = true;
  $('resample').hidden = value !== 'counts';
}

function updateDetectorView() {
  $('detector-workspace').dataset.rotated = String(isDetectorRotated());
  if (expected) {
    renderBeam();
    draw();
  }
}

function draw() {
  const slider = $('contrast');
  const contrast = 10 ** slider.valueAsNumber;
  const contrastText = '×' + precision(contrast);
  $('contrast-value').textContent = contrastText;
  slider.setAttribute('aria-valuetext', contrastText + ' brightness gain');
  if (!expected) return;
  const photonMode = mode === 'counts';
  if (photonMode && !sampled) {
    sampled = sampleFrame(expected.frame, seed);
    if (expected.bins) sampled.bins = binDetectorFrame(sampled.pixels, viewMask, expected.bins.size);
  }
  displayedPixels = photonMode ? sampled.pixels : expected.frame;
  displayedBins = photonMode ? sampled.bins : expected.bins;
  const peak = displayedBins?.peak ?? (photonMode ? sampled.max : expected.peak);
  const scale = $('scale').value;
  // Set the starting scale from diffraction, so a small bright beam does not hide the rings.
  const binArea = displayedBins ? displayedBins.size ** 2 : 1;
  const backgroundPeak = expected.background.peak * binArea;
  const reference = Math.max(expected.binnedBraggPeak ?? expected.braggPeak, backgroundPeak * 2) ||
    expected.beamSignal.peak * binArea;
  const limit = Math.min(peak, photonMode ? Math.max(1, reference) : reference);
  const backgroundLevel = photonMode && backgroundPeak > 0 ? Math.max(1, backgroundPeak) : backgroundPeak;
  const logRange = logRangeForBackground(limit, backgroundLevel);
  const fullScale = limit / contrast;
  paintFrame(image, displayedPixels, viewMask, fullScale, scale, logRange, isDetectorRotated(), displayedBins);
  context.putImageData(image, 0, 0);
  $('scale-mid').textContent = precision(scaleMidpoint(fullScale, scale, logRange));
  $('scale-max').textContent = (peak > fullScale ? '≥' : '') + precision(fullScale);
  $('intensity-unit').textContent = (photonMode ? 'Sampled' : 'Expected') + ' photons per ' +
    (displayedBins ? displayedBins.size + ' × ' + displayedBins.size + ' bin' : 'pixel');
  $('recorded-label').textContent = photonMode ? 'Total on active pixels (draw)' : 'Total on active pixels (mean)';
  $('recorded').textContent = counts(photonMode ? sampled.total : expected.recorded);
  if (selectedPixel) readPixel(selectedPixel.col, selectedPixel.row);

  const message = $('plot-message');
  message.hidden = peak > 0;
  if (peak === 0) {
    const stacked = expected.layers.length > 1;
    if (settings.flux === 0) message.textContent = 'The incident flux is set to zero.';
    else if (!stacked && settings.thickness === 0) message.textContent = 'Set a sample thickness to produce diffraction.';
    else if (!stacked && settings.packing === 0) message.textContent = 'Set a nonzero packing fraction to produce diffraction.';
    else if (expected.braggGenerated > 0 && expected.braggEscaped === 0) {
      message.textContent = 'Absorption leaves no visible signal in this frame.';
    } else if (photonMode && expected.peak > 0) message.textContent = 'This draw recorded 0 photons. Use more frames or resample.';
    else if (stacked) message.textContent = 'No diffracted signal reaches active pixels at these stack settings.';
    else if (settings.mode === 'single') message.textContent = 'No spots on active pixels. Align a spot or change the orientation.';
    else message.textContent = 'No powder rings on active pixels at these settings.';
  }
}

function renderResult(response, request) {
  expected = response;
  settings = request.settings;
  viewMask = request.mask;
  geometry = detectorGeometry(settings);
  sampled = null;
  const materialName = settings.material === 'custom' ? 'Custom' : MATERIALS[settings.material].name;
  $('pattern-title').textContent = materialName + (settings.mode === 'powder' ? ' powder' : ' single crystal');
  const supports = expected.layers.slice(1);
  $('substrate-pattern').textContent = supports.length ?
    ' · ' + supports.length + (supports.length === 1 ? ' substrate' : ' substrates') : '';
  $('bragg-escaped-label').textContent = supports.length ? 'Bragg photons leaving stack' : 'Bragg photons leaving sample';
  $('transmission-heading').textContent = supports.length ? 'Stack transmission' : 'Sample transmission';
  let masked = 0;
  for (const value of viewMask) masked += value;
  $('mask-percentage').textContent = (100 * masked / viewMask.length).toFixed(1) + '%';
  $('incident').textContent = counts(expected.incident);
  $('diffraction').textContent = counts(expected.braggGenerated);
  $('bragg-escaped').textContent = counts(expected.braggEscaped);
  $('bragg-recorded').textContent = counts(expected.braggRecorded);
  $('beam-recorded').textContent = counts(expected.beamSignal.recorded);
  $('background-recorded-label').firstChild.nodeValue = settings.source === 'pxs' ? 'PXS diffuse background ' : 'Tube background ';
  $('background-recorded').textContent = counts(expected.background.recorded);
  const spurious = expected.spuriousSpot;
  $('spurious-spot-row').hidden = !spurious;
  $('spurious-spot-recorded').textContent = counts(spurious?.recorded);
  $('spurious-spot-recorded').title = spurious?.point ?
    'Detector column ' + spotWidthFormat.format(spurious.point.col) + ', row ' + spotWidthFormat.format(spurious.point.row) : '';
  $('bragg-yield').textContent = percentage(expected.braggFraction);
  $('mask-loss').textContent = counts(expected.maskLoss);
  const {mu, crystalDensity, bulkDensity, massCoefficient, directTransmission, directLoss} = expected.sample;
  $('sample-mu').textContent = counts(mu) + ' mm⁻¹';
  $('sample-density').textContent = exposureFormat.format(crystalDensity) + ' g/cm³';
  $('bulk-density').textContent = exposureFormat.format(bulkDensity) + ' g/cm³';
  $('sample-mass-coefficient').textContent = counts(massCoefficient) + ' cm²/g';
  $('direct-transmission').textContent = percentage(directTransmission);
  $('direct-loss').textContent = percentage(directLoss);
  $('bragg-loss').textContent = percentage(expected.braggLoss);
  $('geometry-summary').textContent = numberFormat.format(settings.distance) + ' mm · Arm ' +
    numberFormat.format(settings.arm) + '° · ' + formatExposure(settings.frames) + ' total';
  planning.update(response, settings);
  const reflecting = setReflectionLayers($('reflection-layer'), expected);
  $('reflection-layer-field').hidden = reflecting.length <= 1;
  renderSubstrateReadouts(supports, counts, exposureFormat.format);
  renderReflections();
  renderBeam();
  draw();
  status('Frame updated');
  $('export').disabled = false;
  $('reflection-open').disabled = false;
  setRockingAvailable(settings.mode === 'single' && expected.reflections.length > 0);
}

worker.onmessage = ({data}) => {
  if (!running || data.id !== running.id) return;
  const completed = running;
  running = null;
  if (data.id === requestId) {
    $('align').disabled = false;
    if (data.error) {
      status(data.error, 'error');
      planning.update(null);
    } else if (data.type === 'align') {
      const message = $('align-message');
      if (data.alignment) {
        setLabOrientation(data.alignment);
        queue('simulate', true);
        message.textContent = 'Aligned (' + data.alignment.hkl.join(' ').replaceAll('-', '−') + ') on active pixels.';
        message.hidden = false;
      } else {
        message.textContent = 'No allowed reflection reaches active pixels at this arm setting.';
        message.hidden = false;
        status('Orientation unchanged');
        $('export').disabled = !expected;
        $('reflection-open').disabled = !expected;
        setRockingAvailable(settings.mode === 'single' && Boolean(expected?.reflections.length));
        planning.update(expected, settings);
      }
    } else {
      renderResult(data.result, completed);
    }
  }
  startNext();
};
worker.onerror = () => {
  running = null;
  status('The simulation could not run. Reload the page to try again.', 'error');
  planning.update(null);
};

form.addEventListener('submit', event => {
  event.preventDefault();
  queue('simulate', true);
});
form.addEventListener('input', event => {
  const input = event.target;
  if (input.type !== 'number' || input.id === 'thickness-angle') return;
  if (input.name === 'frames' || input.name === 'seconds') updateExposureFields(input);
  if (orientationValues.has(input.name)) {
    orientationAxes = labAxes.includes(input.name) ? labAxes : cradleAxes;
    if (input.validity.valid) orientationValues.set(input.name, input.valueAsNumber);
    linkOrientation();
  }
  if (input.name === 'flux' && input.validity.valid) fluxEdits.set(field('source').value, input.valueAsNumber);
  if (input.name === 'backgroundScale' && input.validity.valid) {
    backgroundEdits.set(field('source').value, input.valueAsNumber);
  }
  if (input.dataset.element && input.validity.valid) {
    const selected = field('material').value;
    if (!elementEdits.has(selected)) elementEdits.set(selected, new Map());
    elementEdits.get(selected).set(input.dataset.element, input.value);
  }
  queue();
});

function populateMaterials() {
  for (const [category, materials] of Object.entries(MATERIAL_CATEGORIES)) {
    const group = document.createElement('optgroup');
    group.label = category;
    for (const id of materials) group.append(new Option(MATERIALS[id].label, id, id === DEFAULTS.material));
    field('material').append(group);
  }
  field('material').append(new Option('Custom lattice', 'custom'));
  field('material').value = DEFAULTS.material;
}

function currentModel() {
  const selected = field('material').value;
  return selected === 'custom' ? customStructure ?? EMPTY_STRUCTURE : MATERIALS[selected];
}

function updateElementFields(sites) {
  const elements = new Set(sites.map(parseSite).filter(site => site.occupancy > 0).map(site => site.element));
  const edited = elementEdits.get(field('material').value);
  const list = document.createDocumentFragment();
  elementFields.clear();
  for (const element of elements) {
    const label = document.createElement('label');
    label.className = 'field';
    const name = document.createElement('span');
    name.className = 'field-label';
    name.textContent = element;
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.step = 'any';
    input.dataset.element = element;
    input.placeholder = counts(ATOMIC_ATTENUATION[element][4]);
    input.value = edited?.get(element) ?? '';
    input.setAttribute('aria-label', element + ' mass absorption coefficient (cm²/g)');
    label.append(name, input);
    list.append(label);
    elementFields.set(element, input);
  }
  $('element-fields').replaceChildren(list);
  $('element-coefficients').hidden = !elements.size;
}

function updateMaterial() {
  const custom = field('material').value === 'custom';
  const model = currentModel();
  for (const key of CELL_KEYS) {
    const input = field(key);
    input.value = model.cell[key];
    input.readOnly = custom;
    input.removeAttribute('aria-invalid');
  }
  $('material-group').textContent = groupLabel(spaceGroup(model.group));
  const count = model.sites.length;
  $('material-sites').textContent = count ? count + ' independent ' + (count === 1 ? 'site' : 'sites') : 'Add your atom sites';
  $('structure-open').textContent = custom ? 'Edit structure' : 'View structure';
  updateElementFields(model.sites);
}

function openCurrentStructure() {
  const custom = field('material').value === 'custom';
  const model = currentModel();
  const cell = Object.fromEntries(CELL_KEYS.map(key => {
    const input = field(key);
    return [key, input.validity.valid ? input.valueAsNumber : model.cell[key]];
  }));
  editor.open({...model, cell}, {custom, label: model.label, hasCustom: Boolean(customStructure)});
}

function syncAttenuationControls() {
  const manual = field('attenuationMode').value === 'manual';
  $('manual-attenuation').hidden = !manual;
  $('auto-attenuation').hidden = manual;
  $('mixture-coefficient').hidden = manual;
  $('element-coefficients').hidden = manual || !elementFields.size;
  $('attenuation-details').querySelector('summary').textContent = manual ? 'Sample packing and density' : 'Density and element coefficients';
  field('manualMu').disabled = !manual;
  for (const input of elementFields.values()) input.disabled = manual;
}

form.addEventListener('change', event => {
  const {name, value} = event.target;
  if (name === 'attenuationMode') {
    if (value === 'manual' && field('manualMu').value === '') {
      try {
        const automatic = sampleAttenuation(readSettings('auto'));
        field('manualMu').value = Number(automatic.mu.toPrecision(9));
      } catch {
        // Leave the field ready for a measured coefficient when the automatic values are incomplete.
      }
    }
    syncAttenuationControls();
    queue('simulate', true);
  } else if (name === 'material') {
    updateMaterial();
    syncAttenuationControls();
    queue('simulate', true);
    if (value === 'custom' && !customStructure) openCurrentStructure();
  } else if (name === 'source') {
    useSourceFlux();
    field('backgroundScale').value = backgroundEdits.get(value) ?? DEFAULTS.backgroundScale;
    detectorView.value = detectorViewEdits.get(value) ?? 'native';
    updateDetectorView();
    queue('simulate', true);
  } else if (name === 'mode') {
    queue('simulate', true);
  }
});
$('structure-open').addEventListener('click', openCurrentStructure);
$('align').addEventListener('click', () => queue('align', true));
$('reset-flux').addEventListener('click', () => {
  fluxEdits.delete(field('source').value);
  useSourceFlux();
  queue('simulate', true);
});
$('rock-open').addEventListener('click', () => openRocking(settings, expected, viewMask, $('pattern-title').textContent, isDetectorRotated()));
$('reflection-open').addEventListener('click', () => openReflectionAnalysis(settings, expected,
  $('pattern-title').textContent, $('reflection-layer').value));
$('reflection-layer').addEventListener('change', renderReflections);

document.querySelectorAll('[name="view"]').forEach(control => control.addEventListener('change', () => {
  setDetectorSignal(control.value);
  draw();
}));
$('scale').addEventListener('change', draw);
detectorBinning.addEventListener('change', () => queue('simulate', true));
detectorView.addEventListener('change', () => {
  detectorViewEdits.set(field('source').value, detectorView.value);
  updateDetectorView();
});
$('contrast').addEventListener('input', draw);
$('resample').addEventListener('click', () => {
  seed++;
  sampled = null;
  draw();
});
$('show-beam').addEventListener('change', () => {
  if (expected) renderBeam();
});

$('image-area').addEventListener('pointermove', event => {
  const rect = canvas.getBoundingClientRect();
  const col = Math.max(0, Math.min(DETECTOR.width - 1, Math.floor((event.clientX - rect.left) / rect.width * DETECTOR.width)));
  const row = Math.max(0, Math.min(DETECTOR.height - 1, Math.floor((event.clientY - rect.top) / rect.height * DETECTOR.height)));
  const point = detectorViewPixel(col, row, isDetectorRotated());
  readPixel(point.col, point.row);
});
$('image-area').addEventListener('pointerleave', resetReadout);
$('image-area').addEventListener('blur', resetReadout);
$('image-area').addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    resetReadout();
    return;
  }
  const direction = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
  if (!direction) return;
  event.preventDefault();
  const start = selectedPixel ?? {col: 515, row: 807};
  const step = (event.shiftKey ? 20 : 1) * (isDetectorRotated() ? -1 : 1);
  const col = Math.max(0, Math.min(DETECTOR.width - 1, start.col + direction[0] * step));
  const row = Math.max(0, Math.min(DETECTOR.height - 1, start.row + direction[1] * step));
  readPixel(col, row);
});

function syncMask() {
  const message = $('mask-message');
  if (pendingMask) {
    const invert = $('mask-convention').value === 'zero';
    extraMask = invert ? pendingMask.values.map(value => 1 - value) : pendingMask.values;
    let changed = 0;
    const builtIn = activeMask();
    for (let i = 0; i < extraMask.length; i++) changed += Number(Boolean(extraMask[i] && !builtIn[i]));
    const array = pendingMask.arrayName ? ' · ' + pendingMask.arrayName : '';
    $('mask-state').textContent = 'TREX + custom';
    message.textContent = pendingMask.name + array + ' · ' + numberFormat.format(changed) + ' extra masked pixels';
  } else {
    extraMask = null;
    $('mask-state').textContent = 'TREX built-in';
    message.textContent = '.npy, .npz or PNG · 1,614 rows × 1,030 columns';
  }
  $('mask-clear').hidden = !pendingMask;
  message.dataset.error = 'false';
  mask = activeMask(extraMask);
  maskSynced = false;
  queue('simulate', true);
}

$('mask-file').addEventListener('change', async event => {
  const [file] = event.target.files;
  if (!file) return;
  const generation = ++maskGeneration;
  $('mask-message').dataset.error = 'false';
  $('mask-message').textContent = 'Reading ' + file.name;
  try {
    const decoded = await loadMask(file);
    if (generation !== maskGeneration) return;
    pendingMask = {...decoded, name: file.name};
    if (decoded.suggestedConvention) $('mask-convention').value = decoded.suggestedConvention;
    syncMask();
  } catch (error) {
    if (generation !== maskGeneration) return;
    $('mask-message').dataset.error = 'true';
    $('mask-message').textContent = error.message;
  } finally {
    event.target.value = '';
  }
});
$('mask-convention').addEventListener('change', () => {
  if (pendingMask) syncMask();
});
$('mask-clear').addEventListener('click', () => {
  maskGeneration++;
  pendingMask = null;
  syncMask();
});

$('export').addEventListener('click', () => {
  if (!expected) return;
  const orientationSuffix = isDetectorRotated() ? '-rotated' : '';
  const binSuffix = expected.bins ? '-' + expected.bins.size + 'x' + expected.bins.size : '';
  const name = 'trex-' + settings.source + '-' + settings.material + '-' + settings.mode + '-' + mode +
    binSuffix + orientationSuffix + '.png';
  canvas.toBlob(blob => {
    if (!blob) {
      status('The PNG could not be created.', 'error');
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
});

$('notes-open').addEventListener('click', () => $('model-notes').showModal());
$('calibration-open').addEventListener('click', () => $(field('source').value + '-calibration').showModal());
$('pxs-reference-pose').addEventListener('click', () => {
  const pose = {...PXS_REFERENCE_POSE, detPitch: 0, detYaw: 0, detRoll: 0};
  for (const [name, value] of Object.entries(pose)) field(name).value = value;
  queue('simulate', true);
});

$('reset').addEventListener('click', () => {
  form.reset();
  planning.reset();
  exposureInput = 'frames';
  substrates.reset();
  setLabOrientation(DEFAULTS);
  fluxEdits.clear();
  backgroundEdits.clear();
  detectorViewEdits.clear();
  useSourceFlux();
  elementEdits.clear();
  updateMaterial();
  syncAttenuationControls();
  for (const detail of form.querySelectorAll('details')) detail.open = false;
  setDetectorSignal('expected');
  $('scale').value = 'log';
  detectorView.value = 'native';
  detectorBinning.value = DEFAULT_BIN_SIZE;
  updateDetectorView();
  $('contrast').value = 0;
  $('show-beam').checked = true;
  $('mask-convention').value = 'nonzero';
  sampled = null;
  seed = 1030;
  maskGeneration++;
  pendingMask = null;
  syncMask();
});

populateMaterials();
field('frames').max = MAX_EXPOSURE_FRAMES;
field('seconds').max = MAX_EXPOSURE_FRAMES / FRAMES_PER_SECOND;
setLabOrientation(DEFAULTS);
useSourceFlux();
updateMaterial();
syncAttenuationControls();
queue('simulate', true);
