import {DETECTOR, DEG} from './geometry.mjs';
import {detectorViewPixel, logRangeForBackground, paintFrame} from './render.mjs';
import {reflectionText} from './reflection-view.mjs';
import {reflectionKey} from './xray-source.mjs';

const $ = id => document.getElementById(id);
const angleFormat = new Intl.NumberFormat('en-US', {maximumFractionDigits: 3});
const signalFormat = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 3});
const degrees = value => angleFormat.format(Math.abs(value) < 0.0005 ? 0 : value).replace('-', '−') + '°';
const photons = value => value > 0 && (value < 0.01 || value >= 1e5) ? value.toExponential(2) : signalFormat.format(value);
const LEFT = 55;
const RIGHT = 16;

function measurePeak(points) {
  let index = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i].intensity > points[index].intensity) index = i;
  }
  const peak = points[index];
  if (!peak.intensity) return null;
  const half = peak.intensity / 2;
  const crossing = (from, to) => from.offset + (to.offset - from.offset) *
    (half - from.intensity) / (to.intensity - from.intensity);
  let left = index;
  let right = index;
  while (left > 0 && points[left - 1].intensity >= half) left--;
  while (right < points.length - 1 && points[right + 1].intensity >= half) right++;
  const fwhm = left > 0 && right < points.length - 1 ?
    crossing(points[right], points[right + 1]) - crossing(points[left], points[left - 1]) : null;
  return {peak, fwhm};
}

function drawCurve(canvas, points, index) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const pixelRatio = Math.min(2, window.devicePixelRatio);
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  const ctx = canvas.getContext('2d');
  ctx.scale(pixelRatio, pixelRatio);
  if (!points.length) return;
  const top = 13;
  const bottom = height - 45;
  const plotWidth = width - LEFT - RIGHT;
  const peak = measurePeak(points)?.peak.intensity ?? 1;
  const magnitude = 10 ** Math.floor(Math.log10(peak / 3));
  const unit = Math.ceil(peak / (3 * magnitude)) * magnitude;
  const x = i => LEFT + i * plotWidth / (points.length - 1);
  const y = intensity => bottom - (bottom - top) * intensity / (3 * unit);

  ctx.font = '12px system-ui, sans-serif';
  ctx.fillStyle = '#53675f';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.strokeStyle = '#e0e9e4';
  for (let i = 0; i <= 3; i++) {
    const intensity = i * unit;
    const line = y(intensity);
    ctx.beginPath();
    ctx.moveTo(LEFT, line);
    ctx.lineTo(width - RIGHT, line);
    ctx.stroke();
    ctx.fillText(photons(intensity), LEFT - 8, line);
  }
  ctx.textAlign = 'center';
  const marks = width > 410 ? 4 : 2;
  for (let tick = 0; tick <= marks; tick++) {
    const i = tick * (points.length - 1) / marks;
    const pos = x(i);
    ctx.beginPath();
    ctx.moveTo(pos, top);
    ctx.lineTo(pos, bottom + 5);
    ctx.stroke();
    ctx.fillText(degrees(points[i].offset), pos, bottom + 16);
  }
  ctx.fillText('Rocking offset (°)', LEFT + plotWidth / 2, bottom + 36);

  ctx.beginPath();
  ctx.moveTo(x(0), bottom);
  for (let i = 0; i < points.length; i++) ctx.lineTo(x(i), y(points[i].intensity));
  ctx.lineTo(x(points.length - 1), bottom);
  ctx.closePath();
  ctx.fillStyle = '#dcefe6';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(x(0), y(points[0].intensity));
  for (let i = 1; i < points.length; i++) ctx.lineTo(x(i), y(points[i].intensity));
  ctx.strokeStyle = '#147860';
  ctx.lineWidth = 2.25;
  ctx.lineJoin = 'round';
  ctx.stroke();

  const cursorX = x(index);
  const cursorY = y(points[index].intensity);
  ctx.beginPath();
  ctx.setLineDash([4, 3]);
  ctx.moveTo(cursorX, top);
  ctx.lineTo(cursorX, bottom);
  ctx.strokeStyle = '#98712c';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(cursorX, cursorY, 4.4, 0, 2 * Math.PI);
  ctx.fillStyle = '#b68025';
  ctx.fill();
  ctx.strokeStyle = 'white';
  ctx.lineWidth = 1.25;
  ctx.stroke();
}

