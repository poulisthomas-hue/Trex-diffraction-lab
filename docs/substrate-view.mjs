import {MATERIALS} from './materials.mjs';
import {ABSORBING_SUBSTRATES, COMMON_CRYSTALLINE_SUBSTRATES, substrateAttenuation} from './substrate-materials.mjs';

const field = (card, name) => card.querySelector('[data-layer-field="' + name + '"]');
const presetFor = material => ABSORBING_SUBSTRATES[material] ?? COMMON_CRYSTALLINE_SUBSTRATES[material] ?? {
  label: MATERIALS[material]?.label ?? 'Saved custom lattice', thickness: 100, mode: 'powder',
};

function optionGroup(name, entries) {
  const group = document.createElement('optgroup');
  group.label = name;
  for (const [id, preset] of Object.entries(entries)) group.append(new Option(preset.label, id));
  return group;
}

function enableGroup(card, selector, enabled) {
  const group = card.querySelector(selector);
  group.hidden = !enabled;
  for (const input of group.querySelectorAll('input, select')) input.disabled = !enabled;
}

function syncFields(card) {
  const material = field(card, 'material').value;
  const isCrystal = !ABSORBING_SUBSTRATES[material];
  const absorption = field(card, 'attenuationMode');
  const mode = field(card, 'mode');
  mode.disabled = !isCrystal;
  enableGroup(card, '[data-layer-crystal]', isCrystal);
  enableGroup(card, '[data-layer-single]', isCrystal && mode.value === 'single');
  enableGroup(card, '[data-layer-powder]', isCrystal && mode.value === 'powder');
  field(card, 'powderWidth').disabled = !isCrystal || mode.value !== 'powder';
  enableGroup(card, '[data-layer-widths]', isCrystal && mode.value !== 'absorber');
  enableGroup(card, '[data-layer-manual]', absorption.value === 'manual');
  field(card, 'manualMu').disabled = absorption.value !== 'manual';
  field(card, 'manualMu').setAttribute('aria-invalid', 'false');
  card.querySelector('[data-layer-amorphous]').hidden = isCrystal;
}

function selectMaterial(card) {
  const material = field(card, 'material').value;
  const preset = presetFor(material);
  const thickness = field(card, 'thickness');
  if (!thickness.value || thickness.valueAsNumber === Number(card.dataset.defaultThickness)) {
    thickness.value = preset.thickness;
  }
  card.dataset.defaultThickness = String(preset.thickness);
  const absorption = field(card, 'attenuationMode');
  absorption.value = material === 'customAbsorber' ? 'manual' : 'auto';
  absorption.disabled = material === 'customAbsorber';
  field(card, 'manualMu').value = material === 'customAbsorber' ? '0' : '';
  field(card, 'mode').value = preset.mode ?? 'absorber';
  syncFields(card);
}

