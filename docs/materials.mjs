import {cellFrom} from './crystal-structure.mjs';

function site(label, element, x, y, z, occupancy = 1, bIso = 0) {
  return {label, element, x, y, z, occupancy, bIso};
}

const origin = element => site(element + '1', element, 0, 0, 0);
const cubic = a => [a, a, a, 90, 90, 90];
const tetragonal = (a, c) => [a, a, c, 90, 90, 90];
const hexagonal = (a, c) => [a, a, c, 90, 90, 120];

function material(name, label, group, cell, sites, reference) {
  return {name, label, group, cell: cellFrom(cell), sites, reference};
}

export const MATERIALS = Object.freeze({
  lab6: material('LaB₆', 'LaB₆ · Lanthanum hexaboride', 'P m -3 m', cubic(4.156826),
    [origin('La'), site('B1', 'B', 0.2001, '1/2', '1/2')],
    ['NIST SRM 660c', 'https://tsapps.nist.gov/srmext/certificates/660c.pdf']),
  silicon: material('Si', 'Si · Silicon', 'F d -3 m:1', cubic(5.43102), [origin('Si')]),
  nacl: material('NaCl', 'NaCl · Rock salt', 'F m -3 m', cubic(5.6402),
    [origin('Cl'), site('Na1', 'Na', '1/2', '1/2', '1/2')]),
  germanium: material('Ge', 'Ge · Germanium', 'F d -3 m:1', cubic(5.6579), [origin('Ge')]),
  diamond: material('Diamond', 'C · Diamond', 'F d -3 m:1', cubic(3.5668), [origin('C')]),
  graphite: material('Graphite', 'C · Graphite (2H)', 'P 63/m m c', hexagonal(2.461, 6.707),
    [site('C1', 'C', 0, 0, '1/4'), site('C2', 'C', '1/3', '2/3', '1/4')]),
  aluminum: material('Al', 'Al · Aluminium', 'F m -3 m', cubic(4.0495), [origin('Al')]),
  copper: material('Cu', 'Cu · Copper', 'F m -3 m', cubic(3.6149), [origin('Cu')]),
  iron: material('α-Fe', 'α-Fe · Iron', 'I m -3 m', cubic(2.8665), [origin('Fe')]),
  tungsten: material('W', 'W · Tungsten', 'I m -3 m', cubic(3.1652), [origin('W')]),
  magnesium: material('Mg', 'Mg · Magnesium', 'P 63/m m c', hexagonal(3.2094, 5.2108),
    [site('Mg1', 'Mg', '1/3', '2/3', '1/4')]),
  mgo: material('MgO', 'MgO · Periclase', 'F m -3 m', cubic(4.212),
    [origin('Mg'), site('O1', 'O', '1/2', '1/2', '1/2')]),
  caf2: material('CaF₂', 'CaF₂ · Fluorite', 'F m -3 m', cubic(5.4631),
    [origin('Ca'), site('F1', 'F', '1/4', '1/4', '1/4')]),
  zno: material('ZnO', 'ZnO · Wurtzite', 'P 63 m c', hexagonal(3.2495, 5.2069),
    [site('Zn1', 'Zn', '1/3', '2/3', 0), site('O1', 'O', '1/3', '2/3', 0.3819)]),
  corundum: material('α-Al₂O₃', 'α-Al₂O₃ · Corundum', 'R -3 c:H', hexagonal(4.7589, 12.991),
    [site('Al1', 'Al', 0, 0, 0.352), site('O1', 'O', 0.306, 0, '1/4')],
    ['Newnham and de Haan · COD 9008081', 'https://www.crystallography.net/cod/9008081.html']),
  quartz: material('α-Quartz', 'SiO₂ · α-Quartz', 'P 32 2 1', hexagonal(4.9137, 5.4047),
    [site('Si1', 'Si', 0.4697, 0, '1/6'), site('O1', 'O', 0.4133, 0.2672, 0.1188 + 1 / 6)],
    ['Kihara · 298 K (z shifted by 1/6)', 'https://larixite.seescience.org/cifs/6362']),
  rutile: material('TiO₂ rutile', 'TiO₂ · Rutile', 'P 42/m n m', tetragonal(4.5937, 2.9587),
    [origin('Ti'), site('O1', 'O', 0.3047, 0.3047, 0)],
    ['Howard, Sabine and Dickson · Rutile and anatase', 'https://doi.org/10.1107/S010876819100335X']),
  anatase: material('TiO₂ anatase', 'TiO₂ · Anatase', 'I 41/a m d:1', tetragonal(3.7845, 9.5143),
    [origin('Ti'), site('O1', 'O', 0, 0, 0.20806)],
    ['Howard, Sabine and Dickson · COD 9015929', 'https://www.crystallography.net/cod/9015929.html']),
  batio3: material('BaTiO₃', 'BaTiO₃ · Barium titanate (tetragonal)', 'P 4 m m', tetragonal(3.9946, 4.0338),
    [site('Ba1', 'Ba', 0, 0, 0, 1, 0.3553), site('Ti1', 'Ti', '1/2', '1/2', 0.488, 1, 0.1737),
      site('O1', 'O', '1/2', '1/2', -0.01, 1, 0.3348), site('O2', 'O', '1/2', 0, 0.529, 1, 0.3348)],
    ['IUCr · BaTiO₃ at 295 K', 'https://doi.org/10.1107/S1600576714007584']),
  kdp: material('KDP', 'KH₂PO₄ · KDP (tetragonal)', 'I -4 2 d', tetragonal(7.4264, 6.931),
    [origin('K'), site('P1', 'P', 0, 0, '1/2'), site('O1', 'O', 0.91717, 0.64933, 0.87675),
      site('H1', 'H', 0.77287, 0.64867, 0.87266, '1/2')],
    ['AFLOW · Tetragonal KDP', 'https://aflow.org/p/A4BC4D_tI40_122_e_b_e_a-001/']),
});

export const MATERIAL_CATEGORIES = {
  'Standards and salts': ['lab6', 'silicon', 'nacl', 'mgo', 'caf2'],
  'Elements': ['germanium', 'diamond', 'graphite', 'aluminum', 'copper', 'iron', 'tungsten', 'magnesium'],
  'Oxides and minerals': ['zno', 'corundum', 'quartz', 'rutile', 'anatase'],
  'Functional crystals': ['batio3', 'kdp'],
};

export const EMPTY_STRUCTURE = Object.freeze({
  group: 'P 1',
  cell: cellFrom(cubic(4.5)),
  sites: [],
});


export function selectedStructure(settings) {
  const structure = settings.material === 'custom' ? settings.structure : MATERIALS[settings.material];
  if (!structure) throw Error('Choose a material or enter a custom structure.');
  return structure;
}
