export const WAVELENGTH_ANGSTROM = 1.5421;
export const photonEnergy = wavelength => 12.39841984 / wavelength;
export const ENERGY_KEV = photonEnergy(WAVELENGTH_ANGSTROM);

// Cu characteristic lines from Hölzer et al. (1997), doi:10.1103/PhysRevA.56.4554.
export const XRAY_LINES = Object.freeze({
  effective: {id: 'effective', label: 'Kα (effective)', wavelength: WAVELENGTH_ANGSTROM},
  alpha1: {id: 'alpha1', label: 'Kα₁', wavelength: 1.54056},
  alpha2: {id: 'alpha2', label: 'Kα₂', wavelength: 1.54439},
  beta: {id: 'beta', label: 'Kβ', wavelength: 1.39222},
});

export function sourceSpectrum({alphaSpectrum = 'effective', includeBeta = false, betaRatio = 15}) {
  const primary = alphaSpectrum === 'alpha1' ? 'alpha1' : 'effective';
  const weights = alphaSpectrum === 'doublet' ? {alpha1: 2 / 3, alpha2: 1 / 3} :
    {[primary]: 1};
  if (includeBeta && betaRatio > 0) weights.beta = betaRatio / 100;
  const total = 1 + (weights.beta ?? 0);
  return Object.entries(weights).map(([id, weight]) => ({...XRAY_LINES[id], weight: weight / total}));
}

export function reflectionKey({hkl, line = 'effective'}) {
  return line + '/' + hkl.join(',');
}

export const SOURCES = Object.freeze({
  tube: {name: 'X-ray tube', photonsPerMs: 1531},
  pxs: {name: 'PXS', photonsPerMs: 220},
});
