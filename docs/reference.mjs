import {ATOMIC_ATTENUATION} from './atomic-attenuation.mjs';
import {DISPLACEMENT_REFERENCES, MATERIALS} from './materials.mjs';
import {massAttenuation} from './sample-attenuation.mjs';
import {XRAY_LINES, photonEnergy} from './xray-source.mjs';

const $ = id => document.getElementById(id);
const format = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 6});
const search = $('element-search');
const lineSelect = $('reference-line');
for (const line of Object.values(XRAY_LINES)) {
  lineSelect.append(new Option(line.label + ' · ' + line.wavelength + ' Å', line.id));
}

function displayElements() {
  const query = search.value.trim().toLowerCase();
  const {id: line, wavelength} = XRAY_LINES[lineSelect.value];
  $('reference-wavelength').textContent = wavelength;
  $('reference-energy').textContent = photonEnergy(wavelength).toFixed(5);
  const entries = Object.entries(ATOMIC_ATTENUATION);
  const exact = entries.filter(([symbol, [number]]) => query === String(number) || query === symbol.toLowerCase());
  const matches = exact.length ? exact : entries.filter(([, [, name]]) =>
    name.toLowerCase().includes(query));
  const rows = document.createDocumentFragment();
  for (const [symbol, [, name, mass]] of matches) {
    const row = document.createElement('tr');
    const element = document.createElement('th');
    element.scope = 'row';
    const abbreviation = document.createElement('strong');
    abbreviation.textContent = symbol;
    element.append(abbreviation, document.createTextNode(name));
    row.append(element);
    for (const value of [mass, massAttenuation(symbol, 'total', line), massAttenuation(symbol, 'photoelectric', line)]) {
      const cell = document.createElement('td');
      cell.textContent = format.format(value);
      row.append(cell);
    }
    rows.append(row);
  }
  $('reference-elements').replaceChildren(rows);
  $('element-table-wrap').scrollTop = 0;
  $('element-results').textContent = matches.length ? matches.length + (matches.length === 1 ? ' entry' : ' entries') :
    'No elements match this search.';
  $('element-table-wrap').hidden = matches.length === 0;
}

search.addEventListener('input', displayElements);
lineSelect.addEventListener('change', displayElements);
displayElements();

const presetRows = document.createDocumentFragment();
for (const [id, material] of Object.entries(MATERIALS)) {
  const row = document.createElement('tr');
  const name = document.createElement('th');
  name.scope = 'row';
  name.textContent = material.name;
  const sites = document.createElement('td');
  sites.textContent = material.sites.map(site => site.label).join(', ');
  const factors = document.createElement('td');
  factors.textContent = material.sites.map(site => format.format(site.bIso)).join(', ');
  const source = document.createElement('td');
  const link = document.createElement('a');
  const [label, url] = DISPLACEMENT_REFERENCES[id];
  link.textContent = label;
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  source.append(link);
  row.append(name, sites, factors, source);
  presetRows.append(row);
}
$('preset-adps').prepend(presetRows);

function connectUnits(input, output, factor) {
  input.addEventListener('input', () => {
    const value = input.valueAsNumber * factor;
    output.value = input.validity.valid && Number.isFinite(value) ? Number(value.toPrecision(8)) : '';
  });
}
const bPerU = 8 * Math.PI ** 2;
connectUnits($('u-iso'), $('b-iso'), bPerU);
connectUnits($('b-iso'), $('u-iso'), 1 / bPerU);