export function setupSubstrates({getCustomStructure, attenuationSettings, update}) {
  const list = document.getElementById('substrate-list');
  const add = document.getElementById('substrate-add');
  const template = document.getElementById('substrate-template');
  const furtherPresets = Object.fromEntries(Object.entries(MATERIALS).filter(([id]) => !COMMON_CRYSTALLINE_SUBSTRATES[id]));
  let serial = 0;

  function renumber() {
    for (const [i, card] of Array.from(list.children).entries()) {
      const title = 'Substrate ' + (i + 1);
      card.querySelector('[data-layer-title]').textContent = title;
      for (const [action, name, disabled] of [
        ['up', 'Move ' + title + ' up', i === 0],
        ['down', 'Move ' + title + ' down', i === list.children.length - 1],
        ['remove', 'Remove ' + title, false],
      ]) {
        const button = card.querySelector('[data-layer-action="' + action + '"]');
        button.disabled = disabled;
        button.setAttribute('aria-label', name);
      }
    }
  }

  function refreshCustom() {
    for (const option of list.querySelectorAll('option[value="custom"]')) option.disabled = !getCustomStructure();
  }

  function append(materialId, id = 'substrate-' + ++serial) {
    const card = template.content.firstElementChild.cloneNode(true);
    card.dataset.layerId = id;
    const material = field(card, 'material');
    material.append(
      optionGroup('Absorbing supports', ABSORBING_SUBSTRATES),
      optionGroup('Common crystalline supports', COMMON_CRYSTALLINE_SUBSTRATES),
      optionGroup('More crystalline materials', furtherPresets),
      new Option('Saved custom lattice', 'custom'),
    );
    material.value = materialId;
    if (!material.value || (materialId === 'custom' && !getCustomStructure())) throw Error('Invalid substrate material.');
    selectMaterial(card);
    list.append(card);
    return card;
  }

  add.addEventListener('click', () => {
    const card = append('borosilicate');
    refreshCustom();
    renumber();
    field(card, 'material').focus({preventScroll: true});
    update(true);
  });

  list.addEventListener('click', event => {
    const button = event.target.closest('button[data-layer-action]');
    if (!button) return;
    const card = button.closest('[data-substrate]');
    const {layerAction} = button.dataset;
    if (layerAction === 'up') list.insertBefore(card, card.previousElementSibling);
    if (layerAction === 'down') list.insertBefore(card.nextElementSibling, card);
    if (layerAction === 'remove') {
      const neighbor = card.nextElementSibling ?? card.previousElementSibling;
      card.remove();
      (neighbor ? field(neighbor, 'material') : add).focus({preventScroll: true});
    }
    renumber();
    if (layerAction !== 'remove') (button.disabled ? field(card, 'material') : button).focus({preventScroll: true});
    update(true);
  });

  list.addEventListener('input', event => {
    event.stopPropagation();
    if (event.target.type === 'number') update(false);
  });

  list.addEventListener('change', event => {
    event.stopPropagation();
    const {layerField} = event.target.dataset;
    const card = event.target.closest('[data-substrate]');
    if (layerField === 'material') selectMaterial(card);
    if (layerField === 'attenuationMode' && event.target.value === 'manual') {
      const manual = field(card, 'manualMu');
      if (!manual.value) {
        const material = field(card, 'material').value;
        const structure = material === 'custom' ? getCustomStructure() : MATERIALS[material];
        try {
          const preset = substrateAttenuation({...structure?.cell, material, structure, attenuationMode: 'auto',
            ...attenuationSettings(), thickness: field(card, 'thickness').valueAsNumber, packing: field(card, 'packing').valueAsNumber});
          manual.value = Number(preset.mu.toPrecision(8));
        } catch {
          // A manual input is usable even if the automatic coefficient cannot be calculated.
        }
      }
    }
    if (layerField === 'attenuationMode' || layerField === 'mode') syncFields(card);
    if (event.target.tagName === 'SELECT') update(true);
  });

  function read() {
    return Array.from(list.children, (card, index) => {
      const result = {id: card.dataset.layerId};
      for (const input of card.querySelectorAll('[data-layer-field]:not(:disabled)')) {
        const key = input.dataset.layerField;
        if (input.type === 'number') {
          const valid = input.validity.valid;
          input.setAttribute('aria-invalid', String(!valid));
          if (!valid) {
            throw Error('Substrate ' + (index + 1) + ' · ' + input.labels[0].textContent.trim() + '. ' + input.validationMessage);
          }
          result[key] = input.valueAsNumber;
        } else {
          result[key] = input.value;
        }
      }
      if (!result.attenuationMode) result.attenuationMode = 'manual';
      if (result.material === 'custom') result.structure = getCustomStructure();
      return result;
    });
  }

  function restore(layers) {
    if (!Array.isArray(layers)) throw Error('Invalid substrate stack.');
    const ids = new Set();
    list.replaceChildren();
    for (const layer of layers) {
      if (!/^substrate-[1-9]\d{0,7}$/.test(layer.id) || ids.has(layer.id)) throw Error('Invalid substrate identifier.');
      ids.add(layer.id);
      serial = Math.max(serial, Number(layer.id.slice(10)));
      const card = append(layer.material, layer.id);
      for (const input of card.querySelectorAll('[data-layer-field]')) {
        const key = input.dataset.layerField;
        if (!Object.hasOwn(layer, key)) continue;
        const value = layer[key];
        if (input.tagName === 'SELECT') {
          if (![...input.options].some(option => option.value === value)) throw Error('Invalid substrate selection.');
        } else if (!Number.isFinite(value)) {
          throw Error('Invalid substrate value.');
        }
        input.value = value;
      }
      if (layer.material === 'customAbsorber') field(card, 'attenuationMode').value = 'manual';
      syncFields(card);
    }
    refreshCustom();
    renumber();
    read();
  }

  return {read, restore, refreshCustom, reset() { list.replaceChildren(); }};
}

export function renderSubstrateReadouts(layers, counts, units) {
  const section = document.getElementById('substrate-results');
  const results = document.getElementById('substrate-readouts');
  const cards = document.createDocumentFragment();
  for (const [i, layer] of layers.entries()) {
    const card = document.createElement('div');
    card.className = 'substrate-readout';
    const name = document.createElement('h4');
    name.textContent = (i + 1) + '. ' + layer.name;
    const material = document.createElement('p');
    material.className = 'substrate-units';
    material.textContent = units(layer.thickness) + ' µm · μ ' + counts(layer.mu) + ' mm⁻¹';
    const list = document.createElement('dl');
    const metrics = [
      ['Photons absorbed', layer.absorbedDirect + layer.absorbedBragg],
      ['From direct beam', layer.absorbedDirect],
      ['From diffracted rays', layer.absorbedBragg],
      ['Direct photons leaving', layer.directTransmitted],
    ];
    if (layer.mode !== 'absorber') metrics.push(['Bragg photons on detector', layer.recorded]);
    for (const [title, value] of metrics) {
      const row = document.createElement('div');
      const term = document.createElement('dt');
      term.textContent = title;
      const number = document.createElement('dd');
      number.textContent = counts(value);
      row.append(term, number);
      list.append(row);
    }
    card.append(name, material, list);
    cards.append(card);
  }
  results.replaceChildren(cards);
  section.hidden = !layers.length;
}
