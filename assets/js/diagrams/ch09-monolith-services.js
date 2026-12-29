/**
 * Chapter 09 — One Big Program or Many Small Ones (ch09-monolith-services.js)
 * Interactive comparison between a single Monolith and a 5-Service Food Hall:
 *   - Toggle Monolith vs. 5-Service Food Hall
 *   - Per-service availability slider (99.00%–99.99%) computing chained availability (p^5)
 *   - Live parallel vs. sequential vs. monolith latency bar comparison
 */

import {
  PALETTE,
  clamp,
  lerp,
  traceRoundedRect,
  setupCanvas,
  drawBlueprintGrid,
  drawNodeBox,
  drawArrow,
  drawPacket,
  animate
} from '../canvas-engine.js';

const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const MINUTES_PER_MONTH = 30 * 24 * 60; // 43,200 minutes in a 30-day month
const SERVICES = ['Auth', 'Catalog', 'Stock', 'Payment', 'Receipt'];
const STALL_MS = [11, 16, 14, 18, 12]; // Realistic individual RPC service latencies (ms)
const GATEWAY_OVERHEAD_MS = 11;
const MONOLITH_TOTAL_MS = 12;

function createEl(doc, tag, attrs = {}, text = '') {
  const node = doc.createElementNS(XHTML_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val !== undefined && val !== null) {
      node.setAttribute(key, String(val));
    }
  }
  if (text) {
    node.textContent = text;
  }
  return node;
}

function formatDowntime(availabilityFraction) {
  const downMinutes = Math.max(0, (1 - availabilityFraction) * MINUTES_PER_MONTH);
  if (downMinutes >= 60) {
    return `${(downMinutes / 60).toFixed(1)} hrs/mo down`;
  }
  if (downMinutes >= 1) {
    return `${downMinutes.toFixed(1)} min/mo down`;
  }
  return `${(downMinutes * 60).toFixed(0)} sec/mo down`;
}

