/**
 * Chapter 01 — Order Pipeline & Trust Boundary (ch01-order-pipeline.js)
 * Animated Receive -> Validate -> Store -> Respond pipeline comparing a valid
 * $12.25 order against a client-tampered $0.01 request rejected in coral (#f06449).
 */

import {
  PALETTE,
  clamp,
  traceRoundedRect,
  setupCanvas,
  drawBlueprintGrid,
  drawNodeBox,
  drawArrow,
  drawPacket,
  animate
} from '../canvas-engine.js';

const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const instances = new WeakMap();

const SCENARIOS = Object.freeze({
  valid: {
    key: 'valid',
    clientClaim: '$12.25',
    serverTotal: '$12.25',
    packetColor: PALETTE.amber,
    resultColor: PALETTE.teal,
    httpStatus: '201 Created',
    payloadText: '{ items: ["latte×2", "croissant"], total: 12.25 }',
    recalcText: '2×$4.50 + $2.25 + $1.00 tax = $12.25 (MATCH)',
    verdictText: '201 Created · Ledger committed Order #1042 ($12.25)',
    liveAnnouncement:
      'Sending valid $12.25 order: Receive, Validate matches $12.25 catalog total, Store commits transaction, Respond returns 201 Created.'
  },
  tampered: {
    key: 'tampered',
    clientClaim: '$0.01',
    serverTotal: '$12.25',
    packetColor: PALETTE.coral,
    resultColor: PALETTE.coral,
    httpStatus: '422 Rejected',
    payloadText: '{ items: ["latte×2", "croissant"], total: 0.01 }',
    recalcText: 'Server catalog = $12.25 ≠ client $0.01 (TAMPERED)',
    verdictText: '422 Unprocessable · Tampering blocked; Store untouched',
    liveAnnouncement:
      'Sending tampered $0.01 order: Receive parses request, Validate recalculates $12.25 and blocks tampering, Store is skipped, Respond returns 422 Rejected.'
  }
});

function createEl(tag, attrs = {}, text = '') {
  const el = document.createElementNS
    ? document.createElementNS(XHTML_NS, tag)
    : document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (v !== null && v !== undefined) {
      el.setAttribute(k, String(v));
    }
  });
  if (text) {
    el.textContent = text;
  }
  return el;
}

