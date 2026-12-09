import type { Candle } from '../markets/history';

const UP = '#26d0a6';
const DOWN = '#ff5c6c';
const GRID = '#1b2638';
const LABEL = '#8b97ad';

/** Round step for axis labels (1, 2 or 5 × 10^n). */
function niceStep(range: number, ticks: number) {
  const raw = range / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

export function drawCandles(canvas: HTMLCanvasElement, candles: Candle[], fmt: (p: number) => string) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (candles.length === 0) return;

  const axisW = 72;
  const pad = 12;
  const plotW = w - axisW - pad;
  const plotH = h - pad * 2;
  let lo = Math.min(...candles.map((c) => c.l));
  let hi = Math.max(...candles.map((c) => c.h));
  const margin = (hi - lo) * 0.08 || hi * 0.01;
  lo -= margin;
  hi += margin;
  const y = (p: number) => pad + ((hi - p) / (hi - lo)) * plotH;

  ctx.font = '12px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const step = niceStep(hi - lo, 6);
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    ctx.strokeStyle = GRID;
    ctx.beginPath();
    ctx.moveTo(pad, Math.round(y(v)) + 0.5);
    ctx.lineTo(pad + plotW, Math.round(y(v)) + 0.5);
    ctx.stroke();
    ctx.fillStyle = LABEL;
    ctx.fillText(fmt(v), pad + plotW + 8, y(v));
  }

  const slot = plotW / candles.length;
  const body = Math.max(1, slot * 0.6);
  candles.forEach((c, k) => {
    const x = pad + slot * k + slot / 2;
    const color = c.c >= c.o ? UP : DOWN;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, y(c.h));
    ctx.lineTo(Math.round(x) + 0.5, y(c.l));
    ctx.stroke();
    const top = y(Math.max(c.o, c.c));
    ctx.fillRect(x - body / 2, top, body, Math.max(1, y(Math.min(c.o, c.c)) - top));
  });

  // Current price marker.
  const last = candles[candles.length - 1];
  const ly = Math.round(y(last.c)) + 0.5;
  const color = last.c >= last.o ? UP : DOWN;
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(pad, ly);
  ctx.lineTo(pad + plotW, ly);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = color;
  ctx.fillRect(pad + plotW + 2, ly - 10, axisW - 4, 20);
  ctx.fillStyle = '#031018';
  ctx.fillText(fmt(last.c), pad + plotW + 8, ly);
}
