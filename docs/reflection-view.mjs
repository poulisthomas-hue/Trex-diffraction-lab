import {DEG, DETECTOR, angleAt} from './geometry.mjs';
import {cagliotiParameters} from './line-width.mjs';
import {drawCaglioti, drawIncidence} from './diffraction-plots.mjs';
import {formatExposure} from './exposure.mjs';
import {XRAY_LINES, reflectionKey} from './xray-source.mjs';

const $ = id => document.getElementById(id);
const pageSize = 40;
const significant = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 4});
const angles = new Intl.NumberFormat('en-US', {maximumFractionDigits: 3});
const widthsInPixels = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});

export const reflectionLabel = hkl => '(' + hkl.join(' ').replaceAll('-', '−') + ')';

export function reflectionText({hkl, line}) {
  return reflectionLabel(hkl) + (line && line !== 'effective' ? ' · ' + XRAY_LINES[line].label : '');
}

export function spotPosition({col, row}) {
  return '(' + col.toFixed(1) + ', ' + row.toFixed(1) + ')';
}

export function reflectionIntensity(value) {
  return value > 0 && value < 0.01 ? value.toExponential(3) : significant.format(value);
}

export function setReflectionLayers(select, result, preferred = select.value) {
  const options = [];
  const layers = [];
  for (const [index, layer] of result.layers.entries()) {
    if (layer.mode === 'absorber') continue;
    const label = index ? 'Substrate ' + index + ' · ' : 'Main sample · ';
    options.push(new Option(label + layer.name, String(layer.id)));
    layers.push(layer);
  }
  select.replaceChildren(...options);
  if (options.some(option => option.value === preferred)) select.value = preferred;
  return layers;
}

function number(value) {
  return value !== 0 && Math.abs(value) < 0.001 ? value.toExponential(2).replaceAll('-', '−') :
    angles.format(value).replace('-', '−');
}

function upperAngle(geometry, reflections) {
  let max = reflections.reduce((angle, r) => Math.max(angle, r.angle * DEG), 0);
  for (const col of [0, DETECTOR.width - 1]) {
    for (const row of [0, DETECTOR.height - 1]) max = Math.max(max, angleAt(geometry, col, row) * DEG);
  }
  return Math.min(180, Math.max(40, 20 * Math.ceil((max + 3) / 20)));
}

