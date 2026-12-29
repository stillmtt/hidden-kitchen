/**
 * Chapter 12 — Not Too Many at Once (ch12-token-bucket.js)
 * Live Token Bucket Rate Limiter (capacity 10, refill 2 tokens/sec):
 *   - Controls: "Fire 1 Request" and "Fire Burst (12)"
 *   - Visual copper spout dripping 2 tokens/sec into a 10-token brass-accented tank
 *   - Amber requests consume 1 token and pass (200 OK)
 *   - Excess requests when empty deflect as coral "429 Too Many Requests" rejections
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
const BUCKET_CAPACITY = 10;
const REFILL_PER_SEC = 2.0; // 1 token every 0.5 seconds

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
 * Initialize Chapter 12 Token Bucket simulator.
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
    tokens: BUCKET_CAPACITY,
    passedCount: 0,
    rejectedCount: 0,
    burstQueue: 0,
    burstTimer: 0,
    packets: [], // Active request packets in flight
    drops: [], // Refill spout droplets
    dropPhase: 0,
    gateFlash429: 0,
    gateFlashPass: 0,
    nextReqId: 1
  };

  while (controls.firstChild) {
    controls.removeChild(controls.firstChild);
  }

  const btnSingle = createEl(
    doc,
    'button',
    {
      type: 'button',
      class: 'btn btn--primary'
    },
    'Fire 1 Request'
  );

  const btnBurst = createEl(
    doc,
    'button',
    {
      type: 'button',
      class: 'btn btn--danger'
    },
    'Fire Burst (12)'
  );

  const btnReset = createEl(
    doc,
    'button',
    {
      type: 'button',
      class: 'btn'
    },
    'Refill (10/10)'
  );

  controls.appendChild(btnSingle);
  controls.appendChild(btnBurst);
  controls.appendChild(btnReset);

  function spawnIncomingRequest() {
    const id = state.nextReqId;
    state.nextReqId += 1;
    state.packets.push({
      id,
      phase: 'inbound', // 'inbound' -> 'passed' | 'rejected'
      t: 0,
      decided: false,
      accepted: false
    });
  }

  function handleFireOne() {
    spawnIncomingRequest();
  }

  function handleFireBurst() {
    // Spawn 1st immediately, queue remaining 11 every 32ms (total 352ms < 500ms refill)
    spawnIncomingRequest();
    state.burstQueue += 11;
    state.burstTimer = 0.032;
  }

  function handleReset() {
    state.tokens = BUCKET_CAPACITY;
    state.passedCount = 0;
    state.rejectedCount = 0;
    state.burstQueue = 0;
    state.packets.length = 0;
    state.gateFlash429 = 0;
    state.gateFlashPass = 0;
  }

  btnSingle.addEventListener('click', handleFireOne);
  btnBurst.addEventListener('click', handleFireBurst);
  btnReset.addEventListener('click', handleReset);

  function drawHudCounters(ctx, w) {
    const padX = clamp(w * 0.035, 10, 20);
    const gap = 8;
    const cardW = (w - padX * 2 - gap * 2) / 3;
    const cardY = 10;
    const cardH = 38;

    const wholeTokens = Math.floor(state.tokens + 1e-6);
    const items = [
      {
        label: 'BUCKET RESERVE',
        val: `${wholeTokens} / ${BUCKET_CAPACITY}`,
        color: wholeTokens === 0 ? PALETTE.coral : PALETTE.teal
      },
      {
        label: 'PASSED (200 OK)',
        val: String(state.passedCount),
        color: PALETTE.amber
      },
      {
        label: 'SHED (HTTP 429)',
        val: String(state.rejectedCount),
        color: state.rejectedCount > 0 ? PALETTE.coral : PALETTE.muted
      }
    ];

    items.forEach((item, idx) => {
      const cx = padX + idx * (cardW + gap);
      ctx.save();
      traceRoundedRect(ctx, cx, cardY, cardW, cardH, 6);
      ctx.fillStyle = 'rgba(17, 23, 32, 0.92)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = item.color;
      ctx.globalAlpha = 0.5;
      ctx.stroke();
      ctx.globalAlpha = 1;

      ctx.font = `600 8.5px ${PALETTE.fontMono}`;
      ctx.fillStyle = PALETTE.muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(item.label, cx + 8, cardY + 6, cardW - 16);

      ctx.font = `700 13.5px ${PALETTE.fontMono}`;
      ctx.fillStyle = item.color;
      ctx.fillText(item.val, cx + 8, cardY + 19, cardW - 16);
      ctx.restore();
    });
  }

  function drawRefillSpoutAndTank(ctx, tankX, tankY, tankW, tankH) {
    const wholeTokens = Math.floor(state.tokens + 1e-6);
    const fractional = clamp(state.tokens - wholeTokens, 0, 1);
    const isFull = state.tokens >= BUCKET_CAPACITY - 0.001;

    // 1. Copper Refill Spout above tank
    const spoutCx = tankX + tankW / 2;
    const spoutY = tankY - 36;

    ctx.save();
    // Pipe stem
    traceRoundedRect(ctx, spoutCx - 38, spoutY, 76, 18, 4);
    ctx.fillStyle = PALETTE.elevated;
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = isFull ? 'rgba(154, 166, 178, 0.4)' : PALETTE.teal;
    ctx.stroke();

    // Nozzle
    ctx.fillStyle = isFull ? PALETTE.muted : PALETTE.teal;
    ctx.fillRect(spoutCx - 5, spoutY + 18, 10, 7);

    ctx.font = `700 9px ${PALETTE.fontMono}`;
    ctx.fillStyle = isFull ? PALETTE.muted : PALETTE.teal;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isFull ? 'SPOUT IDLE (FULL)' : '+2 TOKENS / SEC', spoutCx, spoutY + 9.5, 72);

    // Falling refill droplets when < 10 tokens
    if (!isFull) {
      const dropY = lerp(spoutY + 27, tankY + 8, state.dropPhase);
      ctx.beginPath();
      ctx.arc(spoutCx, dropY, 4, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.amber;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(spoutCx, dropY, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(245, 166, 35, 0.22)';
      ctx.fill();
    }

    // 2. Token Bucket Tank Body (open-top cross-section U-vessel)
    const borderAccent =
      state.gateFlash429 > 0.05
        ? PALETTE.coral
        : wholeTokens === 0
          ? PALETTE.coral
          : PALETTE.amber;

    traceRoundedRect(ctx, tankX, tankY, tankW, tankH, 10);
    ctx.fillStyle = 'rgba(15, 20, 27, 0.94)';
    ctx.fill();

    // Continuous ambient fluid level inside tank
    const fillRatio = clamp(state.tokens / BUCKET_CAPACITY, 0, 1);
    const fillH = Math.max(0, (tankH - 8) * fillRatio);
    if (fillH > 1) {
      ctx.save();
      traceRoundedRect(ctx, tankX + 3, tankY + 3, tankW - 6, tankH - 6, 7);
      ctx.clip();
      const grad = ctx.createLinearGradient(0, tankY + tankH - fillH, 0, tankY + tankH);
      grad.addColorStop(0, 'rgba(245, 166, 35, 0.22)');
      grad.addColorStop(1, 'rgba(79, 209, 197, 0.12)');
      ctx.fillStyle = grad;
      ctx.fillRect(tankX + 3, tankY + tankH - 4 - fillH, tankW - 6, fillH + 2);
      ctx.restore();
    }

    // Tank outer rim stroke
    traceRoundedRect(ctx, tankX, tankY, tankW, tankH, 10);
    ctx.lineWidth = 2;
    ctx.strokeStyle = borderAccent;
    ctx.stroke();

    // Brim capacity ticks along left wall
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.25)';
    ctx.lineWidth = 1;
    for (let row = 1; row < 5; row += 1) {
      const ty = tankY + (tankH / 5) * row;
      ctx.beginPath();
      ctx.moveTo(tankX + 2, ty);
      ctx.lineTo(tankX + 9, ty);
      ctx.stroke();
    }

    // 3. Ten Discrete Token Coins (2 columns × 5 rows, bottom-up)
    const cols = 2;
    const rows = 5;
    const padInnerX = 16;
    const padInnerY = 14;
    const cellW = (tankW - padInnerX * 2) / cols;
    const cellH = (tankH - padInnerY * 2) / rows;
    const coinR = Math.min(11, cellW * 0.34, cellH * 0.37);

    for (let i = 0; i < BUCKET_CAPACITY; i += 1) {
      const rowFromBottom = Math.floor(i / cols);
      const col = i % cols;
      const cx = tankX + padInnerX + col * cellW + cellW / 2;
      const cy = tankY + tankH - padInnerY - rowFromBottom * cellH - cellH / 2;

      if (i < wholeTokens) {
        // Active glowing amber token
        ctx.beginPath();
        ctx.arc(cx, cy, coinR + 3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(245, 166, 35, 0.18)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(cx, cy, coinR, 0, Math.PI * 2);
        ctx.fillStyle = PALETTE.amber;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = PALETTE.ink;
        ctx.stroke();

        ctx.font = `700 8.5px ${PALETTE.fontMono}`;
        ctx.fillStyle = PALETTE.bg;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('T', cx, cy + 0.5);
      } else if (i === wholeTokens && !isFull) {
        // Next token currently charging from the 2/s spout
        ctx.beginPath();
        ctx.arc(cx, cy, coinR, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(154, 166, 178, 0.25)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, coinR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * fractional);
        ctx.strokeStyle = PALETTE.teal;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      } else {
        // Empty slot
        ctx.beginPath();
        ctx.arc(cx, cy, coinR * 0.82, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(154, 166, 178, 0.16)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // Tank footer caption
    ctx.font = `700 9.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = wholeTokens === 0 ? PALETTE.coral : PALETTE.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(
      wholeTokens === 0 ? 'EMPTY — SHEDDING 429' : `CAP 10 · ${state.tokens.toFixed(1)} AVAIL`,
      spoutCx,
      tankY + tankH + 8,
      tankW + 44
    );

    ctx.restore();
  }

  const stopAnimation = animate((dt) => {
    const { ctx, width, height } = stage;
    if (width <= 0 || height <= 0) {
      return;
    }

    // 1. Update continuous 2 tokens/sec refill physics
    if (state.tokens < BUCKET_CAPACITY) {
      state.tokens = Math.min(BUCKET_CAPACITY, state.tokens + REFILL_PER_SEC * dt);
      state.dropPhase = (state.dropPhase + dt * REFILL_PER_SEC) % 1;
    } else {
      state.dropPhase = 0;
    }

    // 2. Drain burst queue at crisp 32ms spacing
    if (state.burstQueue > 0) {
      state.burstTimer -= dt;
      while (state.burstQueue > 0 && state.burstTimer <= 0) {
        spawnIncomingRequest();
        state.burstQueue -= 1;
        state.burstTimer += 0.032;
      }
    }

    // Decay gate flashes
    state.gateFlash429 = Math.max(0, state.gateFlash429 - dt * 2.6);
    state.gateFlashPass = Math.max(0, state.gateFlashPass - dt * 3.0);

    // 3. Advance packets & evaluate token gate
    const inboundSpeed = 3.4; // Reaches gate in ~0.29s
    const outboundSpeed = 1.85;
    for (let i = state.packets.length - 1; i >= 0; i -= 1) {
      const pkt = state.packets[i];
      if (pkt.phase === 'inbound') {
        pkt.t += dt * inboundSpeed;
        if (pkt.t >= 1) {
          pkt.t = 0;
          pkt.decided = true;
          if (state.tokens >= 1) {
            state.tokens -= 1;
            state.passedCount += 1;
            pkt.accepted = true;
            pkt.phase = 'passed';
            state.gateFlashPass = 1;
          } else {
            state.rejectedCount += 1;
            pkt.accepted = false;
            pkt.phase = 'rejected';
            state.gateFlash429 = 1;
          }
        }
      } else {
        pkt.t += dt * outboundSpeed;
        if (pkt.t >= 1) {
          state.packets.splice(i, 1);
        }
      }
    }

    // 4. Render Scene
    drawBlueprintGrid(ctx, width, height, 24);
    drawHudCounters(ctx, width);

    const padX = clamp(width * 0.035, 12, 22);
    const nodeW = clamp(width * 0.19, 68, 104);
    const tankW = clamp(width * 0.22, 86, 118);
    const tankH = 176;

    const clientX = padX;
    const tankX = Math.round(width * 0.44 - tankW / 2);
    const destX = width - padX - nodeW;

    const tankY = 104;
    const gateY = tankY + tankH * 0.5;

    // Client node (left)
    drawNodeBox(ctx, clientX, gateY - 26, nodeW, 52, 'Client', 'API Caller', PALETTE.amber);

    // Kitchen API node (upper-right — Passed 200 OK)
    const passY = tankY + 26;
    drawNodeBox(
      ctx,
      destX,
      passY - 25,
      nodeW,
      50,
      'Kitchen API',
      '200 OK · 1 Token',
      PALETTE.amber
    );

    // Load-Shed / 429 Rejection sink (lower-right — Coral 429)
    const rejectY = tankY + tankH - 22;
    drawNodeBox(
      ctx,
      destX,
      rejectY - 25,
      nodeW,
      50,
      'HTTP 429',
      'Too Many Req',
      PALETTE.coral
    );

    // Connector paths:
    // Inbound: Client -> Bucket Gate
    const inX1 = clientX + nodeW + 4;
    const inX2 = tankX - 4;
    drawArrow(ctx, inX1, gateY, inX2, gateY, PALETTE.amber, false);

    // Outbound Upper: Bucket Gate -> Kitchen API (Amber)
    const outX1 = tankX + tankW + 4;
    const outX2 = destX - 4;
    drawArrow(ctx, outX1, gateY - 14, outX2, passY, PALETTE.amber, false);

    // Outbound Lower: Bucket Gate -> 429 Reject Chute (Coral dashed)
    drawArrow(
      ctx,
      outX1,
      gateY + 14,
      outX2,
      rejectY,
      state.gateFlash429 > 0.05 ? PALETTE.coral : 'rgba(240, 100, 73, 0.45)',
      true
    );

    // Path Labels
    ctx.save();
    ctx.font = `600 9px ${PALETTE.fontMono}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = PALETTE.amber;
    ctx.fillText('Allow (-1 token)', (outX1 + outX2) / 2, passY - 31, outX2 - outX1 + 20);

    ctx.fillStyle = PALETTE.coral;
    ctx.fillText('Retry-After: 0.5s', (outX1 + outX2) / 2, rejectY + 33, outX2 - outX1 + 24);
    ctx.restore();

    // Draw Spout & Tank
    drawRefillSpoutAndTank(ctx, tankX, tankY, tankW, tankH);

    // Draw active request packets
    state.packets.forEach((pkt) => {
      if (pkt.phase === 'inbound') {
        drawPacket(ctx, inX1, gateY, inX2, gateY, pkt.t, PALETTE.ink, '');
      } else if (pkt.phase === 'passed') {
        drawPacket(ctx, outX1, gateY - 14, outX2, passY, pkt.t, PALETTE.amber, '200');
      } else {
        drawPacket(ctx, outX1, gateY + 14, outX2, rejectY, pkt.t, PALETTE.coral, '429');
      }
    });

    // Coral 429 alert banner when rejections occur
    if (state.gateFlash429 > 0.04) {
      ctx.save();
      ctx.globalAlpha = clamp(state.gateFlash429 * 1.15, 0, 1);
      const alertText = '429 Too Many Requests — Bucket Empty (0 tokens)';
      ctx.font = `700 10px ${PALETTE.fontMono}`;
      const pillW = Math.min(width - padX * 2, Math.ceil(ctx.measureText(alertText).width) + 22);
      const pillH = 22;
      const pillX = (width - pillW) / 2;
      const pillY = height - 30;

      traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 5);
      ctx.fillStyle = 'rgba(240, 100, 73, 0.2)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = PALETTE.coral;
      ctx.stroke();

      ctx.fillStyle = PALETTE.coral;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(alertText, width / 2, pillY + pillH / 2 + 0.5, pillW - 12);
      ctx.restore();
    }
  });

  function destroy() {
    stopAnimation();
    stage.destroy();
    btnSingle.removeEventListener('click', handleFireOne);
    btnBurst.removeEventListener('click', handleFireBurst);
    btnReset.removeEventListener('click', handleReset);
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
