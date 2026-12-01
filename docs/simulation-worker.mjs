import {activeMask, alignVisibleSpot, prepareRocking, rockingCurve, simulate, simulateRockingFrame} from './physics.mjs';

let mask = activeMask();
let scan = null;
self.onmessage = ({data}) => {
  const {id, type, settings} = data;
  try {
    if (type === 'mask') {
      mask = activeMask(data.extraMask);
      return;
    }
    if (type === 'align') {
      self.postMessage({id, type, alignment: alignVisibleSpot(settings, mask)});
      return;
    }
    if (type === 'rocking') {
      scan = prepareRocking(settings, data.options);
      self.postMessage({id, type, curve: rockingCurve(scan, mask)});
      return;
    }
    const result = type === 'rock-frame' ? simulateRockingFrame(scan, mask, data.offset) : simulate(settings, mask);
    self.postMessage({id, type, result}, [result.frame.buffer]);
  } catch (error) {
    self.postMessage({id, type, error: error.message});
  }
};
