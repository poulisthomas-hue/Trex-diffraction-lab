export const WAVELENGTH_ANGSTROM = 1.5421;
export const ENERGY_KEV = 12.39841984 / WAVELENGTH_ANGSTROM;

export const SOURCES = Object.freeze({
  tube: {name: 'X-ray tube', photonsPerMs: 1531},
  pxs: {name: 'PXS', photonsPerMs: 220},
});
