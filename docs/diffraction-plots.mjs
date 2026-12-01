import {DEG, RAD} from './geometry.mjs';
import {cagliotiWidth} from './line-width.mjs';

const palette = {ink: '#526460', grid: '#dfe9e5', green: '#147860', amber: '#a2661f', slate: '#58737e'};
const digits = new Intl.NumberFormat('en-US', {maximumSignificantDigits: 3});
const widthLabel = value => value && value < 0.001 ? value.toExponential(1) : digits.format(value);

function surface(canvas) {
  const {clientWidth: width, clientHeight: height} = canvas;
  if (!width || !height) return null;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  return {width, height, ctx};
}

function line(ctx, x, y, u, v) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(u, v);
  ctx.stroke();
}

export function drawCaglioti(canvas, coefficients, limit, reflections, selected) {
  const view = surface(canvas);
  if (!view) return;
  const {width, height, ctx} = view;
  const left = 56;
  const right = width - 17;
  const top = 16;
  const bottom = height - 41;
  const widthAt = degrees => cagliotiWidth(coefficients, degrees * RAD);
  const extent = reflections.reduce((max, r) => Math.max(max, r.radialFwhm ?? r.fwhm),
    Math.max(0.02, widthAt(Math.min(limit, 170))));
  const magnitude = 10 ** Math.floor(Math.log10(extent / 4));
  const step = Math.ceil(extent / (4 * magnitude)) * magnitude;
  const x = angle => left + angle / limit * (right - left);
  const y = fwhm => bottom - fwhm / (4 * step) * (bottom - top);

  ctx.font = '12px system-ui, sans-serif';
  ctx.fillStyle = palette.ink;
  ctx.strokeStyle = palette.grid;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const value = i * step;
    line(ctx, left, y(value), right, y(value));
    ctx.fillText(widthLabel(value), left - 7, y(value));
  }
  ctx.textAlign = 'center';
  const ticks = width >= 450 ? 4 : 3;
  for (let i = 0; i <= ticks; i++) {
    const angle = i * limit / ticks;
    line(ctx, x(angle), top, x(angle), bottom);
    ctx.fillText(String(Math.round(angle * 10) / 10), x(angle), bottom + 12);
  }
  ctx.fillText('Scattering angle 2θ (°)', (left + right) / 2, height - 8);
  ctx.save();
  ctx.translate(10, (top + bottom) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('Radial FWHM (°)', 0, 0);
  ctx.restore();

  // Clip the mathematical extrapolation at the top of the plotting area.
  const curveY = angle => Math.max(top - 6, y(widthAt(angle)));
  ctx.save();
  ctx.beginPath();
  ctx.rect(left - 4, top - 1, right - left + 8, bottom - top + 6);
  ctx.clip();
  ctx.beginPath();
  ctx.moveTo(left, bottom);
  for (let i = 0; i <= 192; i++) {
    const angle = i * limit / 192;
    ctx.lineTo(x(angle), curveY(angle));
  }
  ctx.lineTo(right, bottom);
  ctx.closePath();
  ctx.fillStyle = '#dcefe6';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(left, curveY(0));
  for (let i = 1; i <= 192; i++) {
    const angle = i * limit / 192;
    ctx.lineTo(x(angle), curveY(angle));
  }
  ctx.lineWidth = 2;
  ctx.strokeStyle = palette.green;
  ctx.stroke();

  ctx.beginPath();
  for (const r of reflections) {
    const px = x(r.angle * DEG);
    const py = y(r.radialFwhm ?? r.fwhm);
    ctx.moveTo(px + 2.7, py);
    ctx.arc(px, py, 2.7, 0, Math.PI * 2);
  }
  ctx.fillStyle = palette.green;
  ctx.fill();
  if (selected) {
    const px = x(selected.angle * DEG);
    const py = y(selected.radialFwhm ?? selected.fwhm);
    ctx.strokeStyle = palette.amber;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    line(ctx, px, top, px, bottom);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fillStyle = palette.amber;
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }
  ctx.restore();
}

function arrow(ctx, x, y, angle, length, color) {
  const [u, v] = [Math.cos(angle), Math.sin(angle)];
  const [tipX, tipY] = [x + u * length, y + v * length];
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = color;
  line(ctx, x, y, tipX - 2 * u, tipY - 2 * v);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX - 9 * u + 4.5 * v, tipY - 9 * v - 4.5 * u);
  ctx.lineTo(tipX - 9 * u - 4.5 * v, tipY - 9 * v + 4.5 * u);
  ctx.closePath();
  ctx.fill();
}

export function drawIncidence(canvas, plane, illustrated) {
  const view = surface(canvas);
  if (!view) return;
  const {ctx, width, height} = view;
  const x = width * 0.49;
  const y = height * 0.55;
  const incident = plane.incidenceAngle;
  const bragg = plane.angle;
  const halfLength = Math.min(width * 0.33, 108);
  const spacing = Math.min(14, height * 0.068);

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-incident);
  ctx.fillStyle = '#e9efef';
  ctx.fillRect(-halfLength, -2.6 * spacing, 2 * halfLength, 5.2 * spacing);
  for (let i = -2; i <= 2; i++) {
    ctx.strokeStyle = i ? '#9aafb5' : palette.slate;
    ctx.lineWidth = i ? 1 : 2;
    line(ctx, -halfLength, i * spacing, halfLength, i * spacing);
  }
  ctx.restore();

  ctx.strokeStyle = '#93a6a1';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  line(ctx, x, y, width - 17, y);
  ctx.setLineDash([]);
  arrow(ctx, 15, y, 0, x - 15, palette.amber);

  const c = Math.cos(bragg);
  const s = Math.sin(bragg);
  const roomX = (c >= 0 ? width - x - 15 : x - 15) / Math.max(0.001, Math.abs(c));
  const roomY = (y - 15) / Math.max(0.001, s);
  if (illustrated) ctx.setLineDash([4, 3]);
  arrow(ctx, x, y, -bragg, Math.min(roomX, roomY, width * 0.45), palette.green);
  ctx.setLineDash([]);

  const angleArc = (radius, start, end, label, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(x, y, radius, Math.min(start, end), Math.max(start, end));
    ctx.stroke();
    const center = (start + end) / 2;
    const labelRadius = radius + 11;
    ctx.fillStyle = color;
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + labelRadius * Math.cos(center), y + labelRadius * Math.sin(center));
  };
  angleArc(31, Math.PI, Math.PI - incident, 'θᵢ', palette.amber);
  angleArc(42, 0, -bragg, '2θ', palette.green);

  ctx.beginPath();
  ctx.arc(x, y, 3.2, 0, Math.PI * 2);
  ctx.fillStyle = palette.slate;
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1;
  ctx.stroke();
}
