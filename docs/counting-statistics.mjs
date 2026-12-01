export const FALSE_POSITIVE_LIMIT = 0.0013498980316300945;
const LARGE_MEAN = 100_000;
const NORMAL_DENSITY = 1 / Math.sqrt(2 * Math.PI);

const factorialLogs = [0];
for (let i = 1; i < 40; i++) factorialLogs.push(factorialLogs[i - 1] + Math.log(i));

export function poissonLogMass(n, mean, logMean) {
  if (n < factorialLogs.length) return -mean + n * logMean - factorialLogs[n];
  const inv = 1 / n;
  const difference = n - mean;
  const logRatio = Math.abs(difference) < mean / 2 ? Math.log1p(difference / mean) : Math.log(n) - logMean;
  // Use the deviance form to avoid subtracting large factorial and intensity terms.
  const deviance = n * logRatio - difference;
  return -deviance - 0.5 * Math.log(n) - Math.log(2 * Math.PI) / 2 - inv / 12 + inv ** 3 / 360;
}

function normalPoissonTail(offset, mean) {
  const deviation = Math.sqrt(mean);
  const z = offset / deviation;
  if (z > 10) return 0;
  if (z < -10) return 1;
  // Normal tail approximation with the leading Poisson skewness correction.
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const density = NORMAL_DENSITY * Math.exp(-z * z / 2);
  const tail = density * t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const normalTail = z < 0 ? 1 - tail : tail;
  return Math.max(0, Math.min(1, normalTail + density * (z * z - 1) / (6 * deviation)));
}

function poissonUpperTail(count, mean) {
  if (mean === 0) return 0;
  if (count === 1) return -Math.expm1(-mean);
  if (mean >= LARGE_MEAN) return normalPoissonTail(count - 0.5 - mean, mean);
  if (count > mean) {
    let mass = Math.exp(poissonLogMass(count, mean, Math.log(mean)));
    let tail = mass;
    for (let k = count + 1; mass > tail * 1e-15; k++) {
      mass *= mean / k;
      tail += mass;
    }
    return Math.min(1, tail);
  }
  let mass = Math.exp(poissonLogMass(count - 1, mean, Math.log(mean)));
  let lower = mass;
  for (let k = count - 1; k > 0 && mass > lower * 1e-15; k--) {
    mass *= k / mean;
    lower += mass;
  }
  return Math.max(0, 1 - lower);
}

function detectionThreshold(background) {
  let below = 0;
  let above = Math.ceil(background + 5 * Math.sqrt(background) + 10);
  while (above - below > 1) {
    const count = Math.floor((below + above) / 2);
    if (poissonUpperTail(count, background) <= FALSE_POSITIVE_LIMIT) above = count;
    else below = count;
  }
  return above;
}

export function poissonDetectionProbability(signal, background) {
  if (!(signal > 0)) return 0;
  const total = signal + background;
  if (background >= LARGE_MEAN) {
    // The one-sided 3σ critical count, with a first-order skewness correction.
    const criticalExcess = 3 * Math.sqrt(background) + (3 ** 2 - 1) / 6;
    return normalPoissonTail(criticalExcess - signal, total);
  }
  return poissonUpperTail(detectionThreshold(background), total);
}