export function setupReflectionAnalysis() {
  const dialog = $('reflection-dialog');
  const chart = $('caglioti-chart');
  const diagram = $('incidence-diagram');
  const table = $('analysis-reflections');
  const layerField = $('analysis-layer');
  const previous = $('intensity-prev');
  const next = $('intensity-next');
  let report;
  let selected = -1;
  let page = 0;
  let lastSelection;
  let reflectingLayers;
  let mainSample;

  function draw() {
    if (!dialog.open || !report) return;
    const {reflections, profile, angleLimit, single, nearestPlane} = report;
    const active = reflections[selected];
    const line = XRAY_LINES[active?.line ?? profile.line];
    const coefficients = cagliotiParameters({...profile, wavelength: line.wavelength});
    drawCaglioti(chart, coefficients, angleLimit, reflections, active);
    for (const [name, value] of Object.entries(coefficients)) {
      $('caglioti-' + name).textContent = number(value) + ' °²';
    }
    $('width-context').textContent = 'Curve for ' + line.label + ' at ' + line.wavelength + ' Å. ' +
      (single ? 'The projected spot also includes mosaicity, beam footprint and detector blur.' :
        'The markers show modeled widths at the active wavelengths.');
    chart.setAttribute('aria-label', 'Caglioti radial FWHM versus 2θ' +
      (active ? '. Selected ' + reflectionText(active) + ' at ' + number(active.angle * DEG) + ' degrees' : ''));

    const selectedWidth = $('selected-width');
    selectedWidth.hidden = !active;
    if (active) {
      selectedWidth.textContent = reflectionText(active) + ' · ' + number(active.angle * DEG) + '° 2θ · ' +
        number(active.radialFwhm ?? active.fwhm) + '° radial FWHM';
    }
    if (!single) return;
    const plane = active ?? nearestPlane;
    diagram.hidden = !plane;
    $('incidence-legend').hidden = !plane;
    $('incidence-angles').hidden = !plane;
    $('incidence-caption').hidden = !plane;
    if (!plane) {
      $('incidence-plane').textContent = 'This structure has no allowed Bragg planes at the current wavelength.';
      return;
    }
    const theta = plane.angle / 2 * DEG;
    const glancing = plane.incidenceAngle * DEG;
    const offset = glancing - theta;
    const offsetLabel = (offset >= 0.0005 ? '+' : '') + number(Math.abs(offset) < 0.0005 ? 0 : offset) + '°';
    $('incidence-plane').textContent = active ? reflectionLabel(plane.hkl) + ' lattice planes' :
      reflectionLabel(plane.hkl) + ' · closest to the Bragg condition';
    $('beam-plane-angle').textContent = number(Math.abs(glancing)) + '°';
    $('plane-bragg-angle').textContent = number(theta) + '°';
    $('plane-offset').textContent = offsetLabel;
    $('incidence-caption').textContent = active ?
      'Cross-section in the scattering plane. Diffraction is strongest when the beam-to-plane angle matches the Bragg angle.' :
      'Cross-section in the scattering plane. The dashed ray marks the Bragg direction for the closest allowed plane.';
    diagram.setAttribute('aria-label', reflectionLabel(plane.hkl) + ' lattice planes. Incoming beam meets the plane at ' +
      number(Math.abs(glancing)) + ' degrees. Expected Bragg direction at ' + number(plane.angle * DEG) + ' degrees to the incident beam.');
    drawIncidence(diagram, plane, !active);
  }

  function showSelection() {
    for (const button of table.querySelectorAll('button')) {
      const active = Number(button.dataset.reflection) === selected;
      button.setAttribute('aria-pressed', String(active));
      button.closest('tr').dataset.selected = String(active);
    }
    draw();
  }

  function renderPage() {
    const {reflections, single} = report;
    const count = reflections.length;
    const start = page * pageSize;
    const end = Math.min(start + pageSize, count);
    const rows = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      const r = reflections[i];
      const row = document.createElement('tr');
      const label = document.createElement('th');
      label.scope = 'row';
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.reflection = String(i);
      button.textContent = reflectionText(r);
      label.append(button);
      row.append(label);
      const values = [number(r.angle * DEG), r.d.toFixed(4), number(r.radialFwhm ?? r.fwhm)];
      if (single) {
        values.unshift(spotPosition(r));
        values.push(widthsInPixels.format(r.major) + ' × ' + widthsInPixels.format(r.minor));
      }
      values.push(r.inGap ? '0 · Masked' : reflectionIntensity(r.recorded));
      for (const value of values) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      }
      if (r.inGap) row.lastChild.classList.add('lost');
      rows.append(row);
    }
    table.replaceChildren(rows);
    $('intensity-scroll').scrollTop = 0;
    $('intensity-pages').hidden = count <= pageSize;
    $('intensity-range').textContent = (start + 1) + '–' + end + ' of ' + count;
    previous.disabled = page === 0;
    next.disabled = end === count;
    showSelection();
  }

  table.addEventListener('click', event => {
    const button = event.target.closest('button[data-reflection]');
    if (!button) return;
    selected = Number(button.dataset.reflection);
    lastSelection = {sample: report.sample, reflection: reflectionKey(report.reflections[selected])};
    showSelection();
  });
  previous.addEventListener('click', () => {
    page--;
    renderPage();
  });
  next.addEventListener('click', () => {
    page++;
    renderPage();
  });
  const observer = new ResizeObserver(draw);
  observer.observe(chart);
  observer.observe(diagram);

  function showLayer() {
    const layer = reflectingLayers.find(item => String(item.id) === layerField.value) ?? reflectingLayers[0];
    const {reflections, nearestPlane, profile, geometry} = layer;
    const single = layer.mode === 'single';
    const sample = layer.id + '/' + layer.name + '/' + layer.mode;
    report = {reflections, profile, angleLimit: upperAngle(geometry, reflections), single, nearestPlane, sample};
    const remembered = lastSelection?.sample === sample ?
      reflections.findIndex(r => reflectionKey(r) === lastSelection.reflection) : -1;
    selected = remembered;
    if (remembered < 0) {
      selected = reflections.reduce((best, r, i) => best < 0 || r.recorded > reflections[best].recorded ? i : best, -1);
    }
    page = Math.max(0, Math.floor(selected / pageSize));

    $('analysis-sample').textContent = layer.id === 'sample' ? mainSample : layerField.selectedOptions[0].textContent;
    $('incidence-card').hidden = !single;
    $('analysis-position-note').hidden = !single;
    $('spot-position-heading').hidden = !single;
    $('spot-profile-heading').hidden = !single;
    const empty = $('analysis-empty');
    empty.hidden = reflections.length > 0;
    empty.textContent = single ? 'No spot centers are visible for this frame.' : 'No rings contribute to active pixels in this frame.';
    $('analysis-description').hidden = !reflections.length;
    $('intensity-scroll').hidden = !reflections.length;
    renderPage();
  }

  layerField.addEventListener('change', showLayer);

  return function open(settings, result, sample, preferred) {
    mainSample = sample;
    reflectingLayers = setReflectionLayers(layerField, result, preferred);
    $('analysis-layer-field').hidden = reflectingLayers.length <= 1;
    $('analysis-exposure').textContent = formatExposure(settings.frames) + ' total';
    dialog.showModal();
    showLayer();
  };
}
