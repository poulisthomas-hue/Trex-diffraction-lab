import {ENERGY_KEV, WAVELENGTH_ANGSTROM} from './xray-source.mjs';

export const DETECTOR = Object.freeze({
  width: 1030, height: 1614, pitch: 0.075, silicon: 0.320, wavelength: WAVELENGTH_ANGSTROM,
});
export const RAD = Math.PI / 180;
export const DEG = 1 / RAD;
export const CENTER_X = (DETECTOR.width - 1) / 2;
export const CENTER_Y = (DETECTOR.height - 1) / 2;

// Log interpolation of the NIST total mass attenuation coefficients at 8 and 10 keV.
const SI_ATTENUATION_PER_MM = 2.329 / 10 *
  64.68 * (33.89 / 64.68) ** (Math.log(ENERGY_KEV / 8) / Math.log(10 / 8));

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function eulerRotation(xDegrees, yDegrees, zDegrees) {
  const [x, y, z] = [xDegrees, yDegrees, zDegrees].map(angle => angle * RAD);
  const [sx, sy, sz] = [Math.sin(x), Math.sin(y), Math.sin(z)];
  const [cx, cy, cz] = [Math.cos(x), Math.cos(y), Math.cos(z)];
  return [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx],
  ];
}

export function detectorGeometry(settings) {
  const sine = Math.sin(settings.arm * RAD);
  const cosine = Math.cos(settings.arm * RAD);
  const center = [settings.distance * sine, 0, settings.distance * cosine];
  const tilt = eulerRotation(settings.detPitch ?? 0, settings.detYaw ?? 0, 0);
  const roll = (settings.detRoll ?? 0) * RAD;
  const rollCosine = Math.cos(roll);
  const rollSine = Math.sin(roll);
  const localAxis = index => {
    const [x, y, z] = tilt.map(row => row[index]);
    return [cosine * x + sine * z, y, -sine * x + cosine * z];
  };
  const faceRight = localAxis(0);
  const faceUp = localAxis(1);
  const right = faceRight.map((value, i) => value * rollCosine + faceUp[i] * rollSine);
  const up = faceUp.map((value, i) => value * rollCosine - faceRight[i] * rollSine);
  const normal = localAxis(2);
  return {
    distance: settings.distance, centerX: settings.centerX, centerY: settings.centerY,
    center, normal, right, up, planeDistance: dot(normal, center),
  };
}

export function projectRay(geometry, ray) {
  const incidence = dot(geometry.normal, ray);
  if (incidence <= 1e-9 || geometry.planeDistance <= 0) return null;
  const path = geometry.planeDistance / incidence;
  const delta = ray.map((component, index) => path * component - geometry.center[index]);
  return {
    col: geometry.centerX + dot(geometry.right, delta) / DETECTOR.pitch,
    row: geometry.centerY - dot(geometry.up, delta) / DETECTOR.pitch,
    incidence, path,
  };
}

export function angleAt(geometry, col, row) {
  const [x, y, z] = detectorPoint(geometry, col, row);
  return Math.atan2(Math.hypot(x, y), z);
}

function detectorPoint(geometry, col, row) {
  const u = (col - geometry.centerX) * DETECTOR.pitch;
  const v = (geometry.centerY - row) * DETECTOR.pitch;
  return geometry.center.map((coordinate, i) => coordinate + u * geometry.right[i] + v * geometry.up[i]);
}

export function detectorEdges(geometry) {
  const [, , left] = detectorPoint(geometry, -0.5, CENTER_Y);
  const [, , right] = detectorPoint(geometry, DETECTOR.width - 0.5, CENTER_Y);
  const faceAngle = Math.acos(clamp(geometry.normal[2], -1, 1)) * DEG;
  return {left, right, faceAngle};
}

export function ringAxisRatio(geometry, angle) {
  const normalTilt = Math.hypot(geometry.normal[0], geometry.normal[1]);
  if (normalTilt < 1e-12) return 1;
  const eccentricity = normalTilt / Math.abs(Math.cos(angle));
  return eccentricity < 1 ? 1 / Math.sqrt(1 - eccentricity ** 2) : Infinity;
}

export function pixelIndex(col, row) {
  const x = Math.round(col);
  const y = Math.round(row);
  return x >= 0 && x < DETECTOR.width && y >= 0 && y < DETECTOR.height ? y * DETECTOR.width + x : -1;
}

export function detectorEfficiency(incidence) {
  return -Math.expm1(-SI_ATTENUATION_PER_MM * DETECTOR.silicon / incidence);
}

export function axisRotation(axis, degrees) {
  const sine = Math.sin(degrees * RAD);
  const cosine = Math.cos(degrees * RAD);
  return vector => {
    const twist = cross(axis, vector);
    const parallel = dot(axis, vector) * (1 - cosine);
    return vector.map((value, i) => value * cosine + twist[i] * sine + axis[i] * parallel);
  };
}
