/**
 * Chapter 10 — Servers You Never See (ch10-serverless-cost.js)
 * Break-even economics & cold-start latency diagram:
 *   - Fixed $72/mo always-on server vs. $2/M req serverless curve (crossing at 36M req/mo)
 *   - Monthly request slider (1M to 100M)
 *   - "Trigger Cold Start" button illustrating warm (20ms) vs. cold (~800ms) microVM latency
 */

import {
  PALETTE,
  clamp,
  lerp,
  traceRoundedRect,
  setupCanvas,
  drawBlueprintGrid,
  animate
} from '../canvas-engine.js';

const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const SERVER_MONTHLY_USD = 72;
const SERVERLESS_PER_MILLION_USD = 2;
const BREAKEVEN_MILLIONS = SERVER_MONTHLY_USD / SERVERLESS_PER_MILLION_USD; // 36M
const WARM_LATENCY_MS = 20;
const COLD_BOOT_MS = 340;
const COLD_INIT_MS = 440;
const COLD_HANDLER_MS = 20;
const COLD_TOTAL_MS = COLD_BOOT_MS + COLD_INIT_MS + COLD_HANDLER_MS; // 800ms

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

/**
 * Initialize Chapter 10 Serverless Break-Even & Cold Start diagram.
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
    requestsM: 36,
    raceActive: true,
    raceClockMs: 0, // Advances from 0..860ms at visual inspection pace
    coldTriggers: 0
  };

  while (controls.firstChild) {
    controls.removeChild(controls.firstChild);
  }

  // Monthly requests slider (1M to 100M)
  const sliderField = createEl(doc, 'div', { class: 'control-field--slider' });
  const labelRow = createEl(doc, 'div', { class: 'control-label-row' });
  const sliderId = 'ch10-req-slider';
  const sliderLabel = createEl(
    doc,
    'label',
    { for: sliderId, class: 'control-label' },
    'Monthly Traffic'
  );
  const sliderOutput = createEl(
    doc,
    'output',
    { for: sliderId, class: 'control-value' },
    '36M req/mo ($72 vs $72)'
  );
  labelRow.appendChild(sliderLabel);
  labelRow.appendChild(sliderOutput);

  const sliderInput = createEl(doc, 'input', {
    id: sliderId,
    type: 'range',
    class: 'control-slider',
    min: '1',
    max: '100',
    step: '1',
    value: '36'
  });
  sliderField.appendChild(labelRow);
  sliderField.appendChild(sliderInput);

  // Trigger Cold Start button
  const btnColdStart = createEl(
    doc,
    'button',
    {
      type: 'button',
      class: 'btn btn--primary'
    },
    'Trigger Cold Start'
  );

  controls.appendChild(sliderField);
  controls.appendChild(btnColdStart);

  function syncSliderReadout() {
    const serverlessCost = state.requestsM * SERVERLESS_PER_MILLION_USD;
    sliderOutput.textContent = `${state.requestsM}M req/mo ($${serverlessCost} vs $${SERVER_MONTHLY_USD})`;
  }

  function handleSliderInput(event) {
    state.requestsM = clamp(parseInt(event.target.value, 10) || 36, 1, 100);
    syncSliderReadout();
  }

  function handleTriggerColdStart() {
    state.raceActive = true;
    state.raceClockMs = 0;
    state.coldTriggers += 1;
  }

  sliderInput.addEventListener('input', handleSliderInput);
  btnColdStart.addEventListener('click', handleTriggerColdStart);
  syncSliderReadout();

  function drawCostChart(ctx, w, topY, chartBoxH, elapsed) {
    const padX = clamp(w * 0.035, 12, 22);
    const boxW = w - padX * 2;

    ctx.save();
    traceRoundedRect(ctx, padX, topY, boxW, chartBoxH, 8);
    ctx.fillStyle = 'rgba(17, 23, 32, 0.86)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.22)';
    ctx.stroke();

    // Inner plot bounds
    const plotLeft = padX + 46;
    const plotRight = padX + boxW - 18;
    const plotTop = topY + 34;
    const plotBottom = topY + chartBoxH - 26;
    const plotW = Math.max(100, plotRight - plotLeft);
    const plotH = Math.max(80, plotBottom - plotTop);

    const maxX = 100; // 100M req/mo
    const maxY = 210; // $210/mo

    const mapX = (m) => plotLeft + (m / maxX) * plotW;
    const mapY = (usd) => plotBottom - (usd / maxY) * plotH;

    // Header + dynamic cost comparison badge
    const serverlessUsd = state.requestsM * SERVERLESS_PER_MILLION_USD;
    const diff = SERVER_MONTHLY_USD - serverlessUsd;
    ctx.font = `700 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('MONTHLY BILLING · FIXED $72 SERVER VS. $2/M SERVERLESS', padX + 12, topY + 10, boxW * 0.62);

    ctx.textAlign = 'right';
    if (diff > 0) {
      ctx.fillStyle = PALETTE.teal;
      ctx.fillText(`Serverless saves $${diff}/mo`, padX + boxW - 12, topY + 10, boxW * 0.36);
    } else if (diff < 0) {
      ctx.fillStyle = PALETTE.coral;
      ctx.fillText(`Fixed Server saves $${Math.abs(diff)}/mo`, padX + boxW - 12, topY + 10, boxW * 0.38);
    } else {
      ctx.fillStyle = PALETTE.amber;
      ctx.fillText('Exact Break-Even ($72/mo)', padX + boxW - 12, topY + 10, boxW * 0.38);
    }

    // Y-axis horizontal guide lines ($0, $72, $140, $200)
    const yTicks = [0, 72, 140, 200];
    ctx.font = `500 9.5px ${PALETTE.fontMono}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    yTicks.forEach((usd) => {
      const py = mapY(usd);
      ctx.beginPath();
      ctx.moveTo(plotLeft, py);
      ctx.lineTo(plotRight, py);
      ctx.strokeStyle = usd === 72 ? 'rgba(245, 166, 35, 0.22)' : 'rgba(154, 166, 178, 0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = usd === 72 ? PALETTE.amber : PALETTE.muted;
      ctx.fillText(`$${usd}`, plotLeft - 7, py);
    });

    // X-axis ticks (1M, 20M, 36M, 60M, 80M, 100M)
    const xTicks = [1, 20, 36, 60, 80, 100];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    xTicks.forEach((m) => {
      const px = mapX(m);
      ctx.beginPath();
      ctx.moveTo(px, plotBottom);
      ctx.lineTo(px, plotBottom + 4);
      ctx.strokeStyle = m === 36 ? PALETTE.teal : 'rgba(154, 166, 178, 0.3)';
      ctx.stroke();

      ctx.fillStyle = m === 36 ? PALETTE.teal : PALETTE.muted;
      ctx.font = `${m === 36 ? '700' : '500'} 9.5px ${PALETTE.fontMono}`;
      ctx.fillText(`${m}M`, px, plotBottom + 6);
    });

    const crossX = mapX(BREAKEVEN_MILLIONS);
    const crossY = mapY(SERVER_MONTHLY_USD);

    // Shaded advantage triangles left & right of 36M crossover
    ctx.beginPath();
    ctx.moveTo(mapX(0), mapY(SERVER_MONTHLY_USD));
    ctx.lineTo(crossX, crossY);
    ctx.lineTo(mapX(0), mapY(0));
    ctx.closePath();
    ctx.fillStyle = 'rgba(79, 209, 197, 0.11)';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(crossX, crossY);
    ctx.lineTo(mapX(100), mapY(SERVER_MONTHLY_USD));
    ctx.lineTo(mapX(100), mapY(200));
    ctx.closePath();
    ctx.fillStyle = 'rgba(240, 100, 73, 0.11)';
    ctx.fill();

    // Fixed $72/mo Server Line
    ctx.beginPath();
    ctx.moveTo(mapX(0), crossY);
    ctx.lineTo(mapX(100), crossY);
    ctx.strokeStyle = PALETTE.amber;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Serverless $2/M Linear Curve
    ctx.beginPath();
    ctx.moveTo(mapX(0), mapY(0));
    ctx.lineTo(mapX(100), mapY(200));
    ctx.strokeStyle = PALETTE.teal;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Curve direct labels
    ctx.font = `600 9.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.amber;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText('Always-On Server ($72/mo)', plotRight - 4, crossY + 5);

    ctx.fillStyle = PALETTE.teal;
    ctx.textBaseline = 'bottom';
    ctx.fillText('Serverless ($2/M)', plotRight - 4, mapY(194) - 4);

    // 36M Break-even Beacon
    const pulseR = 7 + Math.sin(elapsed * 3.5) * 1.8;
    ctx.beginPath();
    ctx.arc(crossX, crossY, pulseR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(79, 209, 197, 0.22)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(crossX, crossY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.ink;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = PALETTE.teal;
    ctx.stroke();

    // Interactive Slider Scrubber Line & Dots
    const curX = mapX(state.requestsM);
    const curServerY = crossY;
    const curServerlessY = mapY(serverlessUsd);

    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(curX, plotTop);
    ctx.lineTo(curX, plotBottom);
    ctx.strokeStyle = 'rgba(242, 234, 223, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    // Server dot
    ctx.beginPath();
    ctx.arc(curX, curServerY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.amber;
    ctx.fill();

    // Serverless dot
    ctx.beginPath();
    ctx.arc(curX, curServerlessY, 5, 0, Math.PI * 2);
    ctx.fillStyle = state.requestsM > BREAKEVEN_MILLIONS ? PALETTE.coral : PALETTE.teal;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = PALETTE.ink;
    ctx.stroke();

    // Floating scrubber readout badge
    const badgeText = `${state.requestsM}M: $${serverlessUsd} vs $${SERVER_MONTHLY_USD}`;
    ctx.font = `600 10px ${PALETTE.fontMono}`;
    const pillW = Math.ceil(ctx.measureText(badgeText).width) + 14;
    const pillH = 20;
    const pillX = clamp(curX - pillW / 2, plotLeft + 2, plotRight - pillW - 2);
    const pillY = plotTop + 2;

    traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 4);
    ctx.fillStyle = 'rgba(15, 20, 27, 0.94)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = state.requestsM > BREAKEVEN_MILLIONS ? PALETTE.coral : PALETTE.teal;
    ctx.stroke();

    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);

    ctx.restore();
  }

  function drawColdStartPanel(ctx, w, topY, panelH) {
    const padX = clamp(w * 0.035, 12, 22);
    const boxW = w - padX * 2;

    ctx.save();
    traceRoundedRect(ctx, padX, topY, boxW, panelH, 8);
    ctx.fillStyle = 'rgba(17, 23, 32, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.24)';
    ctx.stroke();

    const simMs = clamp(state.raceClockMs, 0, COLD_TOTAL_MS);
    const coldDone = simMs >= COLD_TOTAL_MS;

    // Panel Header
    ctx.font = `700 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('INVOCATION LATENCY · WARM CONTAINER VS. COLD microVM', padX + 12, topY + 9, boxW * 0.7);

    ctx.textAlign = 'right';
    ctx.fillStyle = coldDone ? PALETTE.teal : PALETTE.amber;
    ctx.fillText(
      coldDone ? '40× cold penalty (800ms vs 20ms)' : `Clock: ${Math.round(simMs)} ms`,
      padX + boxW - 12,
      topY + 9,
      boxW * 0.36
    );

    const labelW = clamp(boxW * 0.25, 86, 124);
    const valueW = 62;
    const trackX = padX + 12 + labelW;
    const trackW = Math.max(90, boxW - 24 - labelW - valueW);
    const maxLatencyScale = 840;

    // Lane 1: Warm Request (20ms)
    const warmY = topY + 34;
    const warmProgressMs = Math.min(WARM_LATENCY_MS, simMs);
    const warmFullW = Math.max(8, (WARM_LATENCY_MS / maxLatencyScale) * trackW);
    const warmCurW = Math.max(2, (warmProgressMs / WARM_LATENCY_MS) * warmFullW);

    ctx.font = `600 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.teal;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Warm Invoke', padX + 12, warmY + 9, labelW - 6);

    traceRoundedRect(ctx, trackX, warmY, trackW, 18, 4);
    ctx.fillStyle = PALETTE.bg;
    ctx.fill();

    traceRoundedRect(ctx, trackX, warmY, warmCurW, 18, 4);
    ctx.fillStyle = PALETTE.teal;
    ctx.fill();

    if (simMs >= WARM_LATENCY_MS) {
      ctx.font = `500 9.5px ${PALETTE.fontMono}`;
      ctx.fillStyle = PALETTE.teal;
      ctx.textAlign = 'left';
      ctx.fillText('✓ Reused sandbox · 200 OK', trackX + warmFullW + 8, warmY + 9.5, trackW - warmFullW - 10);
    }

    ctx.font = `700 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.teal;
    ctx.textAlign = 'right';
    ctx.fillText('20 ms', padX + boxW - 12, warmY + 9);

    // Lane 2: Cold Start (~800ms = 340ms microVM + 440ms Runtime Init + 20ms Handler)
    const coldY = topY + 66;
    ctx.font = `600 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.coral;
    ctx.textAlign = 'left';
    ctx.fillText('Cold Start', padX + 12, coldY + 9, labelW - 6);

    traceRoundedRect(ctx, trackX, coldY, trackW, 18, 4);
    ctx.fillStyle = PALETTE.bg;
    ctx.fill();

    const segments = [
      { label: 'microVM Boot', dur: COLD_BOOT_MS, start: 0, color: PALETTE.coral },
      { label: 'Runtime Init', dur: COLD_INIT_MS, start: COLD_BOOT_MS, color: PALETTE.amber },
      { label: 'Run', dur: COLD_HANDLER_MS, start: COLD_BOOT_MS + COLD_INIT_MS, color: PALETTE.teal }
    ];

    segments.forEach((seg) => {
      const segX = trackX + (seg.start / maxLatencyScale) * trackW;
      const segFullW = (seg.dur / maxLatencyScale) * trackW;
      const elapsedInSeg = clamp(simMs - seg.start, 0, seg.dur);

      // Ghost outline
      ctx.fillStyle = seg.color;
      ctx.globalAlpha = 0.2;
      ctx.fillRect(segX, coldY + 1, Math.max(2, segFullW - 1), 16);

      // Active fill
      if (elapsedInSeg > 0) {
        const fillW = (elapsedInSeg / seg.dur) * Math.max(2, segFullW - 1);
        ctx.globalAlpha = 0.9;
        ctx.fillRect(segX, coldY + 1, fillW, 16);
      }
      ctx.globalAlpha = 1;
    });

    ctx.font = `700 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.coral;
    ctx.textAlign = 'right';
    ctx.fillText('~800 ms', padX + boxW - 12, coldY + 9);

    // Legend under cold-start segments
    const legY = topY + 96;
    ctx.font = `500 9.2px ${PALETTE.fontMono}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    let phaseStatus = 'microVM Boot (340ms) + Runtime Init (440ms) + Handler (20ms)';
    if (!coldDone) {
      if (simMs < COLD_BOOT_MS) {
        phaseStatus = 'Booting isolated Firecracker microVM sandbox...';
      } else if (simMs < COLD_BOOT_MS + COLD_INIT_MS) {
        phaseStatus = 'Loading runtime & cold module dependencies...';
      } else {
        phaseStatus = 'Executing function handler (20ms)...';
      }
    }
    ctx.fillStyle = coldDone ? PALETTE.muted : PALETTE.amber;
    ctx.fillText(phaseStatus, trackX, legY, trackW + valueW);

    ctx.restore();
  }

  const stopAnimation = animate((dt, elapsed) => {
    const { ctx, width, height } = stage;
    if (width <= 0 || height <= 0) {
      return;
    }

    if (state.raceActive) {
      // Advance 800ms simulation over ~1.6s wall-clock so boot phases are clearly legible
      state.raceClockMs += dt * 500;
      if (state.raceClockMs >= COLD_TOTAL_MS) {
        state.raceClockMs = COLD_TOTAL_MS;
        state.raceActive = false;
      }
    }

    drawBlueprintGrid(ctx, width, height, 24);

    const chartTop = 10;
    const coldPanelH = 118;
    const chartH = Math.max(190, height - coldPanelH - 28);

    drawCostChart(ctx, width, chartTop, chartH, elapsed);
    drawColdStartPanel(ctx, width, chartTop + chartH + 8, coldPanelH);
  });

  function destroy() {
    stopAnimation();
    stage.destroy();
    sliderInput.removeEventListener('input', handleSliderInput);
    btnColdStart.removeEventListener('click', handleTriggerColdStart);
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
