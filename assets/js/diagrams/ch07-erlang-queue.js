/**
 * Chapter 07 — Take a Number: Erlang Queueing & Wait-Time Cliff (ch07-erlang-queue.js)
 * Plots the live utilization vs. wait-time ratio curve W = u / (1 - u) across 10%–99%
 * worker utilization, highlighting 1x (50%) -> 4x (80%) -> 9x (90%) -> 99x (99%)
 * while animating live ticket queue buildup in front of a worker station.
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

const LANDMARKS = [
  { pct: 50, ratio: 1, label: '1x' },
  { pct: 80, ratio: 4, label: '4x' },
  { pct: 90, ratio: 9, label: '9x' },
  { pct: 99, ratio: 99, label: '99x' }
];

function resolveElement(target) {
  if (!target) return null;
  if (typeof target === 'string') {
    return typeof document !== 'undefined' ? document.querySelector(target) : null;
  }
  return target;
}

/**
 * Compute exact u / (1 - u) wait ratio from integer utilization percent in [10, 99].
 * Using pct / (100 - pct) avoids IEEE-754 precision drift at 99% (exact 99).
 * @param {number} pct
 * @returns {number}
 */
function calcWaitRatio(pct) {
  const safePct = clamp(pct, 1, 99.5);
  return safePct / (100 - safePct);
}

/**
 * Format wait-time multiplier cleanly (exact integers like 1x, 4x, 9x, 99x).
 * @param {number} ratio
 * @returns {string}
 */
function formatMultiplier(ratio) {
  if (Math.abs(ratio - Math.round(ratio)) < 0.015) {
    return `${Math.round(ratio)}x`;
  }
  if (ratio < 1) {
    return `${ratio.toFixed(2)}x`;
  }
  if (ratio < 10) {
    return `${ratio.toFixed(1)}x`;
  }
  return `${Math.round(ratio)}x`;
}

/**
 * Initialize the Chapter 07 Erlang Queue utilization curve diagram.
 * @param {HTMLCanvasElement|string} canvas
 * @param {HTMLElement|string} [controlsEl]
 * @returns {{ destroy: () => void } | null}
 */
