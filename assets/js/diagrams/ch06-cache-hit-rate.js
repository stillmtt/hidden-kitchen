/**
 * Chapter 06 — The Fast Shelf: Redis Cache vs. Database Hit-Rate Cliff (ch06-cache-hit-rate.js)
 * Demonstrates 10,000 req/s flowing through Redis vs. Primary DB with an interactive
 * hit-rate slider (50%–99%, default 95%), showing DB load jumping 4× from 500/s (95%)
 * to 2,000/s (80%) alongside a live weighted average latency gauge.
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

const TOTAL_RPS = 10000;
const BASELINE_DB_RPS = 500; // DB load at 95% hit rate
const DB_SAFE_CAPACITY = 1500;
const REDIS_HIT_MS = 0.5;

function resolveElement(target) {
  if (!target) return null;
  if (typeof target === 'string') {
    return typeof document !== 'undefined' ? document.querySelector(target) : null;
  }
  return target;
}

/**
 * Compute downstream DB load and average latency metrics for a given hit rate percentage.
 * @param {number} hitPct - Cache hit percentage in [50, 99]
 */
function computeCacheMetrics(hitPct) {
  const clampedHit = clamp(Math.round(hitPct), 50, 99);
  const hitRatio = clampedHit / 100;
  const missRatio = 1 - hitRatio;
  const redisRps = Math.round(TOTAL_RPS * hitRatio);
  const dbRps = TOTAL_RPS - redisRps; // Exact: 500/s at 95%, 2,000/s at 80%

  // Disk DB latency climbs gently under safe capacity and rises nonlinearly under lock/IO contention
  const contentionLoad = Math.max(0, dbRps - BASELINE_DB_RPS) / 1000;
  const dbLatencyMs = 14 + Math.pow(contentionLoad, 1.45) * 12.5;
  const avgLatencyMs = hitRatio * REDIS_HIT_MS + missRatio * dbLatencyMs;

  return {
    hitPct: clampedHit,
    missPct: 100 - clampedHit,
    hitRatio,
    missRatio,
    redisRps,
    dbRps,
    multiplierVs95: dbRps / BASELINE_DB_RPS,
    dbLatencyMs,
    avgLatencyMs
  };
}

