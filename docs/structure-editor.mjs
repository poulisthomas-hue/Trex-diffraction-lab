import {CELL_KEYS, ELEMENTS, SPACE_GROUPS, fractionalNumber, parseSite, siteMultiplicity, spaceGroup, validateCell} from './crystal-structure.mjs';

const STORAGE_KEY = 'trex.custom-structure.v2';
const $ = id => document.getElementById(id);
const groupsByNumber = [...SPACE_GROUPS].sort((a, b) => a.number - b.number || Number(b.reference) - Number(a.reference));
const atomCount = new Intl.NumberFormat('en-US', {maximumFractionDigits: 3});

const ATOM_FIELDS = [
  ['label', 'Label', 'e.g. Si1'], ['element', 'Element', 'Si'],
  ['x', 'Fractional x', '0'], ['y', 'Fractional y', '0'], ['z', 'Fractional z', '1/3'],
  ['occupancy', 'Occupancy', '1'], ['bIso', 'Biso', '0'],
];

export function loadCustomStructure() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved) return null;
    validateCell(saved.cell, spaceGroup(saved.group));
    if (!saved.sites.map(parseSite).some(site => site.occupancy > 0)) return null;
    return saved;
  } catch {
    return null;
  }
}

export function storeCustomStructure(structure) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(structure));
  } catch {
    // Storage can be disabled in a private browser. The working structure is kept on the page.
  }
}

export function groupLabel(group) {
  return group.symbol + ' · No. ' + group.number;
}

function option(label, value) {
  return new Option(label, value);
}

function searchKey(value) {
  return value.toLowerCase().replace(/[\s_*]/g, '').replaceAll('−', '-')
    .replace(/[₀-₉]/g, character => '₀₁₂₃₄₅₆₇₈₉'.indexOf(character));
}

function filterGroups(raw) {
  const query = searchKey(raw);
  if (!query) return groupsByNumber;
  if (/^\d+$/.test(query)) return groupsByNumber.filter(group => String(group.number).startsWith(query));
  return groupsByNumber.filter(group =>
    [group.symbol, group.shortName, group.hall].some(label => searchKey(label).includes(query)));
}

function metricHint(group) {
  const angleInfo = {
    triclinic: '',
    monoclinic: '',
    orthorhombic: 'α = β = γ = 90°.',
    tetragonal: 'a = b and α = β = γ = 90°.',
    trigonal: 'a = b, α = β = 90° and γ = 120°.',
    hexagonal: 'a = b, α = β = 90° and γ = 120°.',
    cubic: 'a = b = c and α = β = γ = 90°.',
  };
  const origin = group.symbol.match(/:([12])$/)?.[1];
  const detail = [group.system[0].toUpperCase() + group.system.slice(1)];
  if (origin) detail.push('origin choice ' + origin);
  if (group.symbol.endsWith(':H')) detail.push('hexagonal axes');
  if (group.symbol.endsWith(':R')) {
    return detail.concat('rhombohedral axes').join(' · ') + '. a = b = c and α = β = γ.';
  }
  if (group.system === 'monoclinic') {
    const axis = group.qualifier.match(/[abc]/)?.[0];
    if (!axis) return detail.join(' · ') + '.';
    const rightAngles = {a: 'β = γ', b: 'α = γ', c: 'α = β'};
    return detail.concat('unique axis ' + axis).join(' · ') + '. ' + rightAngles[axis] + ' = 90°.';
  }
  return detail.join(' · ') + '.' + (angleInfo[group.system] ? ' ' + angleInfo[group.system] : '');
}

