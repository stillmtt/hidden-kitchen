/**
 * Chapter 03 — Data Shape & Wire Encoding (ch03-data-shape.js)
 * Side-by-side animated race comparing REST (11 trips, 61 KB) vs GraphQL (1 trip, 2 KB),
 * plus an accessible toggle showing JSON (18 bytes) vs Protobuf (2 bytes) wire encoding bars.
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
const instances = new WeakMap();

const REST_PATHS = Object.freeze([
  'GET /users/7',
  'GET /users/7/posts',
  'GET /posts/101/comments',
  'GET /posts/102/comments',
  'GET /posts/103/comments',
  'GET /posts/104/comments',
  'GET /posts/105/comments',
  'GET /users/12/avatar',
  'GET /users/19/avatar',
  'GET /users/23/avatar',
  'GET /notifications'
]);

const JSON_BYTES = Object.freeze([
  '{', ' ', '"', 'a', 'g', 'e', '"', ':', ' ', '3', '4', ' ', '}'
]); // Representative ASCII sequence padded to 18-byte formatted payload

const JSON_18_TOKENS = Object.freeze([
  '{', '\n', ' ', ' ', '"', 'a', 'g', 'e', '"', ':', ' ', '3', '4', ',', '\n', ' ', ' ', '}'
]); // Exact 18 bytes on the wire

const PROTO_2_TOKENS = Object.freeze(['0x08', '0x22']); // Exact 2 bytes: field 1 varint tag + value 34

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

function computeLayout(width, height) {
  const padX = clamp(Math.round(width * 0.03), 10, 18);
  const colGap = clamp(Math.round(width * 0.03), 10, 18);
  const wireH = 122;
  const wireY = height - wireH - 10;
  const raceTop = 10;
  const raceH = Math.max(196, wireY - raceTop - 10);

  const laneW = Math.floor((width - padX * 2 - colGap) / 2);

  return {
    padX,
    restLane: { x: padX, y: raceTop, w: laneW, h: raceH },
    gqlLane: { x: padX + laneW + colGap, y: raceTop, w: laneW, h: raceH },
    wirePanel: { x: padX, y: wireY, w: width - padX * 2, h: wireH }
  };
}

function drawRaceLane(ctx, lane, config) {
  const {
    title,
    accent,
    tripsDone,
    totalTrips,
    kbTransferred,
    totalKb,
    maxKbScale,
    finished,
    inFlight,
    packetDir,
    packetT,
    packetLabel,
    serverLabel,
    subNote
  } = config;

  ctx.save();
  traceRoundedRect(ctx, lane.x, lane.y, lane.w, lane.h, 8);
  ctx.fillStyle = 'rgba(22, 29, 38, 0.72)';
  ctx.fill();
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = finished ? accent : 'rgba(154, 166, 178, 0.26)';
  ctx.stroke();

  const innerX = lane.x + 10;
  const innerW = lane.w - 20;

  // Lane header + finish badge
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `700 11px ${PALETTE.fontMono}`;
  ctx.fillStyle = accent;
  ctx.fillText(title, innerX, lane.y + 16, innerW - 58);

  const badgeText = finished ? 'DONE ✓' : `${tripsDone}/${totalTrips}`;
  ctx.font = `600 9.5px ${PALETTE.fontMono}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = finished ? accent : PALETTE.muted;
  ctx.fillText(badgeText, lane.x + lane.w - 10, lane.y + 16);

  // Client & Server boxes inside lane
  const boxH = 38;
  const boxW = Math.max(84, innerW - 12);
  const boxX = lane.x + Math.round((lane.w - boxW) / 2);
  const clientY = lane.y + 30;
  const serverY = lane.y + lane.h - 92;

  drawNodeBox(ctx, boxX, clientY, boxW, boxH, 'Mobile App', `${tripsDone}/${totalTrips} trips`, accent);
  drawNodeBox(ctx, boxX, serverY, boxW, boxH, serverLabel, subNote, accent);

  // Request & Response vertical channels
  const reqX = lane.x + Math.round(lane.w * 0.38);
  const resX = lane.x + Math.round(lane.w * 0.62);
  const topY = clientY + boxH + 4;
  const botY = serverY - 4;

  drawArrow(ctx, reqX, topY, reqX, botY, inFlight && packetDir === 'down' ? accent : 'rgba(154, 166, 178, 0.32)');
  drawArrow(ctx, resX, botY, resX, topY, inFlight && packetDir === 'up' ? accent : 'rgba(154, 166, 178, 0.32)', true);

  if (inFlight) {
    if (packetDir === 'down') {
      drawPacket(ctx, reqX, topY, reqX, botY, packetT, PALETTE.amber, packetLabel);
    } else {
      drawPacket(ctx, resX, botY, resX, topY, packetT, accent, packetLabel);
    }
  }

  // Payload meter bar at bottom of lane
  const barY = lane.y + lane.h - 30;
  const barH = 9;
  ctx.textAlign = 'left';
  ctx.font = `600 10px ${PALETTE.fontMono}`;
  ctx.fillStyle = PALETTE.ink;
  ctx.fillText(
    `${tripsDone}/${totalTrips} trips · ${kbTransferred.toFixed(kbTransferred >= 10 || kbTransferred === 0 || finished ? 0 : 1)} / ${totalKb} KB`,
    innerX,
    barY - 10,
    innerW
  );

  traceRoundedRect(ctx, innerX, barY, innerW, barH, 4);
  ctx.fillStyle = PALETTE.bg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(154, 166, 178, 0.24)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const ratio = clamp(kbTransferred / maxKbScale, 0, 1);
  const fillW = ratio > 0 ? Math.max(5, Math.round(innerW * ratio)) : 0;
  if (fillW > 0) {
    traceRoundedRect(ctx, innerX, barY, fillW, barH, 4);
    ctx.fillStyle = accent;
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Initialize the Chapter 03 Data Shape & Wire Encoding diagram.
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
    raceElapsed: 0,
    racing: true,
    restDuration: 5.5, // 11 trips * 0.5s per round-trip
    gqlDuration: 0.62, // 1 trip finishes ~9x faster!
    wireEncoding: 'json', // 'json' | 'protobuf'
    wireBlend: 0 // Smoothly interpolates spotlight between 0 (JSON) and 1 (Protobuf)
  };

  // Accessible XHTML controls inside controlsEl
  const raceBtn = createEl(
    'button',
    {
      type: 'button',
      class: 'btn is-active'
    },
    'Replay Race (11 Trips vs 1)'
  );

  const toggleLabel = createEl('label', {
    class: 'toggle-switch'
  });

  const toggleInput = createEl('input', {
    type: 'checkbox',
    'aria-label': 'Toggle Protobuf 2-byte binary encoding vs JSON 18-byte text encoding'
  });

  const toggleText = createEl('span', {}, 'Protobuf Wire Encoding (2 B vs 18 B JSON)');

  toggleLabel.appendChild(toggleInput);
  toggleLabel.appendChild(toggleText);

  const liveStatus = createEl(
    'output',
    {
      class: 'sr-only',
      'aria-live': 'polite'
    },
    'Racing REST 11 trips 61 KB against GraphQL 1 trip 2 KB. JSON 18 bytes highlighted.'
  );

  raceBtn.addEventListener('click', () => {
    state.raceElapsed = 0;
    state.racing = true;
    liveStatus.textContent =
      'Restarted race: REST 11 trips (61 KB) versus GraphQL 1 trip (2 KB).';
  });

  toggleInput.addEventListener('change', () => {
    state.wireEncoding = toggleInput.checked ? 'protobuf' : 'json';
    liveStatus.textContent = toggleInput.checked
      ? 'Protobuf binary wire encoding selected: 2 bytes (0x08 0x22) versus 18 bytes in JSON.'
      : 'JSON text wire encoding selected: 18 bytes ({ "age": 34 }) versus 2 bytes in Protobuf.';
  });

  controlsEl.appendChild(raceBtn);
  controlsEl.appendChild(toggleLabel);
  controlsEl.appendChild(liveStatus);

  const cancelLoop = animate((dt) => {
    const { ctx, width, height } = engine;

    if (state.racing) {
      state.raceElapsed += dt;
      if (state.raceElapsed >= state.restDuration) {
        state.raceElapsed = state.restDuration;
        state.racing = false;
      }
    }

    const targetBlend = state.wireEncoding === 'protobuf' ? 1 : 0;
    state.wireBlend = lerp(state.wireBlend, targetBlend, clamp(dt * 10, 0, 1));

    const L = computeLayout(width, height);

    drawBlueprintGrid(ctx, width, height, 24);

    // Compute REST lane state (11 round-trips, 61 KB)
    const restNorm = clamp(state.raceElapsed / state.restDuration, 0, 1);
    const restTripFloat = restNorm * 11;
    const restTripIndex = Math.min(10, Math.floor(restTripFloat));
    const restLocal = restNorm >= 1 ? 1 : restTripFloat - restTripIndex;
    const restFinished = restNorm >= 1;
    const restTripsDone = restFinished
      ? 11
      : restTripIndex + (restLocal >= 0.96 ? 1 : 0);
    const restKb = restFinished
      ? 61
      : clamp((restTripIndex + Math.max(0, (restLocal - 0.5) * 2)) * (61 / 11), 0, 61);

    drawRaceLane(ctx, L.restLane, {
      title: 'REST Waterfall',
      accent: PALETTE.coral,
      tripsDone: restTripsDone,
      totalTrips: 11,
      kbTransferred: restKb,
      totalKb: 61,
      maxKbScale: 61,
      finished: restFinished,
      inFlight: !restFinished,
      packetDir: restLocal < 0.5 ? 'down' : 'up',
      packetT: restLocal < 0.5 ? restLocal * 2 : (restLocal - 0.5) * 2,
      packetLabel:
        restLocal < 0.5
          ? REST_PATHS[restTripIndex].replace('GET ', '')
          : '+5.5 KB JSON',
      serverLabel: '11 Endpoints',
      subNote: 'Overfetch + waterfall'
    });

    // Compute GraphQL lane state (1 round-trip, 2 KB)
    const gqlNorm = clamp(state.raceElapsed / state.gqlDuration, 0, 1);
    const gqlFinished = gqlNorm >= 1;
    const gqlKb = gqlFinished
      ? 2
      : gqlNorm < 0.5
        ? 0
        : ((gqlNorm - 0.5) * 2) * 2;

    drawRaceLane(ctx, L.gqlLane, {
      title: 'GraphQL Query',
      accent: PALETTE.teal,
      tripsDone: gqlFinished ? 1 : 0,
      totalTrips: 1,
      kbTransferred: gqlKb,
      totalKb: 2,
      maxKbScale: 61,
      finished: gqlFinished,
      inFlight: !gqlFinished,
      packetDir: gqlNorm < 0.5 ? 'down' : 'up',
      packetT: gqlNorm < 0.5 ? gqlNorm * 2 : (gqlNorm - 0.5) * 2,
      packetLabel: gqlNorm < 0.5 ? '{ user { posts } }' : '2 KB exact',
      serverLabel: 'POST /graphql',
      subNote: 'Exact requested shape'
    });

    // Wire Encoding Bars Panel: JSON (18 bytes) vs Protobuf (2 bytes)
    const wp = L.wirePanel;
    const isProto = state.wireEncoding === 'protobuf';

    ctx.save();
    traceRoundedRect(ctx, wp.x, wp.y, wp.w, wp.h, 8);
    ctx.fillStyle = 'rgba(15, 20, 27, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = isProto ? PALETTE.teal : PALETTE.amber;
    ctx.stroke();

    const innerX = wp.x + 12;
    const innerW = wp.w - 24;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = isProto ? PALETTE.teal : PALETTE.amber;
    ctx.fillText(
      isProto
        ? 'WIRE ENCODING · PROTOBUF ACTIVE (2 B — 9× SMALLER)'
        : 'WIRE ENCODING · JSON ACTIVE (18 B TEXT OVERHEAD)',
      innerX,
      wp.y + 16,
      innerW
    );

    const labelColW = clamp(Math.round(innerW * 0.27), 86, 128);
    const barStartX = innerX + labelColW;
    const maxBarW = Math.max(90, innerW - labelColW - 6);
    const cellGap = 2;
    const cellW = Math.max(4, Math.floor((maxBarW - cellGap * 17) / 18));
    const jsonTotalW = cellW * 18 + cellGap * 17;
    const protoTotalW = cellW * 2 + cellGap;

    // Row 1: JSON (18 bytes)
    const jsonRowY = wp.y + 34;
    const barH = 22;
    ctx.font = `600 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = !isProto ? PALETTE.amber : PALETTE.muted;
    ctx.fillText('JSON · 18 B', innerX, jsonRowY + barH / 2, labelColW - 6);

    for (let i = 0; i < 18; i += 1) {
      const cx = barStartX + i * (cellW + cellGap);
      traceRoundedRect(ctx, cx, jsonRowY, cellW, barH, 3);
      ctx.fillStyle = !isProto ? 'rgba(245, 166, 35, 0.24)' : 'rgba(245, 166, 35, 0.09)';
      ctx.fill();
      ctx.lineWidth = !isProto ? 1.15 : 0.8;
      ctx.strokeStyle = !isProto ? PALETTE.amber : 'rgba(245, 166, 35, 0.35)';
      ctx.stroke();

      if (cellW >= 11) {
        const ch = JSON_18_TOKENS[i] === '\n' ? '↵' : JSON_18_TOKENS[i] === ' ' ? '·' : JSON_18_TOKENS[i];
        ctx.font = `600 9.5px ${PALETTE.fontMono}`;
        ctx.fillStyle = !isProto ? PALETTE.ink : PALETTE.muted;
        ctx.textAlign = 'center';
        ctx.fillText(ch, cx + cellW / 2, jsonRowY + barH / 2 + 0.5);
      }
    }

    // Row 2: Protobuf (2 bytes)
    const protoRowY = wp.y + 64;
    ctx.textAlign = 'left';
    ctx.font = `600 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = isProto ? PALETTE.teal : PALETTE.muted;
    ctx.fillText('Protobuf · 2 B', innerX, protoRowY + barH / 2, labelColW - 6);

    for (let i = 0; i < 2; i += 1) {
      const cx = barStartX + i * (cellW + cellGap);
      traceRoundedRect(ctx, cx, protoRowY, cellW, barH, 3);
      ctx.fillStyle = isProto ? 'rgba(79, 209, 197, 0.3)' : 'rgba(79, 209, 197, 0.13)';
      ctx.fill();
      ctx.lineWidth = isProto ? 1.35 : 0.9;
      ctx.strokeStyle = isProto ? PALETTE.teal : 'rgba(79, 209, 197, 0.45)';
      ctx.stroke();

      if (cellW >= 14) {
        ctx.font = `600 8.5px ${PALETTE.fontMono}`;
        ctx.fillStyle = isProto ? PALETTE.ink : PALETTE.muted;
        ctx.textAlign = 'center';
        ctx.fillText(PROTO_2_TOKENS[i].slice(2), cx + cellW / 2, protoRowY + barH / 2 + 0.5);
      }
    }

    // Hex label directly to the right of the 2-byte Protobuf bar
    ctx.textAlign = 'left';
    ctx.font = `600 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = isProto ? PALETTE.teal : PALETTE.muted;
    ctx.fillText(
      '[0x08 tag #1] [0x22 = 34]  (−88.9% bytes)',
      barStartX + protoTotalW + 8,
      protoRowY + barH / 2 + 0.5,
      Math.max(40, jsonTotalW - protoTotalW)
    );

    // Bottom byte breakdown caption inside panel
    ctx.font = `500 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    const detailLine = isProto
      ? 'Protobuf schema omits "age" string on wire → 0x08 (field 1, varint) + 0x22 (decimal 34) = 2 bytes'
      : `JSON repeats field name & punctuation (${JSON_BYTES.join('')}) → 18 ASCII bytes per message`;
    ctx.fillText(detailLine, innerX, wp.y + 104, innerW);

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
  if (!tag || tag === 'ch03') {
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
