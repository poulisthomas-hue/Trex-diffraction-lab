import {ATOMIC_ATTENUATION, LINE_ATTENUATION} from './atomic-attenuation.mjs';
import {parseSite, siteMultiplicity, spaceGroup, validateCell} from './crystal-structure.mjs';
import {selectedStructure} from './materials.mjs';

// Avogadro's constant multiplied by one cubic ångström in cubic centimetres.
export const AVOGADRO_ANGSTROM = 0.602214076;

export function massAttenuation(element, kind, line = 'effective') {
  const photoelectric = kind !== 'total';
  return LINE_ATTENUATION[line]?.[element]?.[photoelectric ? 1 : 0] ??
    ATOMIC_ATTENUATION[element][photoelectric ? 4 : 3];
}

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
    const atomicMass = ATOMIC_ATTENUATION[element][2];
    const mass = amount * atomicMass;
    const absorption = (manual ? null : settings.elementCoefficients?.[element]) ??
      massAttenuation(element, settings.attenuationKind, settings.line);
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

export function slabInteraction(sample, braggRate, incidence = 1) {
  const {mu} = sample;
  const thickness = incidence ? sample.thicknessMm / incidence : 0;
  const entryRate = mu + braggRate;
  const path = integralLength(thickness, entryRate);
  return {
    mu, braggRate, entryRate, thickness, path, incidence,
    generated: braggRate * path,
    directTransmission: Math.exp(-thickness * entryRate),
    directLoss: -Math.expm1(-thickness * entryRate),
  };
}

// Integrate along the incident ray. Perpendicular depth is incidence × ray length.
// A negative projection on the inward normal leaves through the illuminated face.
export function braggExitLength({mu, entryRate, thickness, path, incidence, tables}, cosine) {
  if (tables) {
    const row=tables[cosine<0?0:1];
    const x=Math.max(0,-48*Math.log(Math.abs(cosine)));
    if (x>=1024) return 0;
    const i=Math.floor(x);
    return row[i]+(row[i+1]-row[i])*(x-i);
  }
  if (!mu || !thickness) return path;
  if (Math.abs(cosine) < 1e-12) return 0;
  const exitRate = mu * incidence / Math.abs(cosine);
  if (cosine < 0) return integralLength(thickness, entryRate + exitRate);
  return Math.exp(-Math.min(entryRate, exitRate) * thickness) *
    integralLength(thickness, Math.abs(entryRate - exitRate));
}
