import {ATOMIC_ATTENUATION} from './atomic-attenuation.mjs';
import {massAttenuation, sampleAttenuation} from './sample-attenuation.mjs';
import {MATERIALS} from './materials.mjs';

// NIST material compositions. These fractions are by mass.
const borosilicate = {B: 0.040066, O: 0.539559, Na: 0.028191, Al: 0.011644, Si: 0.377220, K: 0.003321};
const polyimide = {H: 0.026362, C: 0.691133, N: 0.073270, O: 0.209235};
const siliconMass = ATOMIC_ATTENUATION.Si[2];
const oxygenMass = 2 * ATOMIC_ATTENUATION.O[2];
const silica = {Si: siliconMass / (siliconMass + oxygenMass), O: oxygenMass / (siliconMass + oxygenMass)};

function absorber(label, density, thickness, composition) {
  const fractions = Object.entries(composition);
  const sum = fractions.reduce((total, [, weight]) => total + weight, 0);
  return {label, density, thickness, fractions: fractions.map(([symbol, weight]) => [symbol, weight / sum])};
}

export const ABSORBING_SUBSTRATES = Object.freeze({
  borosilicate: absorber('Borosilicate glass', 2.23, 170, borosilicate),
  silica: absorber('Fused silica glass', 2.20, 170, silica),
  polyimide: absorber('Polyimide film (Kapton)', 1.42, 25, polyimide),
  customAbsorber: {label: 'Custom absorber', thickness: 100},
});

export const COMMON_CRYSTALLINE_SUBSTRATES = Object.freeze({
  silicon: {label: 'Silicon wafer (Si)', thickness: 500, mode: 'single'},
  corundum: {label: 'Sapphire (α-Al₂O₃)', thickness: 430, mode: 'single'},
  mgo: {label: 'Magnesium oxide (MgO)', thickness: 500, mode: 'single'},
  quartz: {label: 'Quartz (α-SiO₂)', thickness: 500, mode: 'single'},
  aluminum: {label: 'Aluminium foil (Al)', thickness: 25, mode: 'powder'},
  copper: {label: 'Copper foil (Cu)', thickness: 25, mode: 'powder'},
});

export function substrateLabel(material) {
  return ABSORBING_SUBSTRATES[material]?.label ?? COMMON_CRYSTALLINE_SUBSTRATES[material]?.label ??
    MATERIALS[material]?.label ?? 'Saved custom lattice';
}

export function substrateAttenuation(settings) {
  const preset = ABSORBING_SUBSTRATES[settings.material];
  if (!preset) return sampleAttenuation(settings);
  const {thickness, attenuationMode, manualMu} = settings;
  if (!Number.isFinite(thickness) || thickness < 0) throw Error('Enter a finite thickness of zero or greater.');
  const mu = attenuationMode === 'manual' ? manualMu : preset.fractions.reduce((sum, [symbol, weight]) =>
    sum + massAttenuation(symbol, settings.attenuationKind, settings.line) * weight, 0) * preset.density / 10;
  if (!Number.isFinite(mu) || mu < 0) throw Error('Enter a finite, non-negative absorption coefficient.');
  return {mu, thicknessMm: thickness / 1000, bulkDensity: preset.density};
}
