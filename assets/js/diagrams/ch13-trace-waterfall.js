/**
 * Chapter 13 — Seeing Inside a Running System (ch13-trace-waterfall.js)
 * Interactive Dapper-style distributed trace waterfall (900ms total: Details 15ms,
 * Price 12ms, Stock 10ms, Reviews 840ms DB lock) with span inspector and toggleable
 * P50 (50ms) vs P99 (3,000ms) tail-latency distribution view.
 */

import {
  PALETTE,
  clamp,
  lerp,
  traceRoundedRect,
  setupCanvas,
  drawBlueprintGrid,
  drawArrow,
  drawPacket,
  animate
} from '../canvas-engine.js';

const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const instances = new WeakMap();

const TOTAL_TRACE_MS = 900;

const SPANS = Object.freeze([
  {
    id: 'sp-root',
    parentId: 'none (edge)',
    service: 'API Gateway',
    treeLabel: 'GET /product/4821',
    operation: 'HTTP 200 · Root Request Span',
    start: 0,
    duration: 900,
    colorKey: 'amber',
    critical: true,
    detail: 'Ingress auth (8ms) + downstream calls + JSON serialize (15ms)'
  },
  {
    id: 'sp-details',
    parentId: 'sp-root',
    service: '├─ Details',
    treeLabel: '├─ Details Svc',
    operation: 'gRPC GetCatalogItem',
    start: 8,
    duration: 15,
    colorKey: 'teal',
    critical: false,
    detail: 'Fast indexed read from product catalog replica (15ms)'
  },
  {
    id: 'sp-price',
    parentId: 'sp-root',
    service: '├─ Price',
    treeLabel: '├─ Price Svc',
    operation: 'gRPC ComputePrice',
    start: 23,
    duration: 12,
    colorKey: 'teal',
    critical: false,
    detail: 'Regional currency & promo rules evaluated in memory (12ms)'
  },
  {
    id: 'sp-stock',
    parentId: 'sp-root',
    service: '├─ Stock',
    treeLabel: '├─ Stock Cache',
    operation: 'Redis HGET inventory:4821',
    start: 35,
    duration: 10,
    colorKey: 'teal',
    critical: false,
    detail: 'Sub-millisecond RAM lookup + network hop (10ms)'
  },
  {
    id: 'sp-reviews',
    parentId: 'sp-root',
    service: '└─ Reviews',
    treeLabel: '└─ Reviews DB Lock',
    operation: 'SQL SELECT FOR SHARE · Row Lock Contention',
    start: 45,
    duration: 840,
    colorKey: 'coral',
    critical: true,
    detail: 'Blocked 840ms waiting on contended PostgreSQL review-count lock!'
  }
]);

// Histogram buckets mapped across non-linear latency scale from 15ms to 3,200ms
const HISTOGRAM_BINS = Object.freeze([
  { label: '20ms', ms: 20, freq: 0.34, zone: 'fast' },
  { label: '35ms', ms: 35, freq: 0.68, zone: 'fast' },
  { label: '50ms', ms: 50, freq: 1.0, zone: 'p50' },
  { label: '70ms', ms: 70, freq: 0.76, zone: 'fast' },
  { label: '95ms', ms: 95, freq: 0.46, zone: 'fast' },
  { label: '140ms', ms: 140, freq: 0.26, zone: 'mid' },
  { label: '250ms', ms: 250, freq: 0.15, zone: 'mid' },
  { label: '500ms', ms: 500, freq: 0.1, zone: 'mid' },
  { label: '900ms', ms: 900, freq: 0.08, zone: 'tail' },
  { label: '1.6s', ms: 1600, freq: 0.06, zone: 'tail' },
  { label: '2.4s', ms: 2400, freq: 0.05, zone: 'tail' },
  { label: '3.0s', ms: 3000, freq: 0.13, zone: 'p99' }
]);

const FANOUT_OPTIONS = Object.freeze([1, 10, 50, 100]);