export function setupRocking() {
  const dialog = $('rock-dialog');
  const chart = $('rock-chart');
  const preview = $('rock-frame');
  const reflection = $('rock-reflection');
  const axis = $('rock-axis');
  const range = $('rock-range');
  const status = $('rock-status');
  const cursor = $('rock-cursor');
  const marker = $('rock-marker');
  const caption = $('rock-frame-caption');
  const context = preview.getContext('2d', {alpha: false});
  const image = context.createImageData(DETECTOR.width, DETECTOR.height);
  let worker;
  let base;
  let points = [];
  let scale = 0;
  let serial = 0;
  let scanRequest = 0;
  let frameRequest;
  let timer;

  function drawPreview(frame) {
    const logRange = logRangeForBackground(scale, frame.background.peak);
    paintFrame(image, frame.frame, base.mask, scale, 'log', logRange, base.rotated);
    context.putImageData(image, 0, 0);
    const spot = frame.reflections.find(item => reflectionKey(item) === reflection.value);
    marker.hidden = !spot;
    if (spot) {
      const point = detectorViewPixel(spot.col, spot.row, base.rotated);
      marker.style.left = 100 * (point.col + 0.5) / DETECTOR.width + '%';
      marker.style.top = 100 * (point.row + 0.5) / DETECTOR.height + '%';
      marker.dataset.masked = String(spot.inGap);
    }
    const detail = !spot ? 'Selected spot is outside the frame or Bragg acceptance.' :
      spot.inGap ? 'Selected spot is masked.' : 'Marker shows the selected spot.';
    const background = frame.background.recorded > 0 ? ' · Source background included' : '';
    caption.textContent = 'Fixed log scale' + background + ' · ' + detail;
  }

  function redraw() {
    drawCurve(chart, points, cursor.valueAsNumber);
  }

  function requestFrame() {
    if (!points.length || frameRequest) return;
    const index = cursor.valueAsNumber;
    frameRequest = {id: ++serial, index};
    worker.postMessage({id: frameRequest.id, type: 'rock-frame', offset: points[index].offset});
  }

  function updateAngle() {
    const point = points[cursor.valueAsNumber];
    if (!point) return;
    const angle = degrees(point.offset);
    $('rock-angle').textContent = angle;
    cursor.setAttribute('aria-valuetext', angle);
    $('rock-at-angle').textContent = photons(point.intensity) + ' expected photons at ' + angle + '.';
    redraw();
    requestFrame();
  }

  function startScan() {
    clearTimeout(timer);
    scanRequest = ++serial;
    frameRequest = null;
    points = [];
    cursor.value = String(Number(cursor.max) / 2);
    cursor.disabled = true;
    $('rock-peak').textContent = '—';
    $('rock-fwhm').textContent = '—';
    $('rock-angle').textContent = '0°';
    $('rock-at-angle').textContent = 'Drag the slider to see the matching detector frame.';
    chart.setAttribute('aria-label', 'Expected spot photons versus rocking angle');
    redraw();
    scale = Math.max(base.result.braggPeak, 2 * base.result.background.peak);
    drawPreview(base.result);
    const valid = range.validity.valid;
    range.setAttribute('aria-invalid', String(!valid));
    status.dataset.error = String(!valid);
    status.textContent = valid ? 'Calculating the scan' : 'Enter a half-range from 0.05° to 20°.';
    if (!valid) return;
    const [line, hkl] = reflection.value.split('/');
    const options = {line, hkl: hkl.split(',').map(Number), axis: axis.value, range: range.valueAsNumber};
    worker.postMessage({id: scanRequest, type: 'rocking', settings: base.settings, options});
  }

  function acceptResponse({data}) {
    if (data.type === 'rocking' && data.id === scanRequest) {
      status.dataset.error = String(Boolean(data.error));
      if (data.error) {
        status.textContent = data.error;
        return;
      }
      points = data.curve.points;
      cursor.max = String(points.length - 1);
      cursor.value = String((points.length - 1) / 2);
      scale = Math.max(base.result.braggPeak, data.curve.maxPixel, 2 * base.result.background.peak);
      const result = measurePeak(points);
      const width = result?.fwhm != null ? degrees(result.fwhm) : '—';
      const peakAngle = result ? degrees(result.peak.offset) : '—';
      $('rock-peak').textContent = peakAngle;
      $('rock-fwhm').textContent = width;
      status.textContent = !result ? 'No signal from this spot on active pixels in this scan.' :
        result.fwhm == null ? 'The scan does not capture both half-height crossings.' : 'Peak signal ' + photons(result.peak.intensity) + ' photons';
      chart.setAttribute('aria-label', status.textContent + (result ? ' at ' + peakAngle + '. Rocking FWHM ' + width : ''));
      cursor.disabled = false;
      updateAngle();
    } else if (data.type === 'rock-frame' && frameRequest?.id === data.id) {
      const {index} = frameRequest;
      frameRequest = null;
      if (index !== cursor.valueAsNumber) requestFrame();
      else if (data.error) caption.textContent = data.error;
      else drawPreview(data.result);
    }
  }

  reflection.addEventListener('change', startScan);
  axis.addEventListener('change', startScan);
  range.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(startScan, 180);
  });
  cursor.addEventListener('input', updateAngle);
  chart.addEventListener('click', event => {
    if (!points.length) return;
    const fraction = (event.clientX - chart.getBoundingClientRect().left - LEFT) / (chart.clientWidth - LEFT - RIGHT);
    cursor.value = String(Math.round(fraction * (points.length - 1)));
    updateAngle();
  });
  new ResizeObserver(redraw).observe(chart);
  dialog.addEventListener('close', () => {
    clearTimeout(timer);
    worker.terminate();
    worker = null;
    base = null;
    points = [];
  });

  return (settings, result, mask, name, rotated) => {
    base = {settings, result, mask, rotated};
    $('rock-sample').textContent = name;
    const spots = [...result.reflections].sort((a, b) => b.recorded - a.recorded);
    reflection.replaceChildren(...spots.map(spot => {
      const option = document.createElement('option');
      option.value = reflectionKey(spot);
      option.textContent = reflectionText(spot) + ' · ' + (spot.angle * DEG).toFixed(2) + '°' + (spot.inGap ? ' · Masked' : '');
      return option;
    }));
    worker = new Worker(new URL('./simulation-worker.mjs', import.meta.url), {type: 'module'});
    worker.onmessage = acceptResponse;
    worker.onerror = () => {
      status.dataset.error = 'true';
      status.textContent = 'The scan could not run. Close and reopen the rocking curve to try again.';
      cursor.disabled = true;
    };
    worker.postMessage({type: 'mask', extraMask: mask});
    dialog.showModal();
    startScan();
  };
}
