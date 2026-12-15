import {WAVELENGTH_ANGSTROM, photonEnergy} from './xray-source.mjs';

// NIST total mass attenuation coefficients at 8 and 10 keV (cm²/g).
// Gas densities in g/cm³ at 20 °C and 1 atm.
const MEDIA = {
  air: {density: 0.001204, low: 9.921, high: 5.120},
  helium: {density: 0.0001664, low: 0.2933, high: 0.2476},
  silicon: {density: 2.329, low: 64.68, high: 33.89},
};

function linearCoefficient({density, low, high}, wavelength) {
  const energyFraction = Math.log(photonEnergy(wavelength) / 8) / Math.log(10 / 8);
  return density / 10 * low * (high / low) ** energyFraction;
}

export function photonResponse(wavelength = WAVELENGTH_ANGSTROM, gas = 'vacuum') {
  const medium = MEDIA[gas];
  return {
    gasMu: medium ? linearCoefficient(medium, wavelength) : 0,
    siliconMu: linearCoefficient(MEDIA.silicon, wavelength),
  };
}

export function gasTransmission(geometry, path, cosine = 1) {
  if (!geometry.gasMu) return 1;
  const surfaceDepth = cosine < 0 ? geometry.frontDepth : geometry.rearDepth;
  const interior = surfaceDepth ? surfaceDepth / Math.max(1e-12, Math.abs(cosine)) : 0;
  return Math.exp(-geometry.gasMu * Math.max(0, path - interior));
}
