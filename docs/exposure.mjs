export const FRAMES_PER_SECOND = 1000;
export const MAX_EXPOSURE_FRAMES = 1_000_000_000;

const secondsFormat = new Intl.NumberFormat('en-US', {maximumFractionDigits: 3});

export function formatExposure(frames) {
  return frames < FRAMES_PER_SECOND ? frames + ' ms' :
    secondsFormat.format(frames / FRAMES_PER_SECOND) + ' s';
}