function createEl(tag, attrs = {}, text = '') {
  const isXhtml =
    typeof document !== 'undefined' &&
    document.documentElement &&
    document.documentElement.namespaceURI === XHTML_NS;
  const node = isXhtml
    ? document.createElementNS(XHTML_NS, tag)
    : document.createElement(tag);

  for (const [key, val] of Object.entries(attrs)) {
    if (val === null || val === undefined || val === false) {
      continue;
    }
    if (key === 'className') {
      node.setAttribute('class', String(val));
    } else if (val === true) {
      node.setAttribute(key, key);
    } else {
      node.setAttribute(key, String(val));
    }
  }
  if (text !== '') {
    node.textContent = String(text);
  }
  return node;
}

function clearEl(el) {
  if (!el) {
    return;
  }
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function resolveElement(target, fallbackSelector) {
  if (typeof document === 'undefined') {
    return null;
  }
  if (typeof target === 'string') {
    return document.querySelector(target);
  }
  if (target && typeof target === 'object') {
    return target;
  }
  return fallbackSelector ? document.querySelector(fallbackSelector) : null;
}

function spanAccent(span) {
  if (span.colorKey === 'coral') {
    return PALETTE.coral;
  }
  if (span.colorKey === 'amber') {
    return PALETTE.amber;
  }
  return PALETTE.teal;
}

/**
 * Initialize the Chapter 13 Trace Waterfall & Tail Latency diagram.
 * @param {HTMLCanvasElement|string} [canvasOrSelector='#diagram-canvas']
 * @param {HTMLElement|string} [controlsOrSelector='#diagram-controls']
 * @returns {{ destroy: () => void } | null}
 */
export function init(
  canvasOrSelector = '#diagram-canvas',
  controlsOrSelector = '#diagram-controls'
) {
  const canvas = resolveElement(canvasOrSelector, '#diagram-canvas');
  if (!canvas) {
    return null;
  }
  const controlsEl = resolveElement(controlsOrSelector, '#diagram-controls');

  if (instances.has(canvas)) {
    instances.get(canvas).destroy();
  }

  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const viewport = setupCanvas(canvas);

  const state = {
    mode: 'waterfall', // 'waterfall' | 'distribution'
    selectedSpanIndex: 4, // Default highlight on Reviews 840ms DB lock
    hoveredSpanIndex: -1,
    sampling: 'tail', // 'tail' | 'head'
    playheadMs: reducedMotion ? 640 : 0,
    fanOut: 100,
    spanHitBoxes: [],
    particles: [
      { t: 0.08, bin: 2, tail: false },
      { t: 0.36, bin: 1, tail: false },
      { t: 0.63, bin: 3, tail: false },
      { t: 0.84, bin: 11, tail: true }
    ]
  };

  let modeBtnWaterfall = null;
  let modeBtnDist = null;
  let contextContainer = null;

  function syncControlsUI() {
    if (modeBtnWaterfall && modeBtnDist) {
      const isWaterfall = state.mode === 'waterfall';
      modeBtnWaterfall.setAttribute('aria-pressed', isWaterfall ? 'true' : 'false');
      modeBtnWaterfall.setAttribute('class', isWaterfall ? 'is-active' : '');
      modeBtnDist.setAttribute('aria-pressed', !isWaterfall ? 'true' : 'false');
      modeBtnDist.setAttribute('class', !isWaterfall ? 'is-active' : '');
    }

    if (!contextContainer) {
      return;
    }
    clearEl(contextContainer);

    if (state.mode === 'waterfall') {
      const sampleBtn = createEl(
        'button',
        {
          type: 'button',
          className: state.sampling === 'tail' ? 'btn btn--teal' : 'btn',
          'aria-pressed': state.sampling === 'tail' ? 'true' : 'false'
        },
        state.sampling === 'tail'
          ? 'Sampling: Tail (100% Slow)'
          : 'Sampling: Head (1% Random)'
      );
      sampleBtn.addEventListener('click', () => {
        state.sampling = state.sampling === 'tail' ? 'head' : 'tail';
        syncControlsUI();
      });

      const replayBtn = createEl(
        'button',
        { type: 'button', className: 'btn' },
        'Replay 900ms Trace'
      );
      replayBtn.addEventListener('click', () => {
        state.playheadMs = 0;
      });

      contextContainer.appendChild(sampleBtn);
      contextContainer.appendChild(replayBtn);
    } else {
      const fanGroup = createEl('div', {
        className: 'segmented-control',
        role: 'group',
        'aria-label': 'Parallel backend fan-out calls'
      });

      FANOUT_OPTIONS.forEach((n) => {
        const active = state.fanOut === n;
        const btn = createEl(
          'button',
          {
            type: 'button',
            className: active ? 'is-active' : '',
            'aria-pressed': active ? 'true' : 'false'
          },
          `Fan-Out: ${n}`
        );
        btn.addEventListener('click', () => {
          state.fanOut = n;
          syncControlsUI();
        });
        fanGroup.appendChild(btn);
      });

      contextContainer.appendChild(fanGroup);
    }
  }

  function buildControls() {
    if (!controlsEl) {
      return;
    }
    clearEl(controlsEl);

    const modeGroup = createEl('div', {
      className: 'segmented-control',
      role: 'group',
      'aria-label': 'Diagram view mode'
    });

    modeBtnWaterfall = createEl(
      'button',
      { type: 'button', 'aria-pressed': 'true', className: 'is-active' },
      'Trace Waterfall'
    );
    modeBtnDist = createEl(
      'button',
      { type: 'button', 'aria-pressed': 'false' },
      'P50 (50ms) vs P99 (3,000ms) Latency Distribution'
    );

    modeBtnWaterfall.addEventListener('click', () => {
      state.mode = 'waterfall';
      syncControlsUI();
    });

    modeBtnDist.addEventListener('click', () => {
      state.mode = 'distribution';
      syncControlsUI();
    });

    modeGroup.appendChild(modeBtnWaterfall);
    modeGroup.appendChild(modeBtnDist);

    contextContainer = createEl('div', { className: 'control-group' });

    controlsEl.appendChild(modeGroup);
    controlsEl.appendChild(contextContainer);
    syncControlsUI();
  }

  function getPointerPos(evt) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: evt.clientX - rect.left,
      y: evt.clientY - rect.top
    };
  }

  function hitTestSpan(px, py) {
    for (let i = 0; i < state.spanHitBoxes.length; i += 1) {
      const box = state.spanHitBoxes[i];
      if (px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h) {
        return box.index;
      }
    }
    return -1;
  }

  function handlePointerMove(evt) {
    if (state.mode !== 'waterfall') {
      state.hoveredSpanIndex = -1;
      canvas.style.cursor = 'default';
      return;
    }
    const { x, y } = getPointerPos(evt);
    const hit = hitTestSpan(x, y);
    state.hoveredSpanIndex = hit;
    canvas.style.cursor = hit >= 0 ? 'pointer' : 'default';
  }

  function handlePointerLeave() {
    state.hoveredSpanIndex = -1;
    canvas.style.cursor = 'default';
  }

  function handleClick(evt) {
    if (state.mode !== 'waterfall') {
      return;
    }
    const { x, y } = getPointerPos(evt);
    const hit = hitTestSpan(x, y);
    if (hit >= 0) {
      state.selectedSpanIndex = hit;
    }
  }

  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerleave', handlePointerLeave);
  canvas.addEventListener('click', handleClick);

  function drawPillBadge(ctx, x, y, text, borderColor, bgFill, textColor, alignRight = false) {
    ctx.save();
    ctx.font = `600 10.5px ${PALETTE.fontMono}`;
    const padX = 8;
    const h = 20;
    const w = Math.ceil(ctx.measureText(text).width) + padX * 2;
    const drawX = alignRight ? x - w : x;

    traceRoundedRect(ctx, drawX, y, w, h, 10);
    ctx.fillStyle = bgFill;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = borderColor;
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, drawX + w / 2, y + h / 2 + 0.5);
    ctx.restore();
  }

  function renderWaterfall(ctx, W, H, elapsed) {
    const padX = clamp(Math.round(W * 0.028), 12, 20);
    const compact = W < 470;
    const labelColW = compact ? clamp(Math.round(W * 0.3), 106, 132) : clamp(Math.round(W * 0.27), 138, 172);
    const trackX = padX + labelColW + 10;
    const trackW = Math.max(120, W - trackX - padX - 6);

    // Top Header
    ctx.save();
    ctx.font = `700 ${compact ? 11 : 12}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      compact ? 'TRACE 7f4a9c12 · 900ms' : 'TRACE_ID 7f4a9c12 · GET /product/4821',
      padX,
      22
    );

    const sampleBadgeText =
      state.sampling === 'tail'
        ? 'TAIL SAMPLED · 900 ms'
        : 'HEAD 1% · 99% MISSED';
    const badgeColor = state.sampling === 'tail' ? PALETTE.coral : PALETTE.amber;
    const badgeBg =
      state.sampling === 'tail'
        ? 'rgba(240, 100, 73, 0.16)'
        : 'rgba(245, 166, 35, 0.15)';
    drawPillBadge(ctx, W - padX, 12, sampleBadgeText, badgeColor, badgeBg, badgeColor, true);

    // Time Axis Ruler
    const rulerY = 48;
    const rowsTop = 64;
    const rowH = 42;
    const rowsBottom = rowsTop + SPANS.length * rowH;

    ctx.font = `500 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'left';
    ctx.fillText('SERVICE / SPAN', padX, rulerY);

    const ticks = [0, 225, 450, 675, 900];
    ticks.forEach((ms, idx) => {
      const tx = Math.round(trackX + (ms / TOTAL_TRACE_MS) * trackW) + 0.5;
      ctx.beginPath();
      ctx.setLineDash([3, 4]);
      ctx.moveTo(tx, rulerY + 8);
      ctx.lineTo(tx, rowsBottom);
      ctx.strokeStyle = 'rgba(154, 166, 178, 0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = PALETTE.muted;
      ctx.textAlign = idx === 0 ? 'left' : idx === ticks.length - 1 ? 'right' : 'center';
      ctx.fillText(`${ms}ms`, tx, rulerY);
    });

    // Draw Span Rows
    state.spanHitBoxes = [];
    const ghostedByHead = state.sampling === 'head';

    SPANS.forEach((span, idx) => {
      const ry = rowsTop + idx * rowH;
      const isSelected = state.selectedSpanIndex === idx;
      const isHovered = state.hoveredSpanIndex === idx;
      const accent = spanAccent(span);

      state.spanHitBoxes.push({
        index: idx,
        x: padX - 4,
        y: ry + 2,
        w: W - padX * 2 + 8,
        h: rowH - 4
      });

      // Row highlight container
      if (isSelected || isHovered) {
        traceRoundedRect(ctx, padX - 4, ry + 2, W - padX * 2 + 8, rowH - 4, 6);
        ctx.fillStyle = isSelected
          ? 'rgba(29, 38, 50, 0.85)'
          : 'rgba(22, 29, 38, 0.6)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = isSelected ? accent : 'rgba(154, 166, 178, 0.25)';
        ctx.stroke();
      }

      // Left Service Tree Label
      ctx.font = `${isSelected ? '700' : '600'} ${compact ? 10.5 : 11.5}px ${PALETTE.fontMono}`;
      ctx.fillStyle = isSelected ? PALETTE.ink : span.colorKey === 'coral' ? PALETTE.coral : PALETTE.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        compact ? span.service : span.treeLabel,
        padX + 4,
        ry + rowH / 2 - 6,
        labelColW - 6
      );

      ctx.font = `500 9.5px ${PALETTE.fontMono}`;
      ctx.fillStyle = PALETTE.muted;
      ctx.fillText(
        `${span.duration} ms`,
        padX + 4,
        ry + rowH / 2 + 9,
        labelColW - 6
      );

      // Span Timeline Bar
      const barX = trackX + (span.start / TOTAL_TRACE_MS) * trackW;
      const rawBarW = (span.duration / TOTAL_TRACE_MS) * trackW;
      const barW = Math.max(7, rawBarW);
      const barY = ry + 9;
      const barH = rowH - 18;

      ctx.save();
      if (ghostedByHead) {
        ctx.globalAlpha = 0.42;
      }

      // Track baseline guide
      ctx.beginPath();
      ctx.moveTo(trackX, ry + rowH / 2);
      ctx.lineTo(trackX + trackW, ry + rowH / 2);
      ctx.strokeStyle = 'rgba(154, 166, 178, 0.1)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Parent-to-child connector elbow
      if (idx > 0) {
        const parentX = trackX + (span.start / TOTAL_TRACE_MS) * trackW;
        ctx.beginPath();
        ctx.moveTo(parentX, rowsTop + rowH - 8);
        ctx.lineTo(parentX, ry + rowH / 2);
        ctx.strokeStyle = 'rgba(154, 166, 178, 0.22)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Filled span bar
      traceRoundedRect(ctx, barX, barY, barW, barH, 4);
      ctx.fillStyle =
        span.colorKey === 'coral'
          ? 'rgba(240, 100, 73, 0.3)'
          : span.colorKey === 'amber'
            ? 'rgba(245, 166, 35, 0.24)'
            : 'rgba(79, 209, 197, 0.28)';
      ctx.fill();

      // Animated diagonal lock stripes on the 840ms Reviews DB Lock span
      if (span.id === 'sp-reviews') {
        ctx.save();
        traceRoundedRect(ctx, barX, barY, barW, barH, 4);
        ctx.clip();
        const stripeOffset = reducedMotion ? 0 : (elapsed * 22) % 16;
        ctx.strokeStyle = 'rgba(240, 100, 73, 0.32)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let sx = barX - 24 + stripeOffset; sx < barX + barW + 24; sx += 16) {
          ctx.moveTo(sx, barY + barH);
          ctx.lineTo(sx + 12, barY);
        }
        ctx.stroke();
        ctx.restore();
      }

      traceRoundedRect(ctx, barX, barY, barW, barH, 4);
      ctx.lineWidth = isSelected ? 1.8 : 1.25;
      ctx.strokeStyle = accent;
      ctx.stroke();

      // Inline or trailing duration callout on bar
      ctx.font = `600 ${compact ? 9.5 : 10.5}px ${PALETTE.fontMono}`;
      if (span.id === 'sp-reviews') {
        ctx.fillStyle = PALETTE.ink;
        ctx.textAlign = 'center';
        ctx.fillText(
          compact ? '840ms DB LOCK (93.3%)' : '840 ms DB ROW LOCK WAIT (93.3% of trace)',
          barX + barW / 2,
          barY + barH / 2 + 0.5,
          Math.max(40, barW - 12)
        );
      } else if (span.id === 'sp-root') {
        ctx.fillStyle = PALETTE.amber;
        ctx.textAlign = 'right';
        ctx.fillText('900 ms total', barX + barW - 8, barY + barH / 2 + 0.5);
      } else {
        ctx.fillStyle = PALETTE.teal;
        ctx.textAlign = 'left';
        ctx.fillText(`${span.duration}ms`, barX + barW + 6, barY + barH / 2 + 0.5);
      }

      ctx.restore();
    });

    // Head-based sampling warning overlay pill if toggled
    if (ghostedByHead) {
      drawPillBadge(
        ctx,
        trackX + trackW * 0.5 - 115,
        rowsTop + 6,
        '1% HEAD COIN FLIP DROPPED THIS TRACE',
        PALETTE.amber,
        'rgba(15, 20, 27, 0.92)',
        PALETTE.amber,
        false
      );
    }

    // Animated Sweep Playhead & Active Span Packet
    const curMs = clamp(state.playheadMs, 0, TOTAL_TRACE_MS);
    const playX = trackX + (curMs / TOTAL_TRACE_MS) * trackW;

    ctx.beginPath();
    ctx.moveTo(playX, rulerY + 8);
    ctx.lineTo(playX, rowsBottom);
    ctx.strokeStyle = curMs >= 45 && curMs <= 885 ? PALETTE.coral : PALETTE.amber;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Find active child span at playheadMs
    let activeSpan = SPANS[0];
    let activeIdx = 0;
    for (let i = 1; i < SPANS.length; i += 1) {
      const s = SPANS[i];
      if (curMs >= s.start && curMs <= s.start + s.duration) {
        activeSpan = s;
        activeIdx = i;
        break;
      }
    }
    const sStartX = trackX + (activeSpan.start / TOTAL_TRACE_MS) * trackW;
    const sEndX =
      trackX + ((activeSpan.start + activeSpan.duration) / TOTAL_TRACE_MS) * trackW;
    const sY = rowsTop + activeIdx * rowH + rowH / 2;
    const localT =
      activeSpan.duration > 0
        ? clamp((curMs - activeSpan.start) / activeSpan.duration, 0, 1)
        : 0;
    const pktLabel =
      activeSpan.id === 'sp-reviews'
        ? `LOCK ${Math.round(curMs - activeSpan.start)}ms`
        : `${Math.round(curMs)}ms`;

    drawPacket(
      ctx,
      sStartX,
      sY,
      Math.max(sStartX + 7, sEndX),
      sY,
      localT,
      spanAccent(activeSpan),
      pktLabel
    );

    // Bottom Span Inspector Card
    const sel = SPANS[state.selectedSpanIndex] || SPANS[4];
    const selAccent = spanAccent(sel);
    const cardY = rowsBottom + 10;
    const cardH = Math.max(58, H - cardY - 10);

    traceRoundedRect(ctx, padX, cardY, W - padX * 2, cardH, 8);
    ctx.fillStyle = PALETTE.surface;
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = selAccent;
    ctx.stroke();

    const pct = ((sel.duration / TOTAL_TRACE_MS) * 100).toFixed(1);
    ctx.font = `700 ${compact ? 10.5 : 11.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = selAccent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(
      `SPAN ${sel.id} ← parent:${sel.parentId} · ${sel.duration} ms (${pct}%)`,
      padX + 12,
      cardY + 10,
      W - padX * 2 - 24
    );

    ctx.font = `500 ${compact ? 10 : 11}px ${PALETTE.fontSans}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText(
      `${sel.operation} [${sel.start}ms → ${sel.start + sel.duration}ms]`,
      padX + 12,
      cardY + 28,
      W - padX * 2 - 24
    );

    if (cardH >= 62) {
      ctx.font = `400 10.5px ${PALETTE.fontSans}`;
      ctx.fillStyle = PALETTE.muted;
      ctx.fillText(sel.detail, padX + 12, cardY + 45, W - padX * 2 - 24);
    }

    ctx.restore();
  }

  function renderDistribution(ctx, W, H) {
    const padX = clamp(Math.round(W * 0.035), 14, 24);
    const compact = W < 470;

    ctx.save();

    // Header
    ctx.font = `700 ${compact ? 11 : 12}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      compact ? 'P50 (50ms) vs P99 (3,000ms)' : 'LATENCY DISTRIBUTION · P50 (50ms) vs P99 (3,000ms)',
      padX,
      22
    );

    const tailProb = (1 - Math.pow(0.99, state.fanOut)) * 100;
    const tailText = `N=${state.fanOut} CALLS → ${tailProb.toFixed(1)}% HIT P99`;
    const tailSevere = tailProb >= 25;
    drawPillBadge(
      ctx,
      W - padX,
      12,
      tailText,
      tailSevere ? PALETTE.coral : PALETTE.teal,
      tailSevere ? 'rgba(240, 100, 73, 0.16)' : 'rgba(79, 209, 197, 0.15)',
      tailSevere ? PALETTE.coral : PALETTE.teal,
      true
    );

    // Chart Area
    const chartLeft = padX + 8;
    const chartRight = W - padX - 8;
    const chartW = chartRight - chartLeft;
    const chartTop = 62;
    const chartBottom = 248;
    const chartH = chartBottom - chartTop;

    // Baseline
    ctx.beginPath();
    ctx.moveTo(chartLeft, chartBottom);
    ctx.lineTo(chartRight, chartBottom);
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.35)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    const binCount = HISTOGRAM_BINS.length;
    const slotW = chartW / binCount;
    const barW = Math.max(10, slotW * 0.66);

    const binCenters = [];

    HISTOGRAM_BINS.forEach((bin, i) => {
      const cx = chartLeft + slotW * (i + 0.5);
      const bh = Math.max(8, bin.freq * (chartH - 26));
      const bx = cx - barW / 2;
      const by = chartBottom - bh;

      binCenters.push({ x: cx, y: by, bin });

      let fill = 'rgba(79, 209, 197, 0.25)';
      let stroke = PALETTE.teal;
      if (bin.zone === 'mid') {
        fill = 'rgba(245, 166, 35, 0.24)';
        stroke = PALETTE.amber;
      } else if (bin.zone === 'tail' || bin.zone === 'p99') {
        fill = 'rgba(240, 100, 73, 0.32)';
        stroke = PALETTE.coral;
      }

      traceRoundedRect(ctx, bx, by, barW, bh, 4);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = bin.zone === 'p50' || bin.zone === 'p99' ? 2 : 1.15;
      ctx.strokeStyle = stroke;
      ctx.stroke();

      // X-axis tick labels (skip alternate on compact width)
      if (!compact || i % 2 === 0 || i === 2 || i === binCount - 1) {
        ctx.font = `500 9.5px ${PALETTE.fontMono}`;
        ctx.fillStyle =
          bin.zone === 'p99'
            ? PALETTE.coral
            : bin.zone === 'p50'
              ? PALETTE.teal
              : PALETTE.muted;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(bin.label, cx, chartBottom + 6);
      }
    });

    // Smooth envelope curve connecting histogram peaks
    ctx.beginPath();
    binCenters.forEach((pt, idx) => {
      if (idx === 0) {
        ctx.moveTo(pt.x, pt.y);
      } else {
        const prev = binCenters[idx - 1];
        const midX = (prev.x + pt.x) / 2;
        ctx.quadraticCurveTo(prev.x, prev.y, midX, (prev.y + pt.y) / 2);
      }
    });
    const lastPt = binCenters[binCenters.length - 1];
    ctx.lineTo(lastPt.x, lastPt.y);
    ctx.strokeStyle = 'rgba(242, 234, 223, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Vertical Percentile Markers: P50 (50ms), Mean (~80ms), P99 (3,000ms)
    const p50X = binCenters[2].x;
    const meanX = lerp(binCenters[3].x, binCenters[4].x, 0.45);
    const p99X = binCenters[binCount - 1].x;

    // P50 Callout
    ctx.beginPath();
    ctx.setLineDash([4, 3]);
    ctx.moveTo(p50X, chartTop - 10);
    ctx.lineTo(p50X, chartBottom);
    ctx.strokeStyle = PALETTE.teal;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
    drawPillBadge(
      ctx,
      clamp(p50X - 46, padX, W - 120),
      chartTop - 22,
      'P50 = 50 ms',
      PALETTE.teal,
      'rgba(15, 20, 27, 0.92)',
      PALETTE.teal
    );

    // Mean Callout (shows why average misleads)
    ctx.beginPath();
    ctx.setLineDash([2, 3]);
    ctx.moveTo(meanX, chartTop + 20);
    ctx.lineTo(meanX, chartBottom);
    ctx.strokeStyle = PALETTE.amber;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.setLineDash([]);
    drawPillBadge(
      ctx,
      meanX + 6,
      chartTop + 14,
      compact ? 'Avg 80ms' : 'Mean ~80 ms (Hides Tail)',
      PALETTE.amber,
      'rgba(15, 20, 27, 0.92)',
      PALETTE.amber
    );

    // P99 Callout
    ctx.beginPath();
    ctx.setLineDash([4, 3]);
    ctx.moveTo(p99X, chartTop - 10);
    ctx.lineTo(p99X, chartBottom);
    ctx.strokeStyle = PALETTE.coral;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.setLineDash([]);
    drawPillBadge(
      ctx,
      p99X + 26,
      chartTop - 22,
      'P99 = 3,000 ms',
      PALETTE.coral,
      'rgba(15, 20, 27, 0.94)',
      PALETTE.coral,
      true
    );

    // Animated request packets landing into P50 fast bins vs P99 outlier bin
    const emitterX = chartLeft + 18;
    const emitterY = chartTop + 12;
    state.particles.forEach((p) => {
      const target = binCenters[p.bin];
      drawPacket(
        ctx,
        emitterX,
        emitterY,
        target.x,
        target.y - 4,
        p.t,
        p.tail ? PALETTE.coral : PALETTE.teal,
        p.tail && p.t > 0.35 ? '3,000ms!' : ''
      );
    });

    // Bottom Scale Comparison Card (50ms vs 3,000ms = 60x)
    const cardY = 274;
    const cardH = Math.max(82, H - cardY - 10);
    traceRoundedRect(ctx, padX, cardY, W - padX * 2, cardH, 8);
    ctx.fillStyle = PALETTE.surface;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.28)';
    ctx.stroke();

    const barStart = padX + (compact ? 86 : 114);
    const maxScaleW = W - barStart - padX - 66;

    // P50 Scale Bar (50 / 3000 = 1.67% width)
    const p50BarW = Math.max(8, (50 / 3000) * maxScaleW);
    ctx.font = `600 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.teal;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('P50 Median', padX + 12, cardY + 22);

    traceRoundedRect(ctx, barStart, cardY + 15, p50BarW, 14, 3);
    ctx.fillStyle = PALETTE.teal;
    ctx.fill();
    ctx.fillText('50 ms (fast path)', barStart + p50BarW + 8, cardY + 22);

    // P99 Scale Bar (3000 / 3000 = 100% width)
    ctx.fillStyle = PALETTE.coral;
    ctx.fillText('P99 Tail', padX + 12, cardY + 46);

    traceRoundedRect(ctx, barStart, cardY + 39, maxScaleW, 14, 3);
    ctx.fillStyle = 'rgba(240, 100, 73, 0.36)';
    ctx.fill();
    ctx.strokeStyle = PALETTE.coral;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.fillStyle = PALETTE.ink;
    ctx.fillText('3,000 ms (60× slower)', barStart + 8, cardY + 46);

    // Tail-at-scale formula footer
    ctx.font = `500 ${compact ? 9.5 : 10.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    drawArrow(ctx, padX + 12, cardY + 69, padX + 28, cardY + 69, PALETTE.amber, false);
    ctx.fillText(
      `Tail at Scale: 1 − 0.99^${state.fanOut} = ${tailProb.toFixed(1)}% of user pages wait on a P99 stall`,
      padX + 34,
      cardY + 69,
      W - padX * 2 - 44
    );

    ctx.restore();
  }

  buildControls();

  const stopAnimation = animate((dt, elapsed) => {
    const W = viewport.width;
    const H = viewport.height;
    const { ctx } = viewport;

    if (!reducedMotion) {
      // Advance waterfall playhead (slower visual emphasis through lock or steady ms sweep)
      state.playheadMs += dt * 190;
      if (state.playheadMs > TOTAL_TRACE_MS + 90) {
        state.playheadMs = 0;
      }

      // Advance distribution particles
      state.particles.forEach((p, idx) => {
        p.t += dt * (p.tail ? 0.38 : 0.65);
        if (p.t > 1) {
          p.t = 0;
          if (!p.tail) {
            p.bin = (idx + Math.floor(elapsed * 3)) % 5;
          }
        }
      });
    }

    drawBlueprintGrid(ctx, W, H, 24);

    if (state.mode === 'waterfall') {
      renderWaterfall(ctx, W, H, elapsed);
    } else {
      renderDistribution(ctx, W, H);
    }
  });

  function destroy() {
    stopAnimation();
    viewport.destroy();
    canvas.removeEventListener('pointermove', handlePointerMove);
    canvas.removeEventListener('pointerleave', handlePointerLeave);
    canvas.removeEventListener('click', handleClick);
    canvas.style.cursor = 'default';
    clearEl(controlsEl);
    instances.delete(canvas);
  }

  const handle = { destroy };
  instances.set(canvas, handle);
  return handle;
}

function autoInit() {
  if (typeof document === 'undefined') {
    return;
  }
  const canvas = document.querySelector('#diagram-canvas');
  const controls = document.querySelector('#diagram-controls');
  if (canvas && !instances.has(canvas)) {
    init(canvas, controls);
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit, { once: true });
  } else {
    autoInit();
  }
}
