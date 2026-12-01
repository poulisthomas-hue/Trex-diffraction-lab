// Optical depths are measured perpendicular to the parallel layers.
export function stackDepths(samples) {
  const layers = samples.map(({mu, thicknessMm}) => ({depth: mu * thicknessMm, before: 0, after: 0}));
  let sum = 0;
  for (const layer of layers) {
    layer.before = sum;
    sum += layer.depth;
  }
  sum = 0;
  for (let index = layers.length - 1; index >= 0; index--) {
    layers[index].after = sum;
    sum += layers[index].depth;
  }
  return layers;
}

export function exitTransmission(layer, cosine) {
  const depth = cosine < 0 ? layer.before : layer.after;
  return depth ? Math.exp(-depth / Math.abs(cosine)) : 1;
}

export function tallyExit(depths, absorbed, origin, cosine, photons) {
  const direction = cosine < 0 ? -1 : 1;
  for (let index = origin + direction; index >= 0 && index < depths.length && photons; index += direction) {
    if (!depths[index].depth) continue;
    const path = depths[index].depth / Math.abs(cosine);
    absorbed[index] -= photons * Math.expm1(-path);
    photons *= Math.exp(-path);
  }
  return photons;
}

export function layerGeometry(geometry, depthMm) {
  const center = [geometry.center[0], geometry.center[1], geometry.center[2] - depthMm];
  return {...geometry, center, distance: Math.hypot(...center),
    planeDistance: geometry.planeDistance - depthMm * geometry.normal[2]};
}
