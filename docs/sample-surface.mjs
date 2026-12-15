import {DEG, RAD, clamp, detectorPoint} from './geometry.mjs';

const TRANSMISSION = Object.freeze({grazing: false, incidence: 1, normalY: 0});

export function sampleSurface(settings) {
  if (settings.geometryMode !== 'grazing') return TRANSMISSION;
  const {grazingAngle} = settings;
  if (!Number.isFinite(grazingAngle) || grazingAngle < 0 || grazingAngle > 90) {
    throw Error('Enter an incidence angle from 0° to 90° measured from the surface.');
  }
  const angle = grazingAngle * RAD;
  // The inward normal lies in the vertical plane containing the incident beam (+Z).
  return {grazing: true, incidence: Math.sin(angle), normalY: -Math.cos(angle)};
}

export function surfaceCosine({normalY, incidence} = TRANSMISSION, y, z) {
  return normalY * y + incidence * z;
}

export function sampleExitAngleAt(geometry, col, row) {
  const [x, y, z] = detectorPoint(geometry, col, row);
  const projection = surfaceCosine(geometry.surface, y, z) / Math.hypot(x, y, z);
  return Math.asin(clamp(-projection, -1, 1)) * DEG;
}