export function init(canvas, controlsEl) {
  const canvasEl = resolveElement(canvas);
  const controlsRoot = resolveElement(controlsEl);
  if (!canvasEl) {
    return null;
  }

  if (typeof canvasEl.__hkDestroy === 'function') {
    canvasEl.__hkDestroy();
  }

  const view = setupCanvas(canvasEl);
  const { ctx } = view;

  let utilPct = 50;
  let smoothPct = 50;
  let displayYMax = 16;
  let smoothQueueDepth = 1;
  let workerCycle = 0;

  // Live packet animations along the lower producer -> queue -> worker lane
  const arrivalPackets = [];
  const ackPackets = [];
  let arrivalAcc = 0;
  let ackAcc = 0;

  // Control elements
  let sliderInput = null;
  let sliderOutput = null;
  const presetButtons = [];

  function getAccentForPct(pct) {
    if (pct >= 90) return PALETTE.coral;
    if (pct >= 76) return PALETTE.amber;
    return PALETTE.teal;
  }

  function setUtilization(nextPct) {
    utilPct = clamp(Math.round(Number(nextPct) || 50), 10, 99);
    const ratio = calcWaitRatio(utilPct);
    const accent = getAccentForPct(utilPct);

    if (sliderInput && Number(sliderInput.value) !== utilPct) {
      sliderInput.value = String(utilPct);
    }
    if (sliderOutput) {
      sliderOutput.textContent = `${utilPct}% busy → ${formatMultiplier(ratio)} wait`;
      sliderOutput.style.color = accent;
    }
    for (let i = 0; i < presetButtons.length; i += 1) {
      const btn = presetButtons[i];
      const active = Number(btn.dataset.pct) === utilPct;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  if (controlsRoot) {
    while (controlsRoot.firstChild) {
      controlsRoot.removeChild(controlsRoot.firstChild);
    }

    const sliderField = document.createElement('div');
    sliderField.className = 'control-field control-field--slider';

    const labelRow = document.createElement('div');
    labelRow.className = 'control-label-row';

    const label = document.createElement('label');
    label.setAttribute('for', 'ch07-utilization-slider');
    label.textContent = 'Worker Utilization (10% – 99%)';

    sliderOutput = document.createElement('output');
    sliderOutput.className = 'control-value';
    sliderOutput.setAttribute('for', 'ch07-utilization-slider');

    labelRow.appendChild(label);
    labelRow.appendChild(sliderOutput);

    sliderInput = document.createElement('input');
    sliderInput.type = 'range';
    sliderInput.id = 'ch07-utilization-slider';
    sliderInput.className = 'control-slider';
    sliderInput.min = '10';
    sliderInput.max = '99';
    sliderInput.step = '1';
    sliderInput.value = String(utilPct);
    sliderInput.addEventListener('input', (evt) => {
      setUtilization(evt.target.value);
    });

    sliderField.appendChild(labelRow);
    sliderField.appendChild(sliderInput);

    const presetGroup = document.createElement('div');
    presetGroup.className = 'control-group';

    for (let i = 0; i < LANDMARKS.length; i += 1) {
      const item = LANDMARKS[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.dataset.pct = String(item.pct);
      btn.textContent = `${item.pct}% (${item.label})`;
      btn.addEventListener('click', () => setUtilization(item.pct));
      presetButtons.push(btn);
      presetGroup.appendChild(btn);
    }

    controlsRoot.appendChild(sliderField);
    controlsRoot.appendChild(presetGroup);
  }

  setUtilization(50);

  function stepSimulation(dt, elapsed) {
    const blend = clamp(dt * 9, 0, 1);
    smoothPct = lerp(smoothPct, utilPct, blend);

    const liveRatio = calcWaitRatio(smoothPct);

    // Keep 1x..9x clearly legible below 90%, smoothly expanding Y scale up to 105x toward 99%
    const targetYMax =
      utilPct <= 90 ? 16 : clamp(Math.ceil(calcWaitRatio(utilPct) * 1.07), 16, 105);
    displayYMax = lerp(displayYMax, targetYMax, clamp(dt * 6.5, 0, 1));

    // Queue depth tracks wait multiplier with subtle arrival jitter when busy
    const burstWave = smoothPct > 65 ? Math.sin(elapsed * 3.1) * (smoothPct / 100) * 0.65 : 0;
    const desiredDepth = Math.max(0, liveRatio + burstWave);
    smoothQueueDepth = lerp(smoothQueueDepth, desiredDepth, clamp(dt * 5.5, 0, 1));

    // Worker service progress ring speed
    workerCycle = (workerCycle + dt * (0.7 + (smoothPct / 100) * 2.2)) % 1;

    // Producer arrivals scale directly with utilization u
    const arrivalRate = 1.4 + (smoothPct / 100) * 9.5;
    arrivalAcc += dt * arrivalRate;
    while (arrivalAcc >= 1) {
      arrivalAcc -= 1;
      if (arrivalPackets.length < 14) {
        arrivalPackets.push({ t: 0, speed: 2.5 });
      }
    }

    for (let i = arrivalPackets.length - 1; i >= 0; i -= 1) {
      arrivalPackets[i].t += dt * arrivalPackets[i].speed;
      if (arrivalPackets[i].t >= 1) {
        arrivalPackets.splice(i, 1);
      }
    }

    // Completed ACKs leave the worker capped by worker capacity
    const serviceRate = Math.min(arrivalRate, 1.4 + 0.94 * 8.6);
    ackAcc += dt * serviceRate * 0.55;
    while (ackAcc >= 1) {
      ackAcc -= 1;
      if (ackPackets.length < 8) {
        ackPackets.push({ t: 0, speed: 2.3 });
      }
    }

    for (let i = ackPackets.length - 1; i >= 0; i -= 1) {
      ackPackets[i].t += dt * ackPackets[i].speed;
      if (ackPackets[i].t >= 1) {
        ackPackets.splice(i, 1);
      }
    }
  }

  function drawErlangCurveChart(x, y, w, h, compact) {
    const plotLeft = x + (compact ? 38 : 46);
    const plotRight = x + w - 16;
    const plotTop = y + 26;
    const plotBottom = y + h - 26;
    const plotW = Math.max(80, plotRight - plotLeft);
    const plotH = Math.max(80, plotBottom - plotTop);

    const mapX = (pctVal) => plotLeft + (pctVal / 100) * plotW;
    const mapY = (ratioVal) => plotBottom - (ratioVal / displayYMax) * plotH;

    ctx.save();

    // Chart card frame
    traceRoundedRect(ctx, x, y, w, h, 8);
    ctx.fillStyle = 'rgba(22, 29, 38, 0.86)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.22)';
    ctx.stroke();

    // Chart title + live formula readout
    const exactRatio = calcWaitRatio(utilPct);
    const liveAccent = getAccentForPct(utilPct);

    ctx.font = `600 10.5px ${PALETTE.fontMono}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText('WAIT MULTIPLIER: W = u / (1 − u)', x + 12, y + 8);

    ctx.textAlign = 'right';
    ctx.fillStyle = liveAccent;
    const uDec = (utilPct / 100).toFixed(2);
    const idleDec = ((100 - utilPct) / 100).toFixed(2);
    ctx.fillText(
      compact
        ? `u=${utilPct}% → ${formatMultiplier(exactRatio)}`
        : `${uDec} / ${idleDec} = ${formatMultiplier(exactRatio)} wait`,
      x + w - 12,
      y + 8
    );

    // Shaded saturation cliff zone (85% - 100%)
    const cliffX = mapX(85);
    ctx.fillStyle = 'rgba(240, 100, 73, 0.08)';
    ctx.fillRect(cliffX, plotTop, plotRight - cliffX, plotH);

    // Horizontal Y-axis grid ticks
    const yTicks =
      displayYMax <= 20
        ? [0, 1, 4, 9, 15]
        : displayYMax <= 55
          ? [0, 9, 25, 45]
          : [0, 9, 25, 50, 99];

    ctx.font = `500 9.5px ${PALETTE.fontMono}`;
    for (let i = 0; i < yTicks.length; i += 1) {
      const val = yTicks[i];
      if (val > displayYMax) continue;
      const py = mapY(val);

      ctx.beginPath();
      ctx.moveTo(plotLeft, py);
      ctx.lineTo(plotRight, py);
      ctx.strokeStyle = val === 0 ? 'rgba(154, 166, 178, 0.4)' : 'rgba(154, 166, 178, 0.13)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = PALETTE.muted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${val}x`, plotLeft - 6, py);
    }

    // X-axis utilization ticks
    const xTicks = [10, 50, 80, 90, 99];
    for (let i = 0; i < xTicks.length; i += 1) {
      const pct = xTicks[i];
      const px = mapX(pct);

      ctx.beginPath();
      ctx.moveTo(px, plotTop);
      ctx.lineTo(px, plotBottom);
      ctx.strokeStyle = 'rgba(154, 166, 178, 0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = pct === utilPct ? liveAccent : PALETTE.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`${pct}%`, px, plotBottom + 6);
    }

    // Vertical asymptote at u = 100%
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(240, 100, 73, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(plotRight, plotTop);
    ctx.lineTo(plotRight, plotBottom);
    ctx.stroke();
    ctx.restore();

    // Clipped curve & area fill
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotLeft, plotTop, plotW, plotH);
    ctx.clip();

    // Area under curve up to current utilization
    ctx.beginPath();
    ctx.moveTo(mapX(0), plotBottom);
    for (let p = 0; p <= smoothPct; p += 0.5) {
      const r = p === 0 ? 0 : calcWaitRatio(p);
      ctx.lineTo(mapX(p), mapY(r));
    }
    ctx.lineTo(mapX(smoothPct), plotBottom);
    ctx.closePath();
    const grad = ctx.createLinearGradient(plotLeft, 0, plotRight, 0);
    grad.addColorStop(0, 'rgba(79, 209, 197, 0.16)');
    grad.addColorStop(0.76, 'rgba(245, 166, 35, 0.2)');
    grad.addColorStop(1, 'rgba(240, 100, 73, 0.28)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Full mathematical curve u / (1 - u) from 0% to 99.4%
    ctx.beginPath();
    for (let p = 0; p <= 99.4; p += 0.4) {
      const r = p === 0 ? 0 : calcWaitRatio(p);
      const px = mapX(p);
      const py = mapY(r);
      if (p === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    }
    const strokeGrad = ctx.createLinearGradient(plotLeft, 0, plotRight, 0);
    strokeGrad.addColorStop(0, PALETTE.teal);
    strokeGrad.addColorStop(0.75, PALETTE.amber);
    strokeGrad.addColorStop(0.92, PALETTE.coral);
    ctx.strokeStyle = strokeGrad;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Reference landmark pins (50% -> 1x, 80% -> 4x, 90% -> 9x, 99% -> 99x)
    for (let i = 0; i < LANDMARKS.length; i += 1) {
      const lm = LANDMARKS[i];
      if (lm.ratio > displayYMax * 1.02) continue;
      const lx = mapX(lm.pct);
      const ly = mapY(lm.ratio);

      ctx.beginPath();
      ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.bg;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = getAccentForPct(lm.pct);
      ctx.stroke();
    }

    ctx.restore();

    // Active operating point crosshair & callout pill
    const curRatio = calcWaitRatio(smoothPct);
    const curX = mapX(smoothPct);
    const curY = clamp(mapY(curRatio), plotTop + 2, plotBottom);

    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = liveAccent;
    ctx.globalAlpha = 0.65;
    ctx.beginPath();
    ctx.moveTo(curX, curY);
    ctx.lineTo(curX, plotBottom);
    ctx.moveTo(plotLeft, curY);
    ctx.lineTo(curX, curY);
    ctx.stroke();
    ctx.restore();

    // Glowing active dot
    ctx.save();
    ctx.beginPath();
    ctx.arc(curX, curY, 9, 0, Math.PI * 2);
    ctx.fillStyle = liveAccent;
    ctx.globalAlpha = 0.24;
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(curX, curY, 4.8, 0, Math.PI * 2);
    ctx.fillStyle = liveAccent;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = PALETTE.ink;
    ctx.stroke();

    // Floating badge next to active dot
    const badgeText = `${utilPct}% → ${formatMultiplier(exactRatio)}`;
    ctx.font = `700 10.5px ${PALETTE.fontMono}`;
    const pillW = Math.ceil(ctx.measureText(badgeText).width) + 12;
    const pillH = 20;
    const placeLeft = curX + pillW + 14 > plotRight;
    const pillX = placeLeft ? curX - pillW - 10 : curX + 10;
    const pillY = clamp(curY - pillH - 6, plotTop + 2, plotBottom - pillH - 4);

    traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 5);
    ctx.fillStyle = 'rgba(15, 20, 27, 0.94)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = liveAccent;
    ctx.stroke();

    ctx.fillStyle = liveAccent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
    ctx.restore();

    ctx.restore();
  }

  function drawTicketQueueLane(x, y, w, h, compact) {
    const accent = getAccentForPct(utilPct);

    ctx.save();
    traceRoundedRect(ctx, x, y, w, h, 8);
    ctx.fillStyle = 'rgba(22, 29, 38, 0.9)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.22)';
    ctx.stroke();

    const prodW = compact ? 74 : 96;
    const workerW = compact ? 84 : 112;
    const boxH = 54;
    const centerY = y + h / 2 + 6;
    const boxY = centerY - boxH / 2;

    const prodX = x + 10;
    const workerX = x + w - workerW - 10;

    // Queue rail sits between Producer and Worker
    const railX = prodX + prodW + (compact ? 22 : 34);
    const railW = Math.max(76, workerX - railX - (compact ? 22 : 34));
    const railH = 34;
    const railY = centerY - railH / 2;

    // Lane header
    const displayTickets = Math.max(0, Math.round(smoothQueueDepth));
    ctx.font = `600 10px ${PALETTE.fontMono}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText('LIVE BROKER TICKET RAIL', x + 12, y + 8);

    ctx.textAlign = 'right';
    ctx.fillStyle = accent;
    ctx.fillText(
      `QUEUE DEPTH: ~${displayTickets} ${displayTickets === 1 ? 'ticket' : 'tickets'}`,
      x + w - 12,
      y + 8
    );

    // Connector arrows: Producer -> Queue Rail -> Worker -> Ack
    drawArrow(ctx, prodX + prodW + 2, centerY, railX - 3, centerY, PALETTE.amber, false);
    drawArrow(ctx, railX + railW + 2, centerY, workerX - 3, centerY, accent, false);

    // Animated incoming packets
    for (let i = 0; i < arrivalPackets.length; i += 1) {
      drawPacket(
        ctx,
        prodX + prodW + 2,
        centerY,
        railX - 4,
        centerY,
        arrivalPackets[i].t,
        PALETTE.amber
      );
    }

    // Ticket Queue Rail container
    traceRoundedRect(ctx, railX, railY, railW, railH, 6);
    ctx.fillStyle = '#0b0f15';
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.75;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Individual waiting ticket slips queued from right (head of line) to left (tail)
    const slotPitch = 9;
    const padInner = 6;
    const maxSlots = Math.max(4, Math.floor((railW - padInner * 2) / slotPitch));
    const visibleTickets = clamp(displayTickets, 0, maxSlots);

    for (let i = 0; i < visibleTickets; i += 1) {
      const slotX = railX + railW - padInner - (i + 1) * slotPitch + 2;
      const slotY = railY + 6;
      const slotW = 6;
      const slotH = railH - 12;

      const ticketColor =
        i > maxSlots * 0.68
          ? PALETTE.coral
          : i > maxSlots * 0.32
            ? PALETTE.amber
            : PALETTE.teal;

      traceRoundedRect(ctx, slotX, slotY, slotW, slotH, 2);
      ctx.fillStyle = ticketColor;
      ctx.fill();
    }

    if (displayTickets === 0) {
      ctx.font = `500 10px ${PALETTE.fontMono}`;
      ctx.fillStyle = PALETTE.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('0 waiting · instant pass', railX + railW / 2, centerY);
    } else if (displayTickets > maxSlots) {
      // Overflow badge when backlog explodes (e.g. 99x wait!)
      const extra = displayTickets - maxSlots;
      const ovText = `+${extra}`;
      ctx.font = `700 10px ${PALETTE.fontMono}`;
      const ovW = Math.ceil(ctx.measureText(ovText).width) + 10;
      const ovH = 18;
      const ovX = railX + 6;
      const ovY = centerY - ovH / 2;

      traceRoundedRect(ctx, ovX, ovY, ovW, ovH, 4);
      ctx.fillStyle = 'rgba(240, 100, 73, 0.92)';
      ctx.fill();

      ctx.fillStyle = PALETTE.bg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ovText, ovX + ovW / 2, ovY + ovH / 2 + 0.5);
    }

    // Producer & Worker nodes
    drawNodeBox(
      ctx,
      prodX,
      boxY,
      prodW,
      boxH,
      compact ? 'Ingress' : 'Producers',
      `λ = ${utilPct}/s`,
      PALETTE.amber
    );

    drawNodeBox(
      ctx,
      workerX,
      boxY,
      workerW,
      boxH,
      'Worker',
      `${utilPct}% Busy`,
      accent
    );

    // Animated activity bar along bottom inside Worker box
    const progW = (workerW - 18) * (utilPct / 100);
    traceRoundedRect(ctx, workerX + 9, boxY + boxH - 8, workerW - 18, 3.5, 1.5);
    ctx.fillStyle = '#0b0f15';
    ctx.fill();

    traceRoundedRect(ctx, workerX + 9, boxY + boxH - 8, Math.max(4, progW), 3.5, 1.5);
    ctx.fillStyle = accent;
    ctx.fill();

    // ACK pulse indicator on top-right of Worker
    if (ackPackets.length > 0) {
      const pulseAlpha = clamp(1 - ackPackets[0].t, 0, 1);
      ctx.font = `700 9.5px ${PALETTE.fontMono}`;
      ctx.fillStyle = `rgba(79, 209, 197, ${pulseAlpha.toFixed(3)})`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText('ACK ✓', workerX + workerW - 6, boxY - 3);
    }

    ctx.restore();
  }

  const stopAnimation = animate((dt, elapsed) => {
    const w = view.width;
    const h = view.height;
    const compact = w < 480;
    const padX = compact ? 10 : 16;

    stepSimulation(dt, elapsed);
    drawBlueprintGrid(ctx, w, h, 24);

    const chartY = 10;
    const chartH = Math.round(h * 0.6);
    const laneY = chartY + chartH + 10;
    const laneH = h - laneY - 10;

    drawErlangCurveChart(padX, chartY, w - padX * 2, chartH, compact);
    drawTicketQueueLane(padX, laneY, w - padX * 2, laneH, compact);
  });

  function destroy() {
    stopAnimation();
    view.destroy();
    delete canvasEl.__hkDestroy;
  }

  canvasEl.__hkDestroy = destroy;
  return { destroy };
}

function autoInit() {
  if (typeof document === 'undefined') return;
  const canvas = document.querySelector('#diagram-canvas');
  const controls = document.querySelector('#diagram-controls');
  if (canvas) {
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