export function setupStructureEditor(onApply) {
  const dialog = $('structure-editor');
  const form = $('structure-form');
  const groupSelect = $('structure-space-group');
  const search = $('structure-group-search');
  const groupHint = $('structure-group-hint');
  const tbody = $('site-rows');
  const message = $('structure-message');
  const cellField = key => form.elements.namedItem(key);
  let activeGroup = spaceGroup('P 1');
  let editable = false;
  let hasCustom = false;
  let refreshScheduled = false;

  for (const symbol of ELEMENTS) $('atomic-elements').append(option(symbol, symbol));

  function setMessage(text, error = false) {
    message.textContent = text;
    message.dataset.error = String(error);
  }

  function refreshGroupHint(matchCount = null) {
    const text = metricHint(activeGroup);
    if (matchCount === 0) {
      groupHint.textContent = 'No settings match that search. ' + text;
      return;
    }
    groupHint.textContent = matchCount === null ? text : matchCount + ' matching settings. ' + text;
  }

  function refreshGroupOptions() {
    const matches = filterGroups(search.value);
    const bySystem = new Map();
    const selectValue = activeGroup.symbol;
    for (const group of matches) {
      if (!bySystem.has(group.system)) {
        const bucket = document.createElement('optgroup');
        bucket.label = group.system[0].toUpperCase() + group.system.slice(1);
        bySystem.set(group.system, bucket);
      }
      bySystem.get(group.system).append(option(group.number + ' · ' + group.symbol, group.symbol));
    }
    const list = [...bySystem.values()];
    if (!matches.includes(activeGroup)) list.unshift(option(groupLabel(activeGroup), selectValue));
    groupSelect.replaceChildren(...list);
    groupSelect.value = selectValue;
    refreshGroupHint(search.value.trim() ? matches.length : null);
  }

  function rows() {
    return [...tbody.rows];
  }

  function readRow(row) {
    return Object.fromEntries(ATOM_FIELDS.map(([key]) => [key, row.querySelector('[data-atom="' + key + '"]').value.trim()]));
  }

  function refreshSites() {
    const all = rows();
    let total = 0;
    let complete = 0;
    for (let index = 0; index < all.length; index++) {
      const row = all[index];
      const data = readRow(row);
      for (const [key, label] of ATOM_FIELDS) {
        row.querySelector('[data-atom="' + key + '"]').setAttribute('aria-label', label + ', site ' + (index + 1));
      }
      row.querySelector('button').setAttribute('aria-label', 'Remove site ' + (index + 1));
      const xyz = ['x', 'y', 'z'].map(key => fractionalNumber(data[key]));
      const multiplicity = xyz.every(Number.isFinite) ? siteMultiplicity(activeGroup, xyz) : null;
      row.querySelector('[data-multiplicity]').textContent = multiplicity ?? '—';
      try {
        total += multiplicity * parseSite(data).occupancy;
        complete++;
      } catch {
        // Unfinished rows are counted once their element, position and occupancy are valid.
      }
    }
    $('atom-table-wrap').hidden = all.length === 0;
    $('empty-sites').hidden = all.length > 0;
    const siteLabel = all.length + (all.length === 1 ? ' site' : ' sites');
    $('site-count').textContent = complete ? siteLabel + ' · ' + atomCount.format(total) +
      ' atoms per cell, weighted by occupancy' : '';
  }

  function appendSite(site = {}) {
    const row = tbody.insertRow();
    for (const [key, , placeholder] of ATOM_FIELDS) {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = site[key] ?? (key === 'occupancy' ? '1' : key === 'bIso' ? '0' : '');
      input.placeholder = placeholder;
      input.dataset.atom = key;
      input.spellcheck = false;
      input.readOnly = !editable;
      if (key === 'element') input.setAttribute('list', 'atomic-elements');
      row.insertCell().append(input);
    }
    const multiplicity = row.insertCell();
    multiplicity.dataset.multiplicity = '';
    const removeCell = row.insertCell();
    removeCell.className = 'site-remove-cell';
    removeCell.hidden = !editable;
    const removeButton = document.createElement('button');
    removeButton.type = 'button';
    removeButton.className = 'button button-quiet icon-only';
    removeButton.textContent = '×';
    removeButton.addEventListener('click', () => {
      const nextRow = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      refreshSites();
      setMessage('');
      const nextControl = nextRow?.querySelector('button') ?? $('add-site');
      nextControl.focus();
    });
    removeCell.append(removeButton);
    return row;
  }

  function setEditable(canEdit) {
    editable = canEdit;
    search.value = '';
    $('structure-search-field').hidden = !canEdit;
    $('structure-copy').hidden = canEdit;
    $('structure-apply').hidden = !canEdit;
    $('add-site').hidden = !canEdit;
    $('site-action-heading').hidden = !canEdit;
    $('structure-cancel').textContent = canEdit ? 'Cancel' : 'Close';
    $('site-table-hint').textContent = canEdit ?
      'Enter one row per independent site. Fractional coordinates accept decimals or fractions such as 1/3.' :
      'Fractional coordinates and symmetry multiplicities for the selected phase.';
    groupSelect.disabled = !canEdit;
    for (const key of CELL_KEYS) cellField(key).readOnly = !canEdit;
    for (const row of rows()) {
      for (const input of row.querySelectorAll('input')) input.readOnly = !canEdit;
      row.querySelector('.site-remove-cell').hidden = !canEdit;
    }
    refreshGroupOptions();
  }

  function open(model, {custom, label, hasCustom: alreadySaved}) {
    hasCustom = alreadySaved;
    $('structure-apply').textContent = 'Apply structure';
    activeGroup = spaceGroup(model.group);
    const subtitle = $('structure-subtitle');
    $('structure-title').textContent = custom ? 'Custom lattice' : label;
    subtitle.textContent = custom ? 'Enter your unit cell and independent atom sites.' : 'Crystal structure';
    const reference = $('structure-reference');
    reference.hidden = !model.reference;
    if (model.reference) [reference.textContent, reference.href] = model.reference;
    setMessage('');
    setEditable(custom);
    for (const key of CELL_KEYS) cellField(key).value = model.cell[key];
    tbody.replaceChildren();
    for (const site of model.sites) appendSite(site);
    if (custom && model.sites.length === 0) appendSite();
    refreshSites();
    dialog.showModal();
  }

  search.addEventListener('input', refreshGroupOptions);
  groupSelect.addEventListener('change', () => {
    activeGroup = spaceGroup(groupSelect.value);
    refreshGroupHint(search.value.trim() ? filterGroups(search.value).length : null);
    refreshSites();
    setMessage('');
  });
  tbody.addEventListener('input', event => {
    event.target.closest('tr').removeAttribute('data-invalid');
    setMessage('');
    if (refreshScheduled) return;
    refreshScheduled = true;
    requestAnimationFrame(() => {
      refreshScheduled = false;
      refreshSites();
    });
  });
  for (const key of CELL_KEYS) cellField(key).addEventListener('input', () => setMessage(''));
  $('add-site').addEventListener('click', () => {
    const row = appendSite();
    refreshSites();
    row.querySelector('[data-atom="element"]').focus();
  });
  $('structure-close').addEventListener('click', () => dialog.close());
  $('structure-cancel').addEventListener('click', () => dialog.close());
  $('structure-copy').addEventListener('click', () => {
    setEditable(true);
    $('structure-title').textContent = 'Custom lattice';
    $('structure-subtitle').textContent = hasCustom ?
      'Apply this copy to replace the custom structure saved in this browser.' :
      'Edit the preset and apply it as a custom structure.';
    $('structure-apply').textContent = hasCustom ? 'Replace custom structure' : 'Apply structure';
    $('structure-apply').focus();
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!editable) return;
    const cell = Object.fromEntries(CELL_KEYS.map(key => [key, cellField(key).valueAsNumber]));
    try {
      validateCell(cell, activeGroup);
    } catch (error) {
      setMessage(error.message, true);
      cellField('a').focus();
      return;
    }

    const sites = [];
    let occupied = false;
    for (const [index, row] of rows().entries()) {
      row.removeAttribute('data-invalid');
      const site = readRow(row);
      try {
        const parsed = parseSite(site);
        site.element = parsed.element;
        site.label ||= site.element + (index + 1);
        occupied ||= parsed.occupancy > 0;
      } catch (error) {
        row.dataset.invalid = 'true';
        setMessage('Site ' + (index + 1) + '. ' + error.message, true);
        row.querySelector('[data-atom="element"]').focus();
        return;
      }
      sites.push(site);
    }
    if (!occupied) {
      setMessage('Enter at least one atom site with occupancy above zero.', true);
      $('add-site').focus();
      return;
    }
    onApply({group: activeGroup.symbol, cell, sites});
    dialog.close();
  });
  return {open};
}
