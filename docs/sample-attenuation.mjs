import {ATOMIC_ATTENUATION} from './atomic-attenuation.mjs';
import {parseSite, siteMultiplicity, spaceGroup, validateCell} from './crystal-structure.mjs';
import {selectedStructure} from './materials.mjs';

// Avogadro's constant multiplied by one cubic ångström in cubic centimetres.
export const AVOGADRO_ANGSTROM = 0.602214076;

export function sampleAttenuation(settings) {
  const structure = selectedStructure(settings);
  const group = spaceGroup(structure.group);
  const volume = validateCell(settings);
  const atoms = new Map();
  for (const raw of structure.sites) {
    const {element, xyz, occupancy} = parseSite(raw);
    if (!occupancy) continue;
    const amount = occupancy * siteMultiplicity(group, xyz);
    atoms.set(element, (atoms.get(element) ?? 0) + amount);
  }
  if (atoms.size === 0) throw Error('Add at least one occupied atom site to calculate attenuation.');

  const manual = settings.attenuationMode === 'manual';
  const thickness = settings.thickness ?? 0;
  const packing = (settings.packing ?? 100) / 100;
  if (!Number.isFinite(thickness) || thickness < 0) throw Error('Thickness must be zero or greater.');
  if (!Number.isFinite(packing) || packing < 0 || packing > 1) {
    throw Error('Packing fraction must be between 0 and 100%.');
  }
  let cellMass = 0;
  let cellAttenuation = 0;
  for (const [element, amount] of atoms) {
    const [, , atomicMass, , photoelectricCoefficient] = ATOMIC_ATTENUATION[element];
    const mass = amount * atomicMass;
    const absorption = (manual ? null : settings.elementCoefficients?.[element]) ?? photoelectricCoefficient;
    if (!Number.isFinite(absorption) || absorption < 0) throw Error('Enter a non-negative mass absorption coefficient for ' + element + '.');
    cellMass += mass;
    cellAttenuation += mass * absorption;
  }
  const crystalDensity = cellMass / (AVOGADRO_ANGSTROM * volume);
  const bulkDensity = crystalDensity * packing;
  const massCoefficient = cellAttenuation / cellMass;
  const mu = manual ? settings.manualMu : bulkDensity / 10 * massCoefficient;
  if (!Number.isFinite(mu) || mu < 0) throw Error('Enter a finite, non-negative linear attenuation coefficient.');
  return {mu, crystalDensity, bulkDensity, massCoefficient, volume, packing, thicknessMm: thickness / 1000};
}

function integralLength(thickness, rate) {
  return rate === 0 ? thickness : -Math.expm1(-thickness * rate) / rate;
}

export function slabInteraction(sample, braggRate) {
  const {thicknessMm: thickness, mu} = sample;
  const entryRate = mu + braggRate;
  const path = integralLength(thickness, entryRate);
  return {
    mu, entryRate, thickness, path,
    generated: braggRate * path,
    directTransmission: Math.exp(-thickness * entryRate),
    directLoss: -Math.expm1(-thickness * entryRate),
  };
}

// Integrate the incident intensity times the exit transmission over the slab.
// On entry, absorption and Bragg scattering remove photons from the direct beam.
export function braggExitLength({mu, entryRate, thickness, path}, cosine) {
  if (!mu || !thickness) return path;
  if (Math.abs(cosine) < 1e-12) return 0;
  const exitRate = mu / Math.abs(cosine);
  if (cosine < 0) return integralLength(thickness, entryRate + exitRate);
  return Math.exp(-Math.min(entryRate, exitRate) * thickness) *
    integralLength(thickness, Math.abs(entryRate - exitRate));
}