/**
 * Initialize the Chapter 06 Redis Cache Hit-Rate diagram.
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

  let hitPct = 95;
  let metrics = computeCacheMetrics(hitPct);

  // Smooth animated telemetry states
  let smoothDbRps = metrics.dbRps;
  let smoothAvgMs = metrics.avgLatencyMs;
  let smoothHitPct = metrics.hitPct;

  // Packet streams
  const lookupPackets = [];
  const hitReplyPackets = [];
  const missDbPackets = [];
  const backfillPackets = [];

  let lookupAcc = 0;
  let outcomeAcc = 0;

  // UI elements
  let sliderInput = null;
  let sliderOutput = null;
  const presetButtons = [];

  function setHitRate(nextPct) {
    hitPct = clamp(Math.round(Number(nextPct) || 95), 50, 99);
    metrics = computeCacheMetrics(hitPct);

    if (sliderInput && Number(sliderInput.value) !== hitPct) {
      sliderInput.value = String(hitPct);
    }
    if (sliderOutput) {
      sliderOutput.textContent = `${metrics.hitPct}% Hit · DB: ${metrics.dbRps.toLocaleString()}/s`;
      sliderOutput.style.color =
        metrics.dbRps > 2200
          ? PALETTE.coral
          : metrics.dbRps > 1000
            ? PALETTE.amber
            : PALETTE.teal;
    }
    for (let i = 0; i < presetButtons.length; i += 1) {
      const btn = presetButtons[i];
      const active = Number(btn.dataset.rate) === hitPct;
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
    label.setAttribute('for', 'ch06-hit-rate-slider');
    label.textContent = 'Cache Hit Rate (50% – 99%)';

    sliderOutput = document.createElement('output');
    sliderOutput.className = 'control-value';
    sliderOutput.setAttribute('for', 'ch06-hit-rate-slider');

    labelRow.appendChild(label);
    labelRow.appendChild(sliderOutput);

    sliderInput = document.createElement('input');
    sliderInput.type = 'range';
    sliderInput.id = 'ch06-hit-rate-slider';
    sliderInput.className = 'control-slider';
    sliderInput.min = '50';
    sliderInput.max = '99';
    sliderInput.step = '1';
    sliderInput.value = String(hitPct);
    sliderInput.addEventListener('input', (evt) => {
      setHitRate(evt.target.value);
    });

    sliderField.appendChild(labelRow);
    sliderField.appendChild(sliderInput);

    const presetGroup = document.createElement('div');
    presetGroup.className = 'control-group';

    const presets = [
      { rate: 99, label: '99%' },
      { rate: 95, label: '95% (500/s)' },
      { rate: 80, label: '80% (2,000/s)' },
      { rate: 50, label: '50%' }
    ];

    for (let i = 0; i < presets.length; i += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.dataset.rate = String(presets[i].rate);
      btn.textContent = presets[i].label;
      btn.addEventListener('click', () => setHitRate(presets[i].rate));
      presetButtons.push(btn);
      presetGroup.appendChild(btn);
    }

    controlsRoot.appendChild(sliderField);
    controlsRoot.appendChild(presetGroup);
  }

  setHitRate(95);

  function stepSimulation(dt) {
    const blend = clamp(dt * 8.5, 0, 1);
    smoothDbRps = lerp(smoothDbRps, metrics.dbRps, blend);
    smoothAvgMs = lerp(smoothAvgMs, metrics.avgLatencyMs, blend);
    smoothHitPct = lerp(smoothHitPct, metrics.hitPct, blend);

    // Steady 10,000 req/s lookup stream from App -> Redis
    lookupAcc += dt * 9;
    while (lookupAcc >= 1) {
      lookupAcc -= 1;
      lookupPackets.push({ t: 0, speed: 2.35 });
    }

    // Outcome packets split proportionally between fast Redis hits and slower DB misses
    outcomeAcc += dt * 11;
    while (outcomeAcc >= 1) {
      outcomeAcc -= 1;
      const isHit = Math.random() < metrics.hitRatio;
      if (isHit) {
        if (hitReplyPackets.length < 14) {
          hitReplyPackets.push({ t: 0, speed: 2.6 });
        }
      } else if (missDbPackets.length < 22) {
        missDbPackets.push({
          t: 0,
          speed: clamp(1.95 - metrics.missRatio * 0.85, 1.1, 1.95)
        });
      }
    }

    for (let i = lookupPackets.length - 1; i >= 0; i -= 1) {
      lookupPackets[i].t += dt * lookupPackets[i].speed;
      if (lookupPackets[i].t >= 1) {
        lookupPackets.splice(i, 1);
      }
    }

    for (let i = hitReplyPackets.length - 1; i >= 0; i -= 1) {
      hitReplyPackets[i].t += dt * hitReplyPackets[i].speed;
      if (hitReplyPackets[i].t >= 1) {
        hitReplyPackets.splice(i, 1);
      }
    }

    for (let i = missDbPackets.length - 1; i >= 0; i -= 1) {
      missDbPackets[i].t += dt * missDbPackets[i].speed;
      if (missDbPackets[i].t >= 1) {
        if (backfillPackets.length < 8 && Math.random() < 0.55) {
          backfillPackets.push({ t: 0, speed: 1.7 });
        }
        missDbPackets.splice(i, 1);
      }
    }

    for (let i = backfillPackets.length - 1; i >= 0; i -= 1) {
      backfillPackets[i].t += dt * backfillPackets[i].speed;
      if (backfillPackets[i].t >= 1) {
        backfillPackets.splice(i, 1);
      }
    }
  }

  function drawDbLoadCard(x, y, w, h, compact) {
    const dbRpsDisplay = Math.round(smoothDbRps);
    const mult = smoothDbRps / BASELINE_DB_RPS;
    const isCritical = smoothDbRps > 2200;
    const isWarning = smoothDbRps > 1000;
    const accent = isCritical ? PALETTE.coral : isWarning ? PALETTE.amber : PALETTE.teal;

    ctx.save();
    traceRoundedRect(ctx, x, y, w, h, 8);
    ctx.fillStyle = 'rgba(22, 29, 38, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.24)';
    ctx.stroke();

    // Header
    ctx.font = `600 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('DATABASE QPS (MISS SPILLOVER)', x + 12, y + 10);

    // Big DB load readout
    ctx.font = `700 ${compact ? '17px' : '21px'} ${PALETTE.fontMono}`;
    ctx.fillStyle = accent;
    ctx.fillText(`${dbRpsDisplay.toLocaleString()} req/s`, x + 12, y + 27);

    // Multiplier pill vs 95% baseline (500/s)
    const multText = `${mult.toFixed(1)}× vs 95%`;
    ctx.font = `600 10px ${PALETTE.fontMono}`;
    const pillW = Math.ceil(ctx.measureText(multText).width) + 12;
    const pillH = 18;
    const pillX = x + w - pillW - 12;
    const pillY = y + 28;

    traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 9);
    ctx.fillStyle = isCritical
      ? 'rgba(240, 100, 73, 0.16)'
      : isWarning
        ? 'rgba(245, 166, 35, 0.16)'
        : 'rgba(79, 209, 197, 0.15)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(multText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);

    // Progress bar (0 to 5,000 req/s)
    const barX = x + 12;
    const barY = y + h - 36;
    const barW = Math.max(40, w - 24);
    const barH = 10;

    traceRoundedRect(ctx, barX, barY, barW, barH, 5);
    ctx.fillStyle = '#0b0f15';
    ctx.fill();
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.2)';
    ctx.stroke();

    const fillW = clamp(smoothDbRps / 5000, 0.02, 1) * barW;
    traceRoundedRect(ctx, barX, barY, fillW, barH, 5);
    ctx.fillStyle = accent;
    ctx.fill();

    // Safe capacity threshold tick at 1,500/s
    const capX = barX + (DB_SAFE_CAPACITY / 5000) * barW;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(capX, barY - 3);
    ctx.lineTo(capX, barY + barH + 3);
    ctx.stroke();

    // Scale captions
    ctx.font = `500 9.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('500/s @95%', barX, barY + barH + 6);

    ctx.textAlign = 'right';
    ctx.fillText('5,000/s @50%', barX + barW, barY + barH + 6);

    ctx.restore();
  }

  function drawLatencyGaugeCard(x, y, w, h, compact) {
    const isCritical = smoothAvgMs > 15;
    const isWarning = smoothAvgMs > 3;
    const accent = isCritical ? PALETTE.coral : isWarning ? PALETTE.amber : PALETTE.teal;

    ctx.save();
    traceRoundedRect(ctx, x, y, w, h, 8);
    ctx.fillStyle = 'rgba(22, 29, 38, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.24)';
    ctx.stroke();

    ctx.font = `600 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('AVG RESPONSE LATENCY', x + 12, y + 10);

    // Semicircular gauge geometry
    const cx = x + w * 0.5;
    const cy = y + h - 30;
    const radius = clamp(Math.min(w * 0.34, h - 58), 34, 54);

    // Map latency onto [0, 1] using smooth square-root compression (0.5 ms -> 65 ms)
    const norm = clamp(Math.sqrt(Math.max(0, smoothAvgMs - 0.4) / 62), 0, 1);

    // Background track zones (PI to 2*PI)
    const bands = [
      { from: 0, to: 0.24, color: 'rgba(79, 209, 197, 0.32)' },
      { from: 0.24, to: 0.52, color: 'rgba(245, 166, 35, 0.32)' },
      { from: 0.52, to: 1, color: 'rgba(240, 100, 73, 0.32)' }
    ];

    ctx.lineCap = 'butt';
    for (let i = 0; i < bands.length; i += 1) {
      ctx.beginPath();
      ctx.arc(
        cx,
        cy,
        radius,
        Math.PI + bands[i].from * Math.PI,
        Math.PI + bands[i].to * Math.PI
      );
      ctx.strokeStyle = bands[i].color;
      ctx.lineWidth = 8;
      ctx.stroke();
    }

    // Active gauge sweep
    ctx.beginPath();
    ctx.arc(cx, cy, radius, Math.PI, Math.PI + Math.max(0.03, norm) * Math.PI);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 8;
    ctx.stroke();

    // Needle
    const needleAngle = Math.PI + norm * Math.PI;
    const tipX = cx + Math.cos(needleAngle) * (radius - 4);
    const tipY = cy + Math.sin(needleAngle) * (radius - 4);

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(tipX, tipY);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();

    // Numeric readout centered beneath/inside dial
    const formattedMs =
      smoothAvgMs < 10 ? `${smoothAvgMs.toFixed(2)} ms` : `${smoothAvgMs.toFixed(1)} ms`;
    ctx.font = `700 ${compact ? '13.5px' : '15px'} ${PALETTE.fontMono}`;
    ctx.fillStyle = accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(formattedMs, cx, cy - 8);

    // Sub-caption showing Hit vs Miss cost
    ctx.font = `500 9.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textBaseline = 'top';
    ctx.fillText(
      `RAM ${REDIS_HIT_MS}ms · Disk ${Math.round(metrics.dbLatencyMs)}ms`,
      cx,
      cy + 8
    );

    ctx.restore();
  }

  const stopAnimation = animate((dt) => {
    const w = view.width;
    const h = view.height;
    const compact = w < 480;

    stepSimulation(dt);
    drawBlueprintGrid(ctx, w, h, 24);

    const padX = compact ? 12 : 20;
    const boxW = compact ? 114 : clamp(Math.round(w * 0.28), 132, 168);
    const boxH = 62;

    // Architecture node coordinates
    const appBox = {
      x: padX,
      y: 78,
      w: boxW,
      h: boxH
    };
    const redisBox = {
      x: w - padX - boxW,
      y: 22,
      w: boxW,
      h: boxH
    };
    const dbBox = {
      x: w - padX - boxW,
      y: 142,
      w: boxW,
      h: boxH
    };

    const dbAccent =
      smoothDbRps > 2200
        ? PALETTE.coral
        : smoothDbRps > 1000
          ? PALETTE.amber
          : PALETTE.teal;

    // 1. Lookup arrow: App Fleet -> Redis Cache (top path)
    const appOutX = appBox.x + appBox.w;
    const appTopY = appBox.y + 18;
    const redisInX = redisBox.x;
    const redisTopY = redisBox.y + 22;
    drawArrow(ctx, appOutX + 2, appTopY, redisInX - 4, redisTopY, PALETTE.amber, false);

    // 2. Fast HIT return arrow: Redis Cache -> App Fleet
    const redisHitOutY = redisBox.y + 44;
    const appHitInY = appBox.y + 36;
    drawArrow(ctx, redisInX - 2, redisHitOutY, appOutX + 4, appHitInY, PALETTE.teal, false);

    // 3. Cache MISS spillover pipe: App/Redis -> Primary Database (thickness scales with miss rate!)
    const missStartX = appBox.x + appBox.w;
    const missStartY = appBox.y + appBox.h - 10;
    const dbInX = dbBox.x;
    const dbInY = dbBox.y + dbBox.h / 2;

    const pipeWidth = clamp(1.5 + ((100 - smoothHitPct) / 50) * 8.5, 1.6, 10);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(missStartX + 2, missStartY);
    ctx.lineTo(dbInX - 8, dbInY);
    ctx.strokeStyle = dbAccent;
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = pipeWidth + 5;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = pipeWidth;
    ctx.stroke();
    ctx.restore();
    drawArrow(ctx, missStartX + 2, missStartY, dbInX - 3, dbInY, dbAccent, false);

    // 4. Cache-aside backfill line: Primary DB -> Redis (SET + TTL)
    const dbTopX = dbBox.x + dbBox.w * 0.52;
    const dbTopY = dbBox.y;
    const redisBottomY = redisBox.y + redisBox.h;
    drawArrow(ctx, dbTopX, dbTopY - 2, dbTopX, redisBottomY + 4, 'rgba(79, 209, 197, 0.55)', [4, 4]);

    // Mid-pipe labels
    ctx.save();
    ctx.font = `600 10px ${PALETTE.fontMono}`;
    ctx.textAlign = 'center';

    const hitMidX = (appOutX + redisInX) / 2;
    const hitMidY = (appHitInY + redisHitOutY) / 2 + 12;
    ctx.fillStyle = PALETTE.teal;
    ctx.fillText(`HIT ${metrics.hitPct}% (0.5 ms)`, hitMidX, hitMidY);

    const missMidX = (missStartX + dbInX) / 2 - 6;
    const missMidY = (missStartY + dbInY) / 2 + 16;
    ctx.fillStyle = dbAccent;
    ctx.fillText(`MISS ${metrics.missPct}% → DB`, missMidX, missMidY);

    if (!compact) {
      ctx.fillStyle = PALETTE.muted;
      ctx.textAlign = 'left';
      ctx.fillText('SET + TTL', dbTopX + 8, (dbTopY + redisBottomY) / 2 + 3);
    }
    ctx.restore();

    // Animated packets along all 4 segments
    for (let i = 0; i < lookupPackets.length; i += 1) {
      drawPacket(
        ctx,
        appOutX + 2,
        appTopY,
        redisInX - 4,
        redisTopY,
        lookupPackets[i].t,
        PALETTE.amber
      );
    }

    for (let i = 0; i < hitReplyPackets.length; i += 1) {
      drawPacket(
        ctx,
        redisInX - 2,
        redisHitOutY,
        appOutX + 4,
        appHitInY,
        hitReplyPackets[i].t,
        PALETTE.teal
      );
    }

    for (let i = 0; i < missDbPackets.length; i += 1) {
      drawPacket(
        ctx,
        missStartX + 2,
        missStartY,
        dbInX - 4,
        dbInY,
        missDbPackets[i].t,
        dbAccent,
        i === 0 && !compact && metrics.missPct >= 15 ? 'MISS' : ''
      );
    }

    for (let i = 0; i < backfillPackets.length; i += 1) {
      drawPacket(
        ctx,
        dbTopX,
        dbTopY - 2,
        dbTopX,
        redisBottomY + 4,
        backfillPackets[i].t,
        PALETTE.teal
      );
    }

    // Service station boxes
    drawNodeBox(
      ctx,
      appBox.x,
      appBox.y,
      appBox.w,
      appBox.h,
      'App Fleet',
      '10,000 req/s',
      PALETTE.amber
    );

    drawNodeBox(
      ctx,
      redisBox.x,
      redisBox.y,
      redisBox.w,
      redisBox.h,
      'Redis Cache',
      `${metrics.redisRps.toLocaleString()}/s RAM`,
      PALETTE.teal
    );

    drawNodeBox(
      ctx,
      dbBox.x,
      dbBox.y,
      dbBox.w,
      dbBox.h,
      'Primary DB',
      `${Math.round(smoothDbRps).toLocaleString()}/s Disk`,
      dbAccent
    );

    // Bottom telemetry cards: DB Load Meter + Average Latency Gauge
    const dashY = 224;
    const dashH = h - dashY - 12;
    const cardGap = compact ? 8 : 14;
    const leftW = Math.floor((w - padX * 2 - cardGap) * 0.54);
    const rightW = w - padX * 2 - cardGap - leftW;

    drawDbLoadCard(padX, dashY, leftW, dashH, compact);
    drawLatencyGaugeCard(padX + leftW + cardGap, dashY, rightW, dashH, compact);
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
