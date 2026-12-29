/**
 * Chapter 11 — Charging Only Once (ch11-idempotency-key.js)
 * Animated sequence diagram of a $25 payment:
 *   - 09:00:00: Client sends POST /charges ($25); server commits $25 to ledger
 *   - 09:00:02: 200 OK reply drops in transit before reaching the client
 *   - 09:00:11: Client retries after timeout/backoff
 *   - Toggle "Use Idempotency Key K" on/off to compare Charged Once ($25) vs. Double-Charged ($50)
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

// Normalized animation timeline (seconds)
const CYCLE_DURATION = 9.2;
const T_REQ1_START = 0.2;
const T_REQ1_ARRIVE = 1.15;
const T_LEDGER1_DONE = 1.95;
const T_DROP_START = 2.0;
const T_DROP_HIT = 2.95; // 09:00:02 network drop
const T_BACKOFF_END = 4.65; // Waiting until 09:00:11
const T_RETRY_ARRIVE = 5.65; // Retry reaches Payment API
const T_OUTCOME_DONE = 6.55; // Cached hit OR 2nd ledger charge complete
const T_REPLY2_ARRIVE = 7.45; // Final 200 OK reaches Client (hold until 9.2s)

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

function formatSimClock(t) {
  if (t < T_DROP_START) {
    const sec = clamp(Math.floor(((t - T_REQ1_START) / (T_DROP_START - T_REQ1_START)) * 2), 0, 1);
    return `09:00:0${sec}`;
  }
  if (t < T_DROP_HIT + 0.15) {
    return '09:00:02';
  }
  if (t < T_BACKOFF_END) {
    const ratio = clamp((t - T_DROP_HIT) / (T_BACKOFF_END - T_DROP_HIT), 0, 1);
    const sec = Math.min(10, 2 + Math.floor(ratio * 9));
    return `09:00:${String(sec).padStart(2, '0')}`;
  }
  if (t < T_OUTCOME_DONE) {
    return '09:00:11';
  }
  return '09:00:12';
}

function drawDropCross(ctx, x, y, pulse = 1) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 11 * pulse, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(240, 100, 73, 0.22)';
  ctx.fill();

  ctx.strokeStyle = PALETTE.coral;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  const r = 5.5;
  ctx.beginPath();
  ctx.moveTo(x - r, y - r);
  ctx.lineTo(x + r, y + r);
  ctx.moveTo(x + r, y - r);
  ctx.lineTo(x - r, y + r);
  ctx.stroke();
  ctx.restore();
}

/**
 * Initialize Chapter 11 Idempotency Key sequence diagram.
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
    useKey: true,
    timeline: 0
  };

  while (controls.firstChild) {
    controls.removeChild(controls.firstChild);
  }

  // Toggle: "Use Idempotency Key K"
  const toggleLabel = createEl(doc, 'label', {
    class: 'toggle-switch',
    for: 'ch11-key-toggle'
  });
  const toggleCheckbox = createEl(doc, 'input', {
    id: 'ch11-key-toggle',
    type: 'checkbox',
    checked: 'checked'
  });
  const toggleText = createEl(doc, 'span', {}, 'Use Idempotency Key K');
  toggleLabel.appendChild(toggleCheckbox);
  toggleLabel.appendChild(toggleText);

  // Replay button
  const btnReplay = createEl(
    doc,
    'button',
    {
      type: 'button',
      class: 'btn'
    },
    'Replay Timeline'
  );

  controls.appendChild(toggleLabel);
  controls.appendChild(btnReplay);

  const stageCard = canvasEl.closest('.stage-card');
  const stageBadge = stageCard ? stageCard.querySelector('.stage-badge') : null;

  function syncBadge() {
    if (!stageBadge) {
      return;
    }
    if (state.useKey) {
      stageBadge.textContent = 'Key K · Charged $25';
      stageBadge.classList.remove('stage-badge--coral');
      stageBadge.classList.add('stage-badge--amber');
    } else {
      stageBadge.textContent = 'No Key · Charged $50!';
      stageBadge.classList.remove('stage-badge--amber');
      stageBadge.classList.add('stage-badge--coral');
    }
  }

  function handleToggleChange(event) {
    state.useKey = Boolean(event.target.checked);
    state.timeline = 0;
    syncBadge();
  }

  function handleReplay() {
    state.timeline = 0;
  }

  toggleCheckbox.addEventListener('change', handleToggleChange);
  btnReplay.addEventListener('click', handleReplay);
  syncBadge();

  const stopAnimation = animate((dt) => {
    const { ctx, width, height } = stage;
    if (width <= 0 || height <= 0) {
      return;
    }

    state.timeline = (state.timeline + dt) % CYCLE_DURATION;
    const t = state.timeline;

    drawBlueprintGrid(ctx, width, height, 24);

    const padX = clamp(width * 0.035, 10, 20);
    const timeGutter = clamp(width * 0.15, 58, 76);

    // Compute ledger balance charged at current moment t
    let totalCharged = 0;
    let ledgerEntries = 0;
    if (t >= T_LEDGER1_DONE) {
      totalCharged = 25;
      ledgerEntries = 1;
    }
    if (!state.useKey && t >= T_OUTCOME_DONE) {
      totalCharged = 50;
      ledgerEntries = 2;
    }

    // 1. Top Status Bar (Simulated Wall Clock + Ledger Tally)
    const hudY = 10;
    const hudH = 34;
    ctx.save();
    traceRoundedRect(ctx, padX, hudY, width - padX * 2, hudH, 6);
    ctx.fillStyle = 'rgba(17, 23, 32, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle =
      totalCharged > 25
        ? PALETTE.coral
        : state.useKey
          ? 'rgba(79, 209, 197, 0.4)'
          : 'rgba(245, 166, 35, 0.4)';
    ctx.stroke();

    ctx.font = `700 11px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.amber;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`CLOCK ${formatSimClock(t)}`, padX + 12, hudY + hudH / 2 + 0.5);

    const tallyColor =
      totalCharged === 50 ? PALETTE.coral : totalCharged === 25 ? PALETTE.teal : PALETTE.muted;
    const tallyLabel =
      totalCharged === 50
        ? 'DOUBLE-CHARGED: $50.00 (2×)'
        : totalCharged === 25 && t >= T_OUTCOME_DONE && state.useKey
          ? 'CHARGED ONCE: $25.00 (1×)'
          : `LEDGER TOTAL: $${totalCharged}.00 (${ledgerEntries}×)`;

    ctx.fillStyle = tallyColor;
    ctx.textAlign = 'right';
    ctx.fillText(tallyLabel, width - padX - 12, hudY + hudH / 2 + 0.5, width * 0.6);
    ctx.restore();

    // 2. Three Sequence Participant Actor Headers & Vertical Lifelines
    const actorTop = 52;
    const actorH = 42;
    const usableW = width - padX * 2 - timeGutter;
    const colClientX = padX + timeGutter + usableW * 0.14;
    const colApiX = padX + timeGutter + usableW * 0.53;
    const colLedgerX = padX + timeGutter + usableW * 0.88;
    const boxW = clamp(usableW * 0.27, 74, 118);

    drawNodeBox(
      ctx,
      colClientX - boxW / 2,
      actorTop,
      boxW,
      actorH,
      'Client',
      state.useKey ? 'Key: K' : 'No Key',
      state.useKey ? PALETTE.teal : PALETTE.amber
    );
    drawNodeBox(
      ctx,
      colApiX - boxW / 2,
      actorTop,
      boxW,
      actorH,
      'Payment API',
      state.useKey ? 'Key Store ON' : 'Stateless POST',
      PALETTE.amber
    );
    drawNodeBox(
      ctx,
      colLedgerX - boxW / 2,
      actorTop,
      boxW,
      actorH,
      'Card Ledger',
      `$${totalCharged} billed`,
      totalCharged > 25 ? PALETTE.coral : PALETTE.teal
    );

    const lifeStartY = actorTop + actorH + 6;
    const lifeEndY = height - 16;

    ctx.save();
    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.28)';
    ctx.lineWidth = 1.2;
    [colClientX, colApiX, colLedgerX].forEach((lx) => {
      ctx.beginPath();
      ctx.moveTo(lx, lifeStartY);
      ctx.lineTo(lx, lifeEndY);
      ctx.stroke();
    });
    ctx.restore();

    // Vertical positions for the 4 sequence steps
    const spanH = lifeEndY - lifeStartY;
    const y0900 = lifeStartY + spanH * 0.11;
    const yLedger1 = lifeStartY + spanH * 0.24;
    const y0902 = lifeStartY + spanH * 0.41;
    const yBackoff = lifeStartY + spanH * 0.56;
    const y0911 = lifeStartY + spanH * 0.7;
    const yLedger2 = lifeStartY + spanH * 0.81;
    const yReply2 = lifeStartY + spanH * 0.92;

    // Left Timestamp Rail Labels
    ctx.save();
    ctx.font = `600 9.5px ${PALETTE.fontMono}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = t >= T_REQ1_START ? PALETTE.ink : PALETTE.muted;
    ctx.fillText('09:00:00', padX + 2, y0900);

    ctx.fillStyle = t >= T_DROP_START ? PALETTE.coral : PALETTE.muted;
    ctx.fillText('09:00:02', padX + 2, y0902);

    ctx.fillStyle = t >= T_BACKOFF_END ? PALETTE.amber : PALETTE.muted;
    ctx.fillText('09:00:11', padX + 2, y0911);
    ctx.restore();

    // STEP 1 (09:00:00): Client -> Payment API ($25)
    if (t >= T_REQ1_START) {
      const p1 = clamp((t - T_REQ1_START) / (T_REQ1_ARRIVE - T_REQ1_START), 0, 1);
      const reqColor = state.useKey ? PALETTE.teal : PALETTE.amber;
      const curX = lerp(colClientX, colApiX, p1);
      drawArrow(ctx, colClientX, y0900, curX, y0900 + p1 * 4, reqColor, false);

      ctx.save();
      ctx.font = `600 9.5px ${PALETTE.fontMono}`;
      ctx.fillStyle = reqColor;
      ctx.textAlign = 'center';
      ctx.fillText(
        state.useKey ? 'POST $25 [Key: K]' : 'POST $25 [no key]',
        (colClientX + colApiX) / 2,
        y0900 - 8,
        colApiX - colClientX - 8
      );
      ctx.restore();

      if (p1 < 1) {
        drawPacket(ctx, colClientX, y0900, colApiX, y0900 + 4, p1, reqColor, '$25');
      }
    }

    // STEP 1B: Payment API -> Card Ledger (Commit -$25 #1)
    if (t >= T_REQ1_ARRIVE) {
      const pL1 = clamp((t - T_REQ1_ARRIVE) / (T_LEDGER1_DONE - T_REQ1_ARRIVE), 0, 1);
      const curX = lerp(colApiX, colLedgerX, pL1);
      drawArrow(ctx, colApiX, yLedger1, curX, yLedger1, PALETTE.amber, false);

      ctx.save();
      ctx.font = `600 9px ${PALETTE.fontMono}`;
      ctx.fillStyle = PALETTE.amber;
      ctx.textAlign = 'center';
      ctx.fillText(
        state.useKey ? 'Charge $25 + Store K' : 'Charge $25 (#1)',
        (colApiX + colLedgerX) / 2,
        yLedger1 - 8,
        colLedgerX - colApiX - 6
      );
      ctx.restore();

      if (pL1 < 1) {
        drawPacket(ctx, colApiX, yLedger1, colLedgerX, yLedger1, pL1, PALETTE.amber, '-$25');
      }
    }

    // STEP 2 (09:00:02): Reply 200 OK drops midway back to Client!
    if (t >= T_DROP_START) {
      const pDrop = clamp((t - T_DROP_START) / (T_DROP_HIT - T_DROP_START), 0, 1);
      const dropX = lerp(colApiX, colClientX, 0.54);
      const dropY = y0902 + 4;
      const tipX = lerp(colApiX, dropX, pDrop);
      const tipY = lerp(y0902, dropY, pDrop);

      drawArrow(ctx, colApiX, y0902, tipX, tipY, PALETTE.coral, true);

      if (pDrop < 1) {
        drawPacket(ctx, colApiX, y0902, dropX, dropY, pDrop, PALETTE.coral, '200 OK');
      } else {
        const pulse = 1 + Math.sin(t * 7) * 0.12;
        drawDropCross(ctx, dropX, dropY, pulse);

        ctx.save();
        ctx.font = `700 9.2px ${PALETTE.fontMono}`;
        ctx.fillStyle = PALETTE.coral;
        ctx.textAlign = 'center';
        ctx.fillText(
          'Reply Lost in Transit',
          (colClientX + colApiX) / 2,
          y0902 - 9,
          colApiX - colClientX - 8
        );
        ctx.restore();
      }
    }

    // STEP 2B (09:00:02 -> 09:00:11): Client Backoff + Jitter wait indicator
    if (t >= T_DROP_HIT) {
      const waitRatio = clamp((t - T_DROP_HIT) / (T_BACKOFF_END - T_DROP_HIT), 0, 1);
      ctx.save();
      const pillW = clamp(colApiX - colClientX - 10, 108, 178);
      const pillH = 20;
      const pillX = colClientX + 8;
      const pillY = yBackoff - pillH / 2;

      traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 4);
      ctx.fillStyle = 'rgba(22, 29, 38, 0.92)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(245, 166, 35, 0.45)';
      ctx.stroke();

      // Progress bar inside backoff pill
      traceRoundedRect(ctx, pillX + 1, pillY + 1, (pillW - 2) * waitRatio, pillH - 2, 3);
      ctx.fillStyle = 'rgba(245, 166, 35, 0.18)';
      ctx.fill();

      ctx.font = `500 8.8px ${PALETTE.fontMono}`;
      ctx.fillStyle = PALETTE.muted;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Timeout · Backoff +9s', pillX + 7, pillY + pillH / 2 + 0.5, pillW - 14);
      ctx.restore();
    }

    // STEP 3 (09:00:11): Client Retries POST /charges ($25)
    if (t >= T_BACKOFF_END) {
      const pRetry = clamp((t - T_BACKOFF_END) / (T_RETRY_ARRIVE - T_BACKOFF_END), 0, 1);
      const retryColor = state.useKey ? PALETTE.teal : PALETTE.coral;
      const curX = lerp(colClientX, colApiX, pRetry);
      drawArrow(ctx, colClientX, y0911, curX, y0911 + pRetry * 4, retryColor, false);

      ctx.save();
      ctx.font = `600 9.5px ${PALETTE.fontMono}`;
      ctx.fillStyle = retryColor;
      ctx.textAlign = 'center';
      ctx.fillText(
        state.useKey ? 'RETRY $25 [Key: K]' : 'RETRY $25 [no key]',
        (colClientX + colApiX) / 2,
        y0911 - 8,
        colApiX - colClientX - 8
      );
      ctx.restore();

      if (pRetry < 1) {
        drawPacket(
          ctx,
          colClientX,
          y0911,
          colApiX,
          y0911 + 4,
          pRetry,
          retryColor,
          state.useKey ? 'Key K' : 'Retry'
        );
      }
    }

    // STEP 3B: Outcome at Payment API (Key K Deduplicated vs. Duplicate $25 Ledger Charge!)
    if (t >= T_RETRY_ARRIVE) {
      const pOut = clamp((t - T_RETRY_ARRIVE) / (T_OUTCOME_DONE - T_RETRY_ARRIVE), 0, 1);
      if (state.useKey) {
        // Deduplication Shield Badge at Payment API — Card Ledger untouched!
        ctx.save();
        const badgeW = clamp(colLedgerX - colApiX + 24, 118, 176);
        const badgeH = 22;
        const badgeX = colApiX + 8;
        const badgeY = yLedger2 - badgeH / 2;

        traceRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 5);
        ctx.fillStyle = 'rgba(79, 209, 197, 0.16)';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = PALETTE.teal;
        ctx.stroke();

        ctx.font = `700 9px ${PALETTE.fontMono}`;
        ctx.fillStyle = PALETTE.teal;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          '✓ Key K Hit · Skip Charge',
          badgeX + badgeW / 2,
          badgeY + badgeH / 2 + 0.5,
          badgeW - 10
        );
        ctx.restore();
      } else {
        // Duplicate Charge #2 hits Card Ledger -> $50 total!
        const curX = lerp(colApiX, colLedgerX, pOut);
        drawArrow(ctx, colApiX, yLedger2, curX, yLedger2, PALETTE.coral, false);

        ctx.save();
        ctx.font = `700 9px ${PALETTE.fontMono}`;
        ctx.fillStyle = PALETTE.coral;
        ctx.textAlign = 'center';
        ctx.fillText(
          '2nd Charge $25! ($50)',
          (colApiX + colLedgerX) / 2,
          yLedger2 - 8,
          colLedgerX - colApiX - 6
        );
        ctx.restore();

        if (pOut < 1) {
          drawPacket(ctx, colApiX, yLedger2, colLedgerX, yLedger2, pOut, PALETTE.coral, '-$25 #2');
        }
      }
    }

    // STEP 4 (09:00:12): Final 200 OK delivered back to Client
    if (t >= T_OUTCOME_DONE) {
      const pRep = clamp((t - T_OUTCOME_DONE) / (T_REPLY2_ARRIVE - T_OUTCOME_DONE), 0, 1);
      const repColor = state.useKey ? PALETTE.teal : PALETTE.coral;
      const curX = lerp(colApiX, colClientX, pRep);
      drawArrow(ctx, colApiX, yReply2, curX, yReply2, repColor, false);

      ctx.save();
      ctx.font = `700 9.2px ${PALETTE.fontMono}`;
      ctx.fillStyle = repColor;
      ctx.textAlign = 'center';
      ctx.fillText(
        state.useKey ? '200 OK (Replayed $25)' : '200 OK (Billed $50!)',
        (colClientX + colApiX) / 2,
        yReply2 - 8,
        colApiX - colClientX - 8
      );
      ctx.restore();

      if (pRep < 1) {
        drawPacket(ctx, colApiX, yReply2, colClientX, yReply2, pRep, repColor, '200 OK');
      }
    }
  });

  function destroy() {
    stopAnimation();
    stage.destroy();
    toggleCheckbox.removeEventListener('change', handleToggleChange);
    btnReplay.removeEventListener('click', handleReplay);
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
