import {FALSE_POSITIVE_LIMIT, poissonDetectionProbability} from './counting-statistics.mjs';
import {DEFAULT_BIN_SIZE} from './detector-binning.mjs';
import {APERTURE_SIGMA, VISIBILITY_THRESHOLD, framesForVisibility, idealTransmissionThickness} from './experiment-planning.mjs';
import {formatExposure, MAX_EXPOSURE_FRAMES} from './exposure.mjs';
import {DEG, RAD} from './geometry.mjs';
import {reflectionText} from './reflection-view.mjs';
import {reflectionKey} from './xray-source.mjs';

const $ = id => document.getElementById(id);
const angles = new Intl.NumberFormat('en-US', {maximumFractionDigits: 3});
const falsePositive = angles.format(FALSE_POSITIVE_LIMIT * 100) + '%';

function reflectionName(reflection) {
  return reflectionText(reflection) + ' · ' + angles.format(reflection.angle * DEG) + '°';
}

export function setupPlanning({counts, requestReflection, applyExposure, applyThickness}) {
  const select = $('detection-reflection');
  const target = $('target-ring-coverage');
  const exposureButton = $('apply-exposure');
  const angleInput = $('thickness-angle');
  const angleButton = $('use-reflection-angle');
  const thicknessButton = $('apply-thickness');
  let chosen = '';
  let linkedAngle = true;
  let updating = false;
  let report = null;
  let requiredFrames = null;
  let optimumMicrons = null;

  function renderExposure() {
    const single = report?.mode === 'single';
    const goal = single ? 1 : target.valueAsNumber / 100;
    const valid = single || (target.validity.valid && goal > 0 && goal <= 1);
    target.setAttribute('aria-invalid', String(!valid));
    const stats = report?.signalStats;
    requiredFrames = valid && stats ? framesForVisibility(stats.localContrasts, report.frames, goal) : null;
    const message = $('target-visibility-message');
    const tooLong = requiredFrames > MAX_EXPOSURE_FRAMES;
    const limit = formatExposure(MAX_EXPOSURE_FRAMES);
    $('required-exposure').textContent = requiredFrames === null ? '—' :
      tooLong ? '> ' + limit : formatExposure(requiredFrames);
    let note = '';
    if (!valid) {
      note = 'Enter a ring coverage above 0% and up to 100%.';
    } else if (!stats?.signal && report) {
      note = 'A reflection with signal on active pixels is needed.';
    } else if (stats && !stats.localContrasts.length) {
      note = 'Choose a smaller bin size to include active bins along this ring.';
    } else if (stats && requiredFrames === null) {
      note = 'Choose a smaller coverage target for this ring.';
    } else if (tooLong) {
      note = 'Above the simulator exposure limit.';
    }
    message.textContent = note;
    message.hidden = !note;
    exposureButton.disabled = updating || requiredFrames === null || tooLong;
  }

  function renderLocalVisibility() {
    const single = report?.mode === 'single';
    const contrasts = report?.signalStats?.localContrasts ?? [];
    const size = report?.binSize ?? DEFAULT_BIN_SIZE;
    const binning = size === 1 ? 'Native pixels' : size + ' × ' + size + ' bins';
    const region = report?.grazing ? 'illuminated-side arc' : 'ring';
    const median = contrasts[Math.ceil(contrasts.length / 2) - 1];
    const covered = contrasts.filter(contrast => contrast >= VISIBILITY_THRESHOLD).length;
    $('local-contrast-label').textContent = single ? 'Spot contrast' : 'Median local contrast';
    $('local-contrast').textContent = median === undefined ? '—' : counts(median) + '×';
    $('ring-coverage-row').hidden = single;
    $('visible-ring-coverage').textContent = contrasts.length ? counts(100 * covered / contrasts.length) + '%' : '—';
    $('target-coverage-field').hidden = single;
    $('local-visibility-hint').textContent = single ?
      binning + ' · Targets 5× the local noise in the brightest spot bin.' :
      binning + ' · ' + (contrasts.length ? counts(contrasts.length) + ' fully active bins along the ' + region + '.' :
        'Ring coverage uses fully active bins.');
  }

  function renderThickness() {
    const stats = report?.signalStats;
    if (linkedAngle) angleInput.value = stats ? Number((stats.angle * DEG).toFixed(5)) : '';
    const angle = linkedAngle && stats ? stats.angle : angleInput.valueAsNumber * RAD;
    const validAngle = angleInput.validity.valid && angle >= 0 && angle < Math.PI / 2;
    angleInput.setAttribute('aria-invalid', String(angleInput.value !== '' && !validAngle));
    const mu = report?.mu;
    const mm = validAngle ? idealTransmissionThickness(mu, angle) : null;
    optimumMicrons = mm === null ? null : mm * 1000;

    $('thickness-mu').textContent = mu === undefined ? '—' : counts(mu) + ' mm⁻¹';
    $('ideal-thickness').textContent = Number.isFinite(optimumMicrons) ? counts(optimumMicrons) + ' µm' :
      validAngle && mu === 0 ? 'Unbounded' : '—';
    $('thickness-hint').textContent = angleInput.value !== '' && !validAngle ?
      'Enter 2θ from 0° to below 90° for rear-face transmission.' :
      'Normal incidence on a flat sample.' + (linkedAngle && stats ? ' Using reflection ' + reflectionText(stats) + '.' : '');
    angleButton.disabled = updating || !stats || linkedAngle;
    thicknessButton.disabled = updating || !Number.isFinite(optimumMicrons);
  }

  function update(result, settings) {
    updating = false;
    report = result && {
      mu: result.sample.muByLine[result.signalStats?.line] ?? result.sample.mu,
      signalStats: result.signalStats, frames: settings.frames, binSize: settings.binSize,
      mode: settings.mode,
      grazing: settings.geometryMode === 'grazing',
    };
    const stats = report?.signalStats;
    const reflections = result?.reflections.filter(reflection => reflection.recorded > 0) ?? [];
    if (result && !reflections.some(reflection => reflectionKey(reflection) === chosen)) chosen = '';
    const options = document.createDocumentFragment();
    const label = reflections.length ? 'Strongest visible' : 'No active reflections';
    options.append(new Option(stats && !chosen ? 'Strongest ' + reflectionName(stats) : label, ''));
    for (const reflection of reflections) options.append(new Option(reflectionName(reflection), reflectionKey(reflection)));
    select.replaceChildren(options);
    if (result) select.value = chosen;
    select.disabled = !reflections.length;
    const probability = stats ? poissonDetectionProbability(stats.signal, stats.background) : null;
    $('detection-signal').textContent = stats ? counts(stats.signal) : '—';
    $('detection-background').textContent = stats ? counts(stats.background) : '—';
    $('detectability-value').textContent = probability === null ? '—' :
      probability > 0.9999 ? '>99.99%' : counts(probability * 100) + '%';
    const footprint = stats ? counts(stats.pixels) + ' active pixels' : 'active pixels';
    $('detection-hint').textContent = 'Poisson estimate on ' + footprint + ' within ' + APERTURE_SIGMA +
      'σ at a ' + falsePositive + ' false-positive limit.';
    $('pixel-signal').textContent = stats ? counts(stats.peakSignal) : '—';
    $('pixel-background').textContent = stats ? counts(stats.peakBackground) : '—';
    $('peak-visibility').textContent = stats?.peakBackground ? counts(100 * stats.peakSignal / stats.peakBackground) + '%' : '—';
    $('visibility-hint').textContent = stats && !stats.peakBackground ?
      'The modeled background is zero at the brightest active pixel.' :
      'Peak signal divided by local background on the same brightest active pixel.';
    renderLocalVisibility();
    renderExposure();
    renderThickness();
  }

  select.addEventListener('change', () => {
    chosen = select.value;
    requestReflection();
  });
  target.addEventListener('input', renderExposure);
  exposureButton.addEventListener('click', () => applyExposure(requiredFrames));
  angleInput.addEventListener('input', () => {
    linkedAngle = false;
    renderThickness();
  });
  angleButton.addEventListener('click', () => {
    linkedAngle = true;
    renderThickness();
  });
  thicknessButton.addEventListener('click', () => applyThickness(Number(optimumMicrons.toPrecision(8))));

  return {
    selectedReflection: () => chosen,
    share() {
      return {reflection: chosen, coverage: target.value, angle: linkedAngle ? null : angleInput.value};
    },
    restore({reflection, coverage, angle}) {
      chosen = reflection;
      target.value = coverage;
      linkedAngle = angle === null;
      angleInput.value = angle ?? '';
    },
    update,
    pending() {
      updating = true;
      exposureButton.disabled = true;
      angleButton.disabled = true;
      thicknessButton.disabled = true;
    },
    reset() {
      chosen = '';
      linkedAngle = true;
      target.value = target.defaultValue;
      update(null);
    },
  };
}
