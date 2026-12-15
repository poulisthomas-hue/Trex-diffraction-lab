import {DETECTOR, DEG, RAD} from './geometry.mjs';

export const FWHM_TO_SIGMA = 1 / Math.sqrt(8 * Math.log(2));

function sizeBreadth(settings) {
  return settings.domainSize ?
    Math.min(Math.PI, 0.9 * (settings.wavelength ?? DETECTOR.wavelength) / 10 / settings.domainSize) : 0;
}

function strainBreadth(settings) {
  return 4 * (settings.microstrain ?? 0) / 100;
}

export function radialBaseline(settings) {
  const divergence = (settings.divergence ?? 0) * RAD;
  if (settings.mode === 'single') return divergence;
  const pixel = DETECTOR.pitch / (Math.sqrt(12) * settings.distance) / FWHM_TO_SIGMA;
  return Math.hypot(settings.powderWidth * RAD, divergence, pixel);
}

export function cagliotiParameters(settings) {
  const size = sizeBreadth(settings) * DEG;
  const strain = strainBreadth(settings) * DEG;
  const baseline = radialBaseline(settings) * DEG;
  // Under Gaussian addition, sec²θ = 1 + tan²θ puts the Scherrer term into U and W.
  return {u: size ** 2 + strain ** 2, v: 0, w: baseline ** 2 + size ** 2};
}

export function cagliotiWidth({u, v, w}, twoTheta) {
  const tangent = Math.tan(twoTheta / 2);
  return Math.sqrt((u * tangent + v) * tangent + w);
}

export function sampleWidths(settings, angle) {
  const theta = angle / 2;
  const size = sizeBreadth(settings);
  const cosTheta = Math.max(1e-7, Math.cos(theta));
  // The approximate formulas diverge at backscatter. There is only a half-sphere of 2θ.
  return {
    size,
    radialSize: Math.min(Math.PI, size / cosTheta),
    radialStrain: Math.min(Math.PI, strainBreadth(settings) * Math.sin(theta) / cosTheta),
    divergence: (settings.divergence ?? 0) * RAD,
  };
}