function drawPill(ctx, x, y, w, h, label, value, subtext, accent) {
  ctx.save();
  traceRoundedRect(ctx, x, y, w, h, 7);
  ctx.fillStyle = 'rgba(22, 29, 38, 0.92)';
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.65;
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.font = `600 9.5px ${PALETTE.fontMono}`;
  ctx.fillStyle = PALETTE.muted;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(label, x + 10, y + 7, w - 20);

  ctx.font = `700 14px ${PALETTE.fontMono}`;
  ctx.fillStyle = accent;
  ctx.fillText(value, x + 10, y + 21, w - 20);

  if (subtext) {
    ctx.font = `500 9.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.globalAlpha = 0.82;
    ctx.textAlign = 'right';
    ctx.fillText(subtext, x + w - 10, y + 24, Math.max(40, w * 0.52));
  }
  ctx.restore();
}

/**
 * Initialize Chapter 09 Monolith vs. 5-Service Food Hall diagram.
 * @param {HTMLCanvasElement|string} canvas
 * @param {HTMLElement|string} controlsEl
 */
export function init(canvas, controlsEl) {
  const canvasEl = typeof canvas === 'string' ? document.querySelector(canvas) : canvas;
  const controls =
    typeof controlsEl === 'string' ? document.querySelector(controlsEl) : controlsEl;

  if (!canvasEl || !controls) {
    return null;
  }

  if (typeof canvasEl.__diagramDestroy === 'function') {
    canvasEl.__diagramDestroy();
  }

  const doc = controls.ownerDocument || document;
  const stage = setupCanvas(canvasEl);

  const state = {
    mode: 'services', // 'monolith' | 'services'
    perServicePct: 99.9,
    modeBlend: 1, // 0 = monolith, 1 = services
    sweepClock: 0
  };

  // Clear and build accessible XHTML controls
  while (controls.firstChild) {
    controls.removeChild(controls.firstChild);
  }

  const toggleGroup = createEl(doc, 'div', {
    class: 'segmented-control',
    role: 'group',
    'aria-label': 'Architecture topology'
  });

  const btnMonolith = createEl(
    doc,
    'button',
    {
      type: 'button',
      'aria-pressed': 'false'
    },
    'Monolith'
  );

  const btnServices = createEl(
    doc,
    'button',
    {
      type: 'button',
      class: 'is-active',
      'aria-pressed': 'true'
    },
    '5-Service Food Hall'
  );

  toggleGroup.appendChild(btnMonolith);
  toggleGroup.appendChild(btnServices);

  const sliderField = createEl(doc, 'div', {
    class: 'control-field--slider'
  });

  const labelRow = createEl(doc, 'div', { class: 'control-label-row' });
  const sliderId = 'ch09-avail-slider';
  const sliderLabel = createEl(
    doc,
    'label',
    { for: sliderId, class: 'control-label' },
    'Per-Service Availability (p)'
  );
  const sliderOutput = createEl(
    doc,
    'output',
    { for: sliderId, class: 'control-value' },
    '99.90% → p⁵ = 99.50%'
  );
  labelRow.appendChild(sliderLabel);
  labelRow.appendChild(sliderOutput);

  const sliderInput = createEl(doc, 'input', {
    id: sliderId,
    type: 'range',
    class: 'control-slider',
    min: '99.00',
    max: '99.99',
    step: '0.01',
    value: '99.90'
  });

  sliderField.appendChild(labelRow);
  sliderField.appendChild(sliderInput);

  controls.appendChild(toggleGroup);
  controls.appendChild(sliderField);

  const stageCard = canvasEl.closest('.stage-card');
  const stageBadge = stageCard ? stageCard.querySelector('.stage-badge') : null;

  function syncUI() {
    const isServices = state.mode === 'services';
    btnMonolith.setAttribute('aria-pressed', String(!isServices));
    btnServices.setAttribute('aria-pressed', String(isServices));
    btnMonolith.classList.toggle('is-active', !isServices);
    btnServices.classList.toggle('is-active', isServices);

    const p = state.perServicePct / 100;
    const p5Pct = Math.pow(p, 5) * 100;
    if (isServices) {
      sliderOutput.textContent = `${state.perServicePct.toFixed(2)}% → p⁵ = ${p5Pct.toFixed(2)}%`;
    } else {
      sliderOutput.textContent = `${state.perServicePct.toFixed(2)}% (Single Unit)`;
    }

    if (stageBadge) {
      if (isServices) {
        stageBadge.textContent = `${ p.toFixed(4).replace(/0+$/, '') }⁵ = ${p5Pct.toFixed(2)}%`;
      } else {
        stageBadge.textContent = `Monolith = ${state.perServicePct.toFixed(2)}%`;
      }
    }
  }

  function handleSelectMonolith() {
    state.mode = 'monolith';
    syncUI();
  }

  function handleSelectServices() {
    state.mode = 'services';
    syncUI();
  }

  function handleSliderInput(event) {
    const next = clamp( parseFloat(event.target.value) || 99.9, 99.0, 99.99 );
    state.perServicePct = next;
    syncUI();
  }

  btnMonolith.addEventListener('click', handleSelectMonolith);
  btnServices.addEventListener('click', handleSelectServices);
  sliderInput.addEventListener('input', handleSliderInput);

  syncUI();

  const seqTotalMs =
    STALL_MS.reduce((acc, ms) => acc + ms, 0) + GATEWAY_OVERHEAD_MS; // 82 ms
  const parTotalMs = Math.max(...STALL_MS) + GATEWAY_OVERHEAD_MS; // 29 ms
  const maxScaleMs = 95;

  function drawMonolithTopology(ctx, w, topY, boxH, elapsed) {
    const padX = clamp(w * 0.04, 14, 24);
    const clientW = clamp(w * 0.14, 54, 76);
    const dbW = clamp(w * 0.14, 54, 76);
    const gap = clamp(w * 0.035, 12, 22);

    const clientX = padX;
    const dbX = w - padX - dbW;
    const monoX = clientX + clientW + gap;
    const monoW = Math.max(120, dbX - gap - monoX);
    const midY = topY + boxH * 0.5;

    drawNodeBox(ctx, clientX, midY - 24, clientW, 48, 'Client', 'HTTPS', PALETTE.amber);
    drawNodeBox(ctx, dbX, midY - 24, dbW, 48, 'Main DB', '1 Pantry', PALETTE.teal);

    // Outer Monolith Enclosure
    ctx.save();
    traceRoundedRect(ctx, monoX, topY + 4, monoW, boxH - 8, 10);
    ctx.fillStyle = 'rgba(22, 29, 38, 0.94)';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = PALETTE.teal;
    ctx.stroke();

    ctx.font = `700 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.teal;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('MONOLITH PROCESS · SHARED MEMORY (ns CALLS)', monoX + 12, topY + 12, monoW - 24);

    // 5 internal in-memory modules
    const innerPad = 10;
    const modGap = 6;
    const modW = (monoW - innerPad * 2 - modGap * 4) / 5;
    const modH = 48;
    const modY = topY + 34;

    for (let i = 0; i < SERVICES.length; i += 1) {
      const mx = monoX + innerPad + i * (modW + modGap);
      traceRoundedRect(ctx, mx, modY, modW, modH, 5);
      ctx.fillStyle = PALETTE.elevated;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(79, 209, 197, 0.35)';
      ctx.stroke();

      ctx.font = `600 10px ${PALETTE.fontMono}`;
      ctx.fillStyle = PALETTE.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(SERVICES[i], mx + modW / 2, modY + 17, Math.max(16, modW - 6));

      ctx.font = `500 8.5px ${PALETTE.fontMono}`;
      ctx.fillStyle = PALETTE.teal;
      ctx.fillText('fn() ~0ms', mx + modW / 2, modY + 34, Math.max(16, modW - 6));
    }

    // Shared in-process memory bus line
    const busY = modY + modH + 16;
    ctx.beginPath();
    ctx.moveTo(monoX + innerPad + 8, busY);
    ctx.lineTo(monoX + monoW - innerPad - 8, busY);
    ctx.strokeStyle = 'rgba(79, 209, 197, 0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = `500 9.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'center';
    ctx.fillText('1 deployable artifact · 0 internal network hops', monoX + monoW / 2, busY + 13, monoW - 20);
    ctx.restore();

    // External arrows + live packet
    drawArrow(ctx, clientX + clientW + 2, midY, monoX - 3, midY, PALETTE.amber, false);
    drawArrow(ctx, monoX + monoW + 2, midY, dbX - 3, midY, PALETTE.teal, false);

    const cycle = (elapsed * 0.85) % 1;
    if (cycle < 0.25) {
      drawPacket(ctx, clientX + clientW + 2, midY, monoX - 3, midY, cycle / 0.25, PALETTE.amber, 'req');
    } else if (cycle < 0.75) {
      const t = (cycle - 0.25) / 0.5;
      drawPacket(
        ctx,
        monoX + innerPad + 10,
        modY + modH + 16,
        monoX + monoW - innerPad - 10,
        modY + modH + 16,
        t,
        PALETTE.teal,
        'RAM'
      );
    } else {
      drawPacket(
        ctx,
        monoX + monoW + 2,
        midY,
        dbX - 3,
        midY,
        (cycle - 0.75) / 0.25,
        PALETTE.teal,
        'SQL'
      );
    }
  }

  function drawFoodHallTopology(ctx, w, topY, boxH, elapsed) {
    const padX = clamp(w * 0.03, 10, 20);
    const hopGap = clamp(w * 0.024, 8, 16);
    const stallW = (w - padX * 2 - hopGap * 4) / 5;
    const stallH = 62;
    const stallY = topY + 24;

    const p = state.perServicePct / 100;
    const p5 = Math.pow(p, 5);
    const riskAccent = p5 < 0.965 ? PALETTE.coral : p5 < 0.992 ? PALETTE.amber : PALETTE.teal;

    // Header banner for Food Hall chain
    ctx.save();
    ctx.font = `600 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(
      `5 SYNCHRONOUS RPC STALLS · ALL 5 MUST SUCCEED (${state.perServicePct.toFixed(2)}%⁵ = ${(p5 * 100).toFixed(2)}%)`,
      padX,
      topY + 4,
      w - padX * 2
    );
    ctx.restore();

    const hopDuration = 1 / 5;
    const chainProgress = (elapsed * 0.48) % 1;
    const activeIndex = Math.min(4, Math.floor(chainProgress / hopDuration));
    const localHopT = (chainProgress - activeIndex * hopDuration) / hopDuration;

    // Simulated occasional stall brownout indicator proportional to failure probability
    const failProb = 1 - p5; // e.g., 0.005 at 99.9%, 0.049 at 99.0%
    const cycleId = Math.floor(elapsed * 0.48);
    const pseudoRand = ((cycleId * 9301 + 49297) % 233280) / 233280;
    const hasDropThisCycle = pseudoRand < clamp(failProb * 4.2, 0.04, 0.55);
    const failedStallIdx = hasDropThisCycle ? (cycleId * 3 + 2) % 5 : -1;

    for (let i = 0; i < SERVICES.length; i += 1) {
      const sx = padX + i * (stallW + hopGap);
      const isFailing = i === failedStallIdx && activeIndex >= i;
      const isVisited = activeIndex > i && (failedStallIdx === -1 || activeIndex <= failedStallIdx);
      const isCurrent = activeIndex === i;

      let accent = PALETTE.amber;
      if (isFailing) {
        accent = PALETTE.coral;
      } else if (isVisited || isCurrent) {
        accent = riskAccent;
      }

      drawNodeBox(
        ctx,
        sx,
        stallY,
        stallW,
        stallH,
        SERVICES[i],
        `${state.perServicePct.toFixed(2)}% · ${STALL_MS[i]}ms`,
        accent
      );

      // Individual mini DB cylinder/pill beneath each stall
      const dbY = stallY + stallH + 8;
      const dbH = 20;
      ctx.save();
      traceRoundedRect(ctx, sx + 4, dbY, Math.max(24, stallW - 8), dbH, 4);
      ctx.fillStyle = 'rgba(17, 23, 32, 0.9)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = isFailing ? PALETTE.coral : 'rgba(154, 166, 178, 0.3)';
      ctx.stroke();

      ctx.font = `500 8.5px ${PALETTE.fontMono}`;
      ctx.fillStyle = isFailing ? PALETTE.coral : PALETTE.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        isFailing ? '503 Stall Err' : `DB #${i + 1}`,
        sx + stallW / 2,
        dbY + dbH / 2 + 0.5,
        Math.max(20, stallW - 12)
      );
      ctx.restore();

      // Hop arrow to next stall
      if (i < SERVICES.length - 1) {
        const ax1 = sx + stallW + 2;
        const ax2 = sx + stallW + hopGap - 2;
        const ay = stallY + stallH / 2;
        const blocked = failedStallIdx !== -1 && i >= failedStallIdx;
        drawArrow(
          ctx,
          ax1,
          ay,
          ax2,
          ay,
          blocked ? 'rgba(240, 100, 73, 0.35)' : PALETTE.amber,
          true
        );

        if (isCurrent && !isFailing && localHopT > 0.35) {
          const pktT = (localHopT - 0.35) / 0.65;
          drawPacket(ctx, ax1, ay, ax2, ay, pktT, PALETTE.amber, `hop ${i + 1}`);
        }
      }
    }

    // Bottom status note under stalls
    ctx.save();
    ctx.font = `600 9.5px ${PALETTE.fontMono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    if (failedStallIdx !== -1 && activeIndex >= failedStallIdx) {
      ctx.fillStyle = PALETTE.coral;
      ctx.fillText(
        `✕ Chain broken at ${SERVICES[failedStallIdx]} stall — 1 failed hop fails the entire checkout`,
        w / 2,
        stallY + stallH + 34,
        w - padX * 2
      );
    } else {
      ctx.fillStyle = PALETTE.muted;
      ctx.fillText(
        '4 cross-network RPC hops · independent DBs & deploys, compounded failure math',
        w / 2,
        stallY + stallH + 34,
        w - padX * 2
      );
    }
    ctx.restore();
  }

  function drawLatencyComparison(ctx, w, topY, panelH, elapsed) {
    const padX = clamp(w * 0.035, 12, 22);
    const cardW = w - padX * 2;

    ctx.save();
    traceRoundedRect(ctx, padX, topY, cardW, panelH, 8);
    ctx.fillStyle = 'rgba(17, 23, 32, 0.9)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.22)';
    ctx.stroke();

    // Header
    ctx.font = `700 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('END-TO-END LATENCY · PARALLEL FAN-OUT VS. SEQUENTIAL CHAIN', padX + 12, topY + 9, cardW - 24);

    const labelColW = clamp(cardW * 0.34, 110, 176);
    const valueColW = 54;
    const trackX = padX + 12 + labelColW;
    const trackW = Math.max(80, cardW - 24 - labelColW - valueColW);

    const rows = [
      {
        name: 'Monolith (RAM)',
        ms: MONOLITH_TOTAL_MS,
        color: PALETTE.teal,
        active: state.mode === 'monolith'
      },
      {
        name: '5-Stall Parallel',
        ms: parTotalMs,
        color: PALETTE.amber,
        active: state.mode === 'services'
      },
      {
        name: '5-Stall Sequential',
        ms: seqTotalMs,
        color: PALETTE.coral,
        active: state.mode === 'services'
      }
    ];

    // Live sweeping latency timer (0..95ms over 2.4s)
    const sweepMs = ((elapsed * 42) % (maxScaleMs + 22));
    const clampedSweepMs = clamp(sweepMs, 0, maxScaleMs);

    rows.forEach((row, idx) => {
      const rowY = topY + 30 + idx * 31;
      const barFullW = (row.ms / maxScaleMs) * trackW;
      const liveFillW = (Math.min(row.ms, clampedSweepMs) / maxScaleMs) * trackW;

      // Label
      ctx.font = `${row.active ? '700' : '500'} 10.5px ${PALETTE.fontMono}`;
      ctx.fillStyle = row.active ? PALETTE.ink : PALETTE.muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(row.name, padX + 12, rowY + 8, labelColW - 8);

      // Background track
      traceRoundedRect(ctx, trackX, rowY + 1, trackW, 14, 4);
      ctx.fillStyle = PALETTE.bg;
      ctx.fill();

      // Target ghost bar
      traceRoundedRect(ctx, trackX, rowY + 1, barFullW, 14, 4);
      ctx.fillStyle = row.color;
      ctx.globalAlpha = 0.24;
      ctx.fill();

      // Animated live progress bar
      if (liveFillW > 1) {
        traceRoundedRect(ctx, trackX, rowY + 1, liveFillW, 14, 4);
        ctx.fillStyle = row.color;
        ctx.globalAlpha = row.active ? 0.92 : 0.6;
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // For sequential bar, draw subtle hop dividers showing the 5 summed stalls
      if (idx === 2) {
        let accMs = GATEWAY_OVERHEAD_MS;
        ctx.strokeStyle = 'rgba(15, 20, 27, 0.75)';
        ctx.lineWidth = 1;
        for (let s = 0; s < STALL_MS.length - 1; s += 1) {
          accMs += STALL_MS[s];
          const tickX = trackX + (accMs / maxScaleMs) * trackW;
          ctx.beginPath();
          ctx.moveTo(tickX, rowY + 2);
          ctx.lineTo(tickX, rowY + 14);
          ctx.stroke();
        }
      }

      // Millisecond readout
      ctx.font = `700 10.5px ${PALETTE.fontMono}`;
      ctx.fillStyle = row.color;
      ctx.textAlign = 'right';
      ctx.fillText(`${row.ms} ms`, padX + cardW - 12, rowY + 8);
    });

    ctx.restore();
  }

  const stopAnimation = animate((dt, elapsed) => {
    const { ctx, width, height } = stage;
    if (width <= 0 || height <= 0) {
      return;
    }

    drawBlueprintGrid(ctx, width, height, 24);

    const p = state.perServicePct / 100;
    const p5 = Math.pow(p, 5);
    const padX = clamp(width * 0.035, 12, 22);
    const pillGap = 10;
    const pillW = (width - padX * 2 - pillGap) / 2;

    // 1. Top Availability & Downtime HUD
    drawPill(
      ctx,
      padX,
      12,
      pillW,
      44,
      'PER-SERVICE AVAILABILITY (p)',
      `${state.perServicePct.toFixed(2)}%`,
      formatDowntime(p),
      PALETTE.teal
    );

    if (state.mode === 'monolith') {
      drawPill(
        ctx,
        padX + pillW + pillGap,
        12,
        pillW,
        44,
        'MONOLITH END-TO-END (p¹)',
        `${state.perServicePct.toFixed(2)}%`,
        formatDowntime(p),
        PALETTE.teal
      );
    } else {
      const chainPct = p5 * 100;
      const chainColor = chainPct < 97 ? PALETTE.coral : chainPct < 99.3 ? PALETTE.amber : PALETTE.teal;
      drawPill(
        ctx,
        padX + pillW + pillGap,
        12,
        pillW,
        44,
        '5-SERVICE CHAINED SLO (p⁵)',
        `${chainPct.toFixed(2)}%`,
        formatDowntime(p5),
        chainColor
      );
    }

    // 2. Middle Architecture Topology
    const topoTop = 64;
    const topoHeight = 148;
    if (state.mode === 'monolith') {
      drawMonolithTopology(ctx, width, topoTop, topoHeight, elapsed);
    } else {
      drawFoodHallTopology(ctx, width, topoTop, topoHeight, elapsed);
    }

    // 3. Bottom Parallel vs Sequential Latency Bars
    const latencyTop = 224;
    const latencyHeight = Math.max(128, height - latencyTop - 12);
    drawLatencyComparison(ctx, width, latencyTop, latencyHeight, elapsed);
  });

  function destroy() {
    stopAnimation();
    stage.destroy();
    btnMonolith.removeEventListener('click', handleSelectMonolith);
    btnServices.removeEventListener('click', handleSelectServices);
    sliderInput.removeEventListener('input', handleSliderInput);
    delete canvasEl.dataset.diagramInitialized;
    delete canvasEl.__diagramDestroy;
  }

  canvasEl.dataset.diagramInitialized = 'true';
  canvasEl.__diagramDestroy = destroy;

  return { destroy };
}

function autoInit() {
  const canvas = document.getElementById('diagram-canvas');
  const controlsEl = document.getElementById('diagram-controls');
  if (canvas && controlsEl && !canvas.dataset.diagramInitialized) {
    init(canvas, controlsEl);
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit, { once: true });
  } else {
    autoInit();
  }
}
