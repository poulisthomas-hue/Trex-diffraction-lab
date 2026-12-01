// Common gap pixels in the three TREX JUNGFRAU mask v2 daily maps.
// Rows and columns are zero-based. The stripe endpoints are inclusive.
const gapRows = [[0, 0], [255, 258], [513, 550], [805, 808], [1063, 1100], [1355, 1358], [1613, 1613]];
const gapColumns = [0, 255, 256, 257, 258, 513, 514, 515, 516, 771, 772, 773, 774, 1029];
const persistentMissingPixels = [
  5179, 14434, 33649, 35256, 40014, 61269, 87184, 92188, 115940, 122507,
  131131, 156926, 163193, 185163, 186561, 215714, 244797, 244798, 245827, 245828,
  246278, 252116, 260597, 262308, 271924, 272947, 282118, 282679, 286553, 300137,
  301468, 328863, 409387, 415445, 442500, 463018, 475251, 498592, 525407, 603469,
  644995, 670832, 704543, 713788, 743766, 759255, 767150, 808136, 844354, 892741,
  896341, 910842, 924717, 928963, 957991, 976722, 1000189, 1027298, 1083402, 1141097,
  1159230, 1163175, 1181975, 1184502, 1189332, 1221888, 1230132, 1243524, 1245837, 1253769,
  1254800, 1257959, 1484497, 1498026, 1501538, 1531546, 1550146, 1603172,
];

export function trexMask(width, height) {
  const mask = new Uint8Array(width * height);
  for (const [first, last] of gapRows) {
    mask.fill(1, first * width, (last + 1) * width);
  }
  for (let row = 0; row < height; row++) {
    for (const column of gapColumns) mask[row * width + column] = 1;
  }
  for (const index of persistentMissingPixels) mask[index] = 1;
  return mask;
}