function clearChildren(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

/**
 * Draw a glowing highlight border around an active station box.
 */
function drawActiveHalo(ctx, box, color, alpha = 0.25) {
  ctx.save();
  traceRoundedRect(ctx, box.x - 3, box.y - 3, box.w + 6, box.h + 6, 10);
  ctx.strokeStyle = color;
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();
}

/**
 * Compute responsive station geometry from current logical canvas dimensions.
 */
function computeLayout(width, height) {
  const padX = clamp(Math.round(width * 0.032), 10, 20);
  const headerH = 32;
  const inspectorH = 82;
  const inspectorY = height - inspectorH - 10;
  const stageTop = headerH + 10;
  const stageH = Math.max(180, inspectorY - stageTop - 10);

  const clientW = clamp(Math.round(width * 0.21), 76, 122);
  const clientX = padX;
  const boundaryX = clientX + clientW + clamp(Math.round(width * 0.042), 14, 26);

  const kitchenLeft = boundaryX + clamp(Math.round(width * 0.042), 14, 26);
  const kitchenRight = width - padX;
  const kitchenW = Math.max(150, kitchenRight - kitchenLeft);
  const colGap = clamp(Math.round(kitchenW * 0.11), 16, 40);
  const nodeW = Math.floor((kitchenW - colGap) / 2);
  const nodeH = clamp(Math.round(stageH * 0.27), 48, 60);

  const topRowY = stageTop + 14;
  const bottomRowY = stageTop + stageH - nodeH - 12;
  const clientH = clamp(nodeH + 10, 54, 68);
  const clientY = Math.round((topRowY + bottomRowY + nodeH - clientH) / 2);

  const col1X = kitchenLeft;
  const col2X = kitchenLeft + nodeW + colGap;

  return {
    padX,
    boundaryX,
    stageTop,
    stageBottom: inspectorY - 8,
    inspector: {
      x: padX,
      y: inspectorY,
      w: width - padX * 2,
      h: inspectorH
    },
    client: { x: clientX, y: clientY, w: clientW, h: clientH },
    receive: { x: col1X, y: topRowY, w: nodeW, h: nodeH },
    validate: { x: col2X, y: topRowY, w: nodeW, h: nodeH },
    store: { x: col2X, y: bottomRowY, w: nodeW, h: nodeH },
    respond: { x: col1X, y: bottomRowY, w: nodeW, h: nodeH }
  };
}

/**
 * Initialize the Chapter 01 Order Pipeline diagram.
 * @param {HTMLCanvasElement} canvas
 * @param {HTMLElement} controlsEl
 */
export function init(canvas, controlsEl) {
  if (!canvas || !controlsEl) {
    return null;
  }

  const existing = instances.get(canvas);
  if (existing && typeof existing.destroy === 'function') {
    existing.destroy();
  }

  const engine = setupCanvas(canvas);
  clearChildren(controlsEl);

  const state = {
    mode: 'valid',
    progress: 0, // Normalized timeline [0, 1]
    running: true,
    duration: 4.8,
    pulse: 0
  };

  // Build accessible XHTML controls inside controlsEl
  const btnGroup = createEl('div', {
    class: 'control-group',
    role: 'group',
    'aria-label': 'Order payload scenarios'
  });

  const btnValid = createEl(
    'button',
    {
      type: 'button',
      class: 'btn is-active',
      'aria-pressed': 'true'
    },
    'Send Valid Order ($12.25)'
  );

  const btnTampered = createEl(
    'button',
    {
      type: 'button',
      class: 'btn btn--danger',
      'aria-pressed': 'false'
    },
    'Send Tampered Order ($0.01)'
  );

  const liveStatus = createEl(
    'output',
    {
      class: 'sr-only',
      'aria-live': 'polite'
    },
    SCENARIOS.valid.liveAnnouncement
  );

  function triggerScenario(modeKey) {
    state.mode = modeKey === 'tampered' ? 'tampered' : 'valid';
    state.progress = 0;
    state.running = true;

    const isValid = state.mode === 'valid';
    btnValid.setAttribute('aria-pressed', isValid ? 'true' : 'false');
    btnTampered.setAttribute('aria-pressed', !isValid ? 'true' : 'false');

    if (isValid) {
      btnValid.classList.add('is-active');
      btnTampered.classList.remove('is-active');
    } else {
      btnValid.classList.remove('is-active');
      btnTampered.classList.add('is-active');
    }

    liveStatus.textContent = SCENARIOS[state.mode].liveAnnouncement;
  }

  btnValid.addEventListener('click', () => triggerScenario('valid'));
  btnTampered.addEventListener('click', () => triggerScenario('tampered'));

  btnGroup.appendChild(btnValid);
  btnGroup.appendChild(btnTampered);
  controlsEl.appendChild(btnGroup);
  controlsEl.appendChild(liveStatus);

  const cancelLoop = animate((dt, elapsed) => {
    const { ctx, width, height } = engine;
    state.pulse = elapsed;

    if (state.running) {
      state.progress = clamp(state.progress + dt / state.duration, 0, 1);
      if (state.progress >= 1) {
        state.running = false;
      }
    }

    const scenario = SCENARIOS[state.mode];
    const isTampered = state.mode === 'tampered';
    const L = computeLayout(width, height);
    const p = state.progress;

    drawBlueprintGrid(ctx, width, height, 24);

    // Top zone labels & Trust Boundary line
    ctx.save();
    ctx.font = `600 10px ${PALETTE.fontMono}`;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'left';
    ctx.fillText('CLIENT · UNTRUSTED', L.client.x, 18, L.boundaryX - L.client.x - 6);

    ctx.fillStyle = PALETTE.teal;
    ctx.fillText(
      'BACKEND KITCHEN · AUTHORITATIVE LEDGER',
      L.boundaryX + 12,
      18,
      width - L.boundaryX - L.padX - 12
    );

    // Trust boundary vertical dashed line
    ctx.beginPath();
    ctx.setLineDash([5, 4]);
    ctx.moveTo(L.boundaryX + 0.5, 12);
    ctx.lineTo(L.boundaryX + 0.5, L.stageBottom);
    ctx.strokeStyle = isTampered && p >= 0.36 ? PALETTE.coral : PALETTE.amber;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Rotated trust boundary badge
    const midBoundaryY = Math.round((L.stageTop + L.stageBottom) / 2);
    ctx.translate(L.boundaryX, midBoundaryY);
    ctx.rotate(-Math.PI / 2);
    const tagW = 104;
    const tagH = 16;
    traceRoundedRect(ctx, -tagW / 2, -tagH / 2, tagW, tagH, 4);
    ctx.fillStyle = PALETTE.bg;
    ctx.fill();
    ctx.strokeStyle = isTampered && p >= 0.36 ? PALETTE.coral : PALETTE.amber;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.font = `600 9.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = isTampered && p >= 0.36 ? PALETTE.coral : PALETTE.amber;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TRUST BOUNDARY', 0, 0.5);
    ctx.restore();

    // Determine timeline phase
    // Valid phases:
    //   [0.00..0.22] Client -> Receive
    //   [0.22..0.44] Receive -> Validate
    //   [0.44..0.60] Validate recalculating ($12.25 match)
    //   [0.60..0.76] Validate -> Store
    //   [0.76..0.88] Store -> Respond
    //   [0.88..1.00] Respond -> Client
    // Tampered phases:
    //   [0.00..0.22] Client -> Receive ($0.01)
    //   [0.22..0.44] Receive -> Validate ($0.01)
    //   [0.44..0.68] Validate recalculates $12.25 != $0.01 -> REJECTED in coral (#f06449)
    //   [0.68..0.84] Validate -> Respond (shortcut rejection; Store skipped!)
    //   [0.84..1.00] Respond -> Client (422 Rejected)

    const cRightX = L.client.x + L.client.w;
    const cTopAttachY = L.client.y + Math.round(L.client.h * 0.32);
    const cBotAttachY = L.client.y + Math.round(L.client.h * 0.72);

    const recLeftX = L.receive.x;
    const recMidY = L.receive.y + L.receive.h / 2;
    const recRightX = L.receive.x + L.receive.w;

    const valLeftX = L.validate.x;
    const valMidY = L.validate.y + L.validate.h / 2;
    const valCenterX = L.validate.x + L.validate.w / 2;
    const valBottomY = L.validate.y + L.validate.h;

    const storeCenterX = L.store.x + L.store.w / 2;
    const storeTopY = L.store.y;
    const storeLeftX = L.store.x;
    const storeMidY = L.store.y + L.store.h / 2;

    const respRightX = L.respond.x + L.respond.w;
    const respMidY = L.respond.y + L.respond.h / 2;
    const respLeftX = L.respond.x;
    const respTopY = L.respond.y;
    const respCenterX = L.respond.x + L.respond.w / 2;

    // Connector arrows
    drawArrow(
      ctx,
      cRightX + 2,
      cTopAttachY,
      recLeftX - 4,
      recMidY,
      p > 0.02 ? scenario.packetColor : PALETTE.muted
    );

    drawArrow(
      ctx,
      recRightX + 4,
      recMidY,
      valLeftX - 4,
      valMidY,
      p >= 0.22 ? scenario.packetColor : PALETTE.muted
    );

    if (!isTampered) {
      drawArrow(
        ctx,
        valCenterX,
        valBottomY + 4,
        storeCenterX,
        storeTopY - 4,
        p >= 0.6 ? PALETTE.teal : PALETTE.muted
      );
      drawArrow(
        ctx,
        storeLeftX - 4,
        storeMidY,
        respRightX + 4,
        respMidY,
        p >= 0.76 ? PALETTE.teal : PALETTE.muted
      );
    } else {
      // Muted blocked links to Store
      drawArrow(ctx, valCenterX, valBottomY + 4, storeCenterX, storeTopY - 4, 'rgba(154, 166, 178, 0.25)', true);
      drawArrow(ctx, storeLeftX - 4, storeMidY, respRightX + 4, respMidY, 'rgba(154, 166, 178, 0.25)', true);

      // Coral rejection path from Validate -> Respond
      if (p >= 0.46) {
        drawArrow(
          ctx,
          L.validate.x + 8,
          valBottomY + 2,
          respCenterX + 12,
          respTopY - 4,
          PALETTE.coral,
          [5, 4]
        );
      }
    }

    drawArrow(
      ctx,
      respLeftX - 4,
      respMidY,
      cRightX + 2,
      cBotAttachY,
      p >= (isTampered ? 0.84 : 0.88) ? scenario.resultColor : PALETTE.muted
    );

    // Determine node sublabels & accents based on live state
    const validateRejected = isTampered && p >= 0.44;
    const validateVerified = !isTampered && p >= 0.44;
    const storeCommitted = !isTampered && p >= 0.72;
    const respondDone = p >= (isTampered ? 0.84 : 0.88);

    const clientAccent = isTampered ? PALETTE.coral : PALETTE.amber;
    const receiveAccent = p >= 0.18 ? PALETTE.amber : PALETTE.muted;
    const validateAccent = validateRejected
      ? PALETTE.coral
      : validateVerified
        ? PALETTE.teal
        : PALETTE.amber;
    const storeAccent = isTampered
      ? 'rgba(154, 166, 178, 0.36)'
      : storeCommitted
        ? PALETTE.teal
        : PALETTE.muted;
    const respondAccent = respondDone ? scenario.resultColor : PALETTE.muted;

    const validateSub = validateRejected
      ? 'Recalc $12.25 ≠ $0.01'
      : validateVerified
        ? 'Catalog = $12.25 ✓'
        : 'Recalc catalog prices';

    const storeSub = isTampered && p >= 0.44
      ? 'BLOCKED · 0 writes'
      : storeCommitted
        ? 'COMMIT #1042 ✓'
        : 'ACID Ledger DB';

    const respondSub = respondDone
      ? scenario.httpStatus
      : 'Await DB / Verdict';

    // Draw station boxes
    drawNodeBox(
      ctx,
      L.client.x,
      L.client.y,
      L.client.w,
      L.client.h,
      'Client App',
      `Claim: ${scenario.clientClaim}`,
      clientAccent
    );
    drawNodeBox(
      ctx,
      L.receive.x,
      L.receive.y,
      L.receive.w,
      L.receive.h,
      '1. Receive',
      'POST /orders',
      receiveAccent
    );
    drawNodeBox(
      ctx,
      L.validate.x,
      L.validate.y,
      L.validate.w,
      L.validate.h,
      '2. Validate',
      validateSub,
      validateAccent
    );

    ctx.save();
    if (isTampered && p >= 0.44) {
      ctx.globalAlpha = 0.52;
    }
    drawNodeBox(
      ctx,
      L.store.x,
      L.store.y,
      L.store.w,
      L.store.h,
      '3. Store',
      storeSub,
      storeAccent
    );
    ctx.restore();

    drawNodeBox(
      ctx,
      L.respond.x,
      L.respond.y,
      L.respond.w,
      L.respond.h,
      '4. Respond',
      respondSub,
      respondAccent
    );

    // Active station glow halo
    const pulseAlpha = 0.25 + 0.14 * Math.sin(state.pulse * 6);
    if (p < 0.22) {
      drawActiveHalo(ctx, L.receive, scenario.packetColor, pulseAlpha);
    } else if (p < (isTampered ? 0.68 : 0.6)) {
      drawActiveHalo(ctx, L.validate, validateAccent, pulseAlpha + 0.12);
    } else if (!isTampered && p < 0.76) {
      drawActiveHalo(ctx, L.store, PALETTE.teal, pulseAlpha);
    } else if (p < 1) {
      drawActiveHalo(ctx, L.respond, scenario.resultColor, pulseAlpha);
    } else {
      drawActiveHalo(
        ctx,
        isTampered ? L.validate : L.respond,
        scenario.resultColor,
        0.32
      );
    }

    // Floating verification / rejection callout pill near Validate
    if (p >= 0.44) {
      ctx.save();
      const badgeText = isTampered
        ? 'TAMPER REJECTED ($0.01 ≠ $12.25)'
        : 'SERVER RECALC: $12.25 VERIFIED';
      const badgeColor = isTampered ? PALETTE.coral : PALETTE.teal;
      ctx.font = `600 10px ${PALETTE.fontMono}`;
      const bw = Math.min(L.validate.w + 34, Math.ceil(ctx.measureText(badgeText).width) + 16);
      const bh = 19;
      const bx = clamp(valCenterX - bw / 2, L.boundaryX + 8, width - L.padX - bw);
      const by = L.validate.y - bh - 6;

      traceRoundedRect(ctx, bx, by, bw, bh, 4);
      ctx.fillStyle = isTampered ? 'rgba(240, 100, 73, 0.18)' : 'rgba(79, 209, 197, 0.16)';
      ctx.fill();
      ctx.strokeStyle = badgeColor;
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.fillStyle = badgeColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeText, bx + bw / 2, by + bh / 2 + 0.5, bw - 10);
      ctx.restore();
    }

    // Draw interpolated packet along active segment
    if (p < 0.22) {
      const segT = p / 0.22;
      drawPacket(
        ctx,
        cRightX + 2,
        cTopAttachY,
        recLeftX - 4,
        recMidY,
        segT,
        scenario.packetColor,
        `total: ${scenario.clientClaim}`
      );
    } else if (p < 0.44) {
      const segT = (p - 0.22) / 0.22;
      drawPacket(
        ctx,
        recRightX + 4,
        recMidY,
        valLeftX - 4,
        valMidY,
        segT,
        scenario.packetColor,
        `claim ${scenario.clientClaim}`
      );
    } else if (!isTampered) {
      if (p >= 0.6 && p < 0.76) {
        const segT = (p - 0.6) / 0.16;
        drawPacket(
          ctx,
          valCenterX,
          valBottomY + 4,
          storeCenterX,
          storeTopY - 4,
          segT,
          PALETTE.teal,
          '$12.25 ✓'
        );
      } else if (p >= 0.76 && p < 0.88) {
        const segT = (p - 0.76) / 0.12;
        drawPacket(
          ctx,
          storeLeftX - 4,
          storeMidY,
          respRightX + 4,
          respMidY,
          segT,
          PALETTE.teal,
          'COMMITTED'
        );
      } else if (p >= 0.88 && p < 1) {
        const segT = (p - 0.88) / 0.12;
        drawPacket(
          ctx,
          respLeftX - 4,
          respMidY,
          cRightX + 2,
          cBotAttachY,
          segT,
          PALETTE.teal,
          '201 · $12.25'
        );
      }
    } else {
      if (p >= 0.68 && p < 0.84) {
        const segT = (p - 0.68) / 0.16;
        drawPacket(
          ctx,
          L.validate.x + 8,
          valBottomY + 2,
          respCenterX + 12,
          respTopY - 4,
          segT,
          PALETTE.coral,
          'REJECT 422'
        );
      } else if (p >= 0.84 && p < 1) {
        const segT = (p - 0.84) / 0.16;
        drawPacket(
          ctx,
          respLeftX - 4,
          respMidY,
          cRightX + 2,
          cBotAttachY,
          segT,
          PALETTE.coral,
          '422 Rejected'
        );
      }
    }

    // Bottom Inspector Ledger Panel
    const ins = L.inspector;
    ctx.save();
    traceRoundedRect(ctx, ins.x, ins.y, ins.w, ins.h, 8);
    ctx.fillStyle = 'rgba(15, 20, 27, 0.9)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle =
      p >= 0.44
        ? isTampered
          ? PALETTE.coral
          : PALETTE.teal
        : 'rgba(154, 166, 178, 0.28)';
    ctx.stroke();

    const textX = ins.x + 12;
    const maxTextW = Math.max(80, ins.w - 24);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    ctx.font = `600 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = isTampered ? PALETTE.coral : PALETTE.amber;
    ctx.fillText(`CLIENT PAYLOAD : ${scenario.payloadText}`, textX, ins.y + 18, maxTextW);

    ctx.fillStyle = p >= 0.44 ? (isTampered ? PALETTE.coral : PALETTE.teal) : PALETTE.muted;
    const recalcDisplay =
      p >= 0.36 ? scenario.recalcText : 'Awaiting Validate stage catalog lookup...';
    ctx.fillText(`SERVER RECALC  : ${recalcDisplay}`, textX, ins.y + 41, maxTextW);

    const verdictReady = p >= (isTampered ? 0.84 : 0.88);
    ctx.font = `700 11px ${PALETTE.fontMono}`;
    ctx.fillStyle = verdictReady ? scenario.resultColor : PALETTE.ink;
    const verdictDisplay = verdictReady
      ? scenario.verdictText
      : isTampered && p >= 0.44
        ? 'Tampered price caught at Validate — skipping Store...'
        : 'Traversing pipeline...';
    ctx.fillText(`PIPELINE RESULT: ${verdictDisplay}`, textX, ins.y + 64, maxTextW);
    ctx.restore();
  });

  const controller = {
    destroy() {
      cancelLoop();
      engine.destroy();
      clearChildren(controlsEl);
      instances.delete(canvas);
    }
  };

  instances.set(canvas, controller);
  return controller;
}

function autoInit() {
  const canvas = document.querySelector('#diagram-canvas');
  const controlsEl = document.querySelector('#diagram-controls');
  if (!canvas || !controlsEl) {
    return;
  }
  const tag = canvas.getAttribute('data-diagram');
  if (!tag || tag === 'ch01') {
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
