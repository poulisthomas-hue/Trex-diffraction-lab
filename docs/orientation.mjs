import {DEG, RAD} from './geometry.mjs';

// The vertical lab Y axis is shared by the detector arm and the outer cradle.
// At zero omega the chi rotation is about the beam, lab +Z.
export function cradleRotation(omega, chi, phi) {
  const [a, b, c] = [omega * RAD, chi * RAD, phi * RAD];
  const [sa, sb, sc] = [Math.sin(a), Math.sin(b), Math.sin(c)];
  const [ca, cb, cc] = [Math.cos(a), Math.cos(b), Math.cos(c)];
  return [
    [ca * cb * cc - sa * sc, -ca * sb, ca * cb * sc + sa * cc],
    [sb * cc, cb, sb * sc],
    [-sa * cb * cc - ca * sc, sa * sb, -sa * cb * sc + ca * cc],
  ];
}

export function cradleAngles(matrix) {
  const [first, second, third] = matrix;
  const transverse = Math.hypot(first[1], third[1]);
  if (transverse < 1e-10) {
    return {omega: Math.atan2(first[2], third[2]) * DEG, chi: second[1] < 0 ? 180 : 0, phi: 0};
  }
  return {
    omega: Math.atan2(third[1], -first[1]) * DEG,
    chi: Math.atan2(transverse, second[1]) * DEG,
    phi: Math.atan2(second[2], second[0]) * DEG,
  };
}

export function cartesianAngles(matrix) {
  const [first, second, third] = matrix;
  const transverse = Math.hypot(first[0], second[0]);
  if (transverse < 1e-10) {
    return {rx: 0, ry: Math.sign(-third[0]) * 90, rz: Math.atan2(-first[1], second[1]) * DEG};
  }
  return {
    rx: Math.atan2(third[1], third[2]) * DEG,
    ry: Math.atan2(-third[0], transverse) * DEG,
    rz: Math.atan2(second[0], first[0]) * DEG,
  };
}
