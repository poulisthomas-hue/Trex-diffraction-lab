import {SPACE_GROUP_ROWS, ATOMIC_FORM_FACTORS} from './crystal-tables.mjs';

const DENOMINATOR = 24;
const TWO_PI = 2 * Math.PI;
const POSITION_TOLERANCE = 1e-8;
const CELL_TOLERANCE = 1e-6;
const DEGREES = Math.PI / 180;

export const CELL_KEYS = ['a', 'b', 'c', 'alpha', 'beta', 'gamma'];
export const ELEMENTS = ['H', 'D', ...Object.keys(ATOMIC_FORM_FACTORS).slice(1)];
export const SPACE_GROUPS = SPACE_GROUP_ROWS.map(
  ([number, symbol, shortName, hall, system, reference, qualifier, centering, operations]) =>
    ({number, symbol, shortName, hall, system, reference, qualifier, centering, operations})
);
const groupsBySymbol = new Map(SPACE_GROUPS.map(group => [group.symbol, group]));

export function spaceGroup(symbol) {
  const group = groupsBySymbol.get(symbol);
  if (!group) throw Error('Choose a valid space-group setting.');
  return group;
}

export function cellFrom(values) {
  return Object.fromEntries(CELL_KEYS.map((key, index) => [key, values[index]]));
}

const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

export function fractionalNumber(raw) {
  const text = String(raw).trim().replaceAll('−', '-');
  const parts = text.split('/').map(part => part.trim());
  if (parts.length > 2 || parts.some(part => !DECIMAL.test(part))) return NaN;
  const value = parts.length === 1 ? Number(parts[0]) : Number(parts[0]) / Number(parts[1]);
  return Number.isFinite(value) ? value : NaN;
}

export function elementSymbol(raw) {
  const text = raw.trim();
  const symbol = text.slice(0, 1).toUpperCase() + text.slice(1).toLowerCase();
  return symbol === 'D' || Object.hasOwn(ATOMIC_FORM_FACTORS, symbol) ? symbol : '';
}

function unit(value) {
  const wrapped = value - Math.floor(value);
  return wrapped > 1 - POSITION_TOLERANCE ? 0 : wrapped;
}

function equivalent(a, b) {
  return a.every((value, index) => {
    const distance = Math.abs(value - b[index]);
    return Math.min(distance, 1 - distance) < POSITION_TOLERANCE;
  });
}

function transformPosition(op, [x, y, z]) {
  return [
    unit(op[0] * x + op[1] * y + op[2] * z + op[9] / DENOMINATOR),
    unit(op[3] * x + op[4] * y + op[5] * z + op[10] / DENOMINATOR),
    unit(op[6] * x + op[7] * y + op[8] * z + op[11] / DENOMINATOR),
  ];
}

function orbit(group, position) {
  const primitive = [];
  for (const op of group.operations) {
    const xyz = transformPosition(op, position);
    const match = primitive.find(point => equivalent(point.xyz, xyz));
    if (match) match.repeats++;
    else primitive.push({xyz, repeats: 1});
  }
  if (group.centering.length === 1) return {primitive, multiplicity: primitive.length};
  const full = [];
  for (const {xyz} of primitive) {
    for (const translation of group.centering) {
      const point = xyz.map((value, i) => unit(value + translation[i] / DENOMINATOR));
      if (!full.some(previous => equivalent(previous, point))) full.push(point);
    }
  }
  return {primitive, multiplicity: full.length};
}

export function siteMultiplicity(group, xyz) {
  return orbit(group, xyz).multiplicity;
}

export function validateCell(cell, group) {
  const {a, b, c, alpha, beta, gamma} = cell;
  if ([a, b, c].some(value => !Number.isFinite(value) || value < 0.5 || value > 40)) {
    throw Error('Enter three cell lengths between 0.5 and 40 Å.');
  }
  if ([alpha, beta, gamma].some(value => !Number.isFinite(value) || value < 20 || value > 160)) {
    throw Error('Enter cell angles between 20° and 160°.');
  }
  const [ca, cb, cg] = [alpha, beta, gamma].map(angle => Math.cos(angle * DEGREES));
  const determinant = 1 + 2 * ca * cb * cg - ca * ca - cb * cb - cg * cg;
  if (determinant <= 1e-8) throw Error('These angles do not define a three-dimensional unit cell.');
  const volume = a * b * c * Math.sqrt(determinant);
  if (!group) return volume;
  const ab = a * b * cg;
  const ac = a * c * cb;
  const bc = b * c * ca;
  const metric = [[a * a, ab, ac], [ab, b * b, bc], [ac, bc, c * c]];
  for (const op of group.operations) {
    const columns = [0, 1, 2].map(i => [op[i], op[i + 3], op[i + 6]]);
    for (let i = 0; i < 3; i++) {
      const transformed = metric.map(row => row[0] * columns[i][0] + row[1] * columns[i][1] + row[2] * columns[i][2]);
      for (let j = i; j < 3; j++) {
        const result = transformed[0] * columns[j][0] + transformed[1] * columns[j][1] + transformed[2] * columns[j][2];
        if (Math.abs(result - metric[i][j]) > CELL_TOLERANCE * Math.sqrt(metric[i][i] * metric[j][j])) {
          throw Error('The unit-cell lengths or angles are incompatible with ' + group.symbol + '.');
        }
      }
    }
  }
  return volume;
}

