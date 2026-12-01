import {ATOMIC_ATTENUATION} from './atomic-attenuation.mjs';
import {ENERGY_KEV, WAVELENGTH_ANGSTROM} from './xray-source.mjs';

const $ = id => document.getElementById(id);
const format = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 6});
const search = $('element-search');
$('reference-wavelength').textContent = WAVELENGTH_ANGSTROM.toFixed(4);
$('reference-energy').textContent = ENERGY_KEV.toFixed(5);

function displayElements() {
  const query = search.value.trim().toLowerCase();
  const entries = Object.entries(ATOMIC_ATTENUATION);
  const exact = entries.filter(([symbol, [number]]) => query === String(number) || query === symbol.toLowerCase());
  const matches = exact.length ? exact : entries.filter(([, [, name]]) =>
    name.toLowerCase().includes(query));
  const rows = document.createDocumentFragment();
  for (const [symbol, [, name, mass, total, photoelectric]] of matches) {
    const row = document.createElement('tr');
    const element = document.createElement('th');
    element.scope = 'row';
    const abbreviation = document.createElement('strong');
    abbreviation.textContent = symbol;
    element.append(abbreviation, document.createTextNode(name));
    row.append(element);
    for (const value of [mass, total, photoelectric]) {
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
displayElements();

function connectUnits(input, output, factor) {
  input.addEventListener('input', () => {
    const value = input.valueAsNumber * factor;
    output.value = input.validity.valid && Number.isFinite(value) ? Number(value.toPrecision(8)) : '';
  });
}
const bPerU = 8 * Math.PI ** 2;
connectUnits($('u-iso'), $('b-iso'), bPerU);
connectUnits($('b-iso'), $('u-iso'), 1 / bPerU);