export function parseSite(row) {
  const element = elementSymbol(row.element);
  if (!element) throw Error('Enter a chemical element from the list.');
  const xyz = ['x', 'y', 'z'].map(axis => fractionalNumber(row[axis]));
  if (xyz.some(value => !Number.isFinite(value))) throw Error('Enter x, y and z as decimals or fractions.');
  const occupancy = String(row.occupancy).trim() === '' ? 1 : fractionalNumber(row.occupancy);
  if (!Number.isFinite(occupancy) || occupancy < 0 || occupancy > 1) throw Error('Occupancy must be between 0 and 1.');
  const bIso = String(row.bIso).trim() === '' ? 0 : fractionalNumber(row.bIso);
  if (!Number.isFinite(bIso) || bIso < 0) throw Error('Biso must be zero or a positive number.');
  return {element, xyz: xyz.map(unit), occupancy, bIso};
}

function axisPhases(limit) {
  const cache = new Map();
  return coordinate => {
    if (cache.has(coordinate)) return cache.get(coordinate);
    const phases = new Float64Array(2 * (2 * limit + 1));
    for (let index = -limit; index <= limit; index++) {
      const phase = TWO_PI * index * coordinate;
      const offset = 2 * (index + limit);
      phases[offset] = Math.cos(phase);
      phases[offset + 1] = Math.sin(phase);
    }
    cache.set(coordinate, phases);
    return phases;
  };
}

export function prepareStructureFactor(structure, limits) {
  const group = spaceGroup(structure.group);
  const phases = limits.map(axisPhases);
  const groups = new Map();
  for (const site of structure.sites) {
    const {element, xyz, occupancy, bIso} = parseSite(site);
    if (occupancy === 0) continue;
    const key = element + '/' + bIso;
    if (!groups.has(key)) {
      groups.set(key, {coefficients: ATOMIC_FORM_FACTORS[element === 'D' ? 'H' : element], bIso, terms: []});
    }
    const {primitive, multiplicity} = orbit(group, xyz);
    // Sum over the primitive operations and then restore the true site multiplicity.
    // Repeated operations at special positions must not increase occupancy.
    const weight = occupancy * multiplicity / group.operations.length;
    const {terms} = groups.get(key);
    for (const {xyz: point, repeats} of primitive) {
      terms.push({x: phases[0](point[0]), y: phases[1](point[1]), z: phases[2](point[2]), weight: weight * repeats});
    }
  }
  if (groups.size === 0) throw Error('Add at least one occupied atom site.');
  const termsByFactor = [...groups.values()];
  const centerings = group.centering.slice(1);
  const [hMax, kMax, lMax] = limits;
  return (h, k, l, gSquared) => {
    for (const [tx, ty, tz] of centerings) {
      if ((h * tx + k * ty + l * tz) % DENOMINATOR !== 0) return 0;
    }
    const hi = 2 * (h + hMax);
    const ki = 2 * (k + kMax);
    const li = 2 * (l + lMax);
    const sSquared = gSquared / 4;
    let real = 0;
    let imaginary = 0;
    for (const {coefficients, bIso, terms} of termsByFactor) {
      let groupReal = 0;
      let groupImaginary = 0;
      for (const {x, y, z, weight} of terms) {
        const re = x[hi] * y[ki] - x[hi + 1] * y[ki + 1];
        const im = x[hi] * y[ki + 1] + x[hi + 1] * y[ki];
        groupReal += weight * (re * z[li] - im * z[li + 1]);
        groupImaginary += weight * (re * z[li + 1] + im * z[li]);
      }
      let formFactor = coefficients[8];
      for (let i = 0; i < 4; i++) formFactor += coefficients[i] * Math.exp(-coefficients[i + 4] * sSquared);
      if (bIso) formFactor *= Math.exp(-bIso * sSquared);
      real += formFactor * groupReal;
      imaginary += formFactor * groupImaginary;
    }
    return real * real + imaginary * imaginary;
  };
}
