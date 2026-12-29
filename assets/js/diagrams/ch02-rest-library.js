/**
 * Chapter 02 — RESTful Library Packet Animator (ch02-rest-library.js)
 * Interactive HTTP CRUD contract simulator with controls for:
 * GET /books/42, POST /books, PUT /books/1201, DELETE /books/1201, and POST /loans,
 * animating JSON request/response packets and returning HTTP status codes (200, 201, 404).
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

function statusAccent(code) {
  if (code === 200) {
    return PALETTE.teal;
  }
  if (code === 201) {
    return PALETTE.amber;
  }
  return PALETTE.coral;
}

function computeLayout(width, height) {
  const padX = clamp(Math.round(width * 0.03), 10, 18);
  const inspectorH = 88;
  const inspectorY = height - inspectorH - 10;
  const stageTop = 36;
  const stageH = Math.max(170, inspectorY - stageTop - 10);

  const clientW = clamp(Math.round(width * 0.22), 80, 124);
  const serverW = clamp(Math.round(width * 0.24), 88, 134);
  const shelfW = clamp(Math.round(width * 0.34), 124, 196);

  const remaining = Math.max(24, width - padX * 2 - clientW - serverW - shelfW);
  const gap1 = Math.round(remaining * 0.54);
  const gap2 = remaining - gap1;

  const clientX = padX;
  const serverX = clientX + clientW + gap1;
  const shelfX = serverX + serverW + gap2;

  const mainNodeH = 62;
  const mainNodeY = Math.round(stageTop + stageH * 0.48 - mainNodeH / 2);

  const cardGap = 8;
  const cardH = clamp(Math.floor((stageH - cardGap * 2 - 6) / 3), 46, 56);
  const shelfStartY = Math.round(stageTop + (stageH - (cardH * 3 + cardGap * 2)) / 2);

  return {
    padX,
    stageTop,
    client: { x: clientX, y: mainNodeY, w: clientW, h: mainNodeH },
    server: { x: serverX, y: mainNodeY, w: serverW, h: mainNodeH },
    cards: {
      book42: { x: shelfX, y: shelfStartY, w: shelfW, h: cardH },
      book1201: { x: shelfX, y: shelfStartY + cardH + cardGap, w: shelfW, h: cardH },
      loans: { x: shelfX, y: shelfStartY + (cardH + cardGap) * 2, w: shelfW, h: cardH }
    },
    inspector: {
      x: padX,
      y: inspectorY,
      w: width - padX * 2,
      h: inspectorH
    }
  };
}

function drawResourceCard(ctx, box, title, subtitle, present, active, accent) {
  ctx.save();
  traceRoundedRect(ctx, box.x, box.y, box.w, box.h, 7);
  ctx.fillStyle = present ? PALETTE.surface : 'rgba(15, 20, 27, 0.55)';
  ctx.fill();

  if (!present) {
    ctx.setLineDash([4, 4]);
  }
  ctx.lineWidth = active ? 2 : 1.25;
  ctx.strokeStyle = active ? accent : present ? 'rgba(79, 209, 197, 0.48)' : 'rgba(240, 100, 73, 0.42)';
  ctx.stroke();
  ctx.setLineDash([]);

  // Left indicator bar
  ctx.save();
  traceRoundedRect(ctx, box.x, box.y, box.w, box.h, 7);
  ctx.clip();
  ctx.fillStyle = present ? accent : PALETTE.coral;
  ctx.globalAlpha = present ? 0.9 : 0.45;
  ctx.fillRect(box.x, box.y, 4, box.h);
  ctx.restore();

  const maxW = Math.max(40, box.w - 18);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `600 11.5px ${PALETTE.fontMono}`;
  ctx.fillStyle = present ? PALETTE.ink : PALETTE.muted;
  ctx.fillText(title, box.x + 11, box.y + box.h * 0.36, maxW);

  ctx.font = `500 10px ${PALETTE.fontMono}`;
  ctx.fillStyle = active ? accent : PALETTE.muted;
  ctx.fillText(subtitle, box.x + 11, box.y + box.h * 0.71, maxW);
  ctx.restore();
}

/**
 * Initialize the Chapter 02 RESTful Library diagram.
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

  // Stateful library catalog so CRUD naturally produces 200, 201, and 404
  const store = {
    book42: { id: 42, title: 'Data Systems', available: true },
    book1201: null,
    loansCount: 1,
    nextLoanId: 10
  };

  const state = {
    actionKey: 'get42',
    progress: 0,
    running: true,
    duration: 2.7,
    tx: null
  };

  const ACTIONS = [
    { key: 'get42', label: 'GET /books/42' },
    { key: 'postBooks', label: 'POST /books' },
    { key: 'put1201', label: 'PUT /books/1201' },
    { key: 'delete1201', label: 'DELETE /books/1201' },
    { key: 'postLoans', label: 'POST /loans' }
  ];

  const buttons = new Map();
  const group = createEl('div', {
    class: 'control-group',
    role: 'group',
    'aria-label': 'REST library HTTP requests'
  });

  const liveOutput = createEl('output', {
    class: 'sr-only',
    'aria-live': 'polite'
  });

  function buildTransaction(actionKey) {
    if (actionKey === 'get42') {
      return {
        method: 'GET',
        path: '/books/42',
        target: 'book42',
        reqPacket: 'GET /books/42',
        reqJson: '(empty body — safe read)',
        status: 200,
        statusText: '200 OK',
        resJson: `{ "id": 42, "title": "Data Systems", "available": ${store.book42.available} }`,
        applyEffect() {}
      };
    }

    if (actionKey === 'postBooks') {
      return {
        method: 'POST',
        path: '/books',
        target: 'book1201',
        reqPacket: 'POST { "title": "REST" }',
        reqJson: '{ "title": "REST Dissertation", "edition": 1 }',
        status: 201,
        statusText: '201 Created',
        resJson: '{ "id": 1201, "title": "REST Dissertation", "edition": 1 }',
        applyEffect() {
          store.book1201 = { id: 1201, title: 'REST Dissertation', edition: 1 };
        }
      };
    }

    if (actionKey === 'put1201') {
      if (store.book1201) {
        const nextEd = (store.book1201.edition || 1) + 1;
        return {
          method: 'PUT',
          path: '/books/1201',
          target: 'book1201',
          reqPacket: `PUT { "edition": ${nextEd} }`,
          reqJson: `{ "id": 1201, "title": "REST Dissertation", "edition": ${nextEd} }`,
          status: 200,
          statusText: '200 OK',
          resJson: `{ "id": 1201, "edition": ${nextEd}, "updated": true }`,
          applyEffect() {
            store.book1201 = { id: 1201, title: 'REST Dissertation', edition: nextEd };
          }
        };
      }
      return {
        method: 'PUT',
        path: '/books/1201',
        target: 'book1201',
        reqPacket: 'PUT /books/1201',
        reqJson: '{ "id": 1201, "title": "REST Dissertation", "edition": 2 }',
        status: 404,
        statusText: '404 Not Found',
        resJson: '{ "error": "Book 1201 not found (POST /books first)" }',
        applyEffect() {}
      };
    }

    if (actionKey === 'delete1201') {
      if (store.book1201) {
        return {
          method: 'DELETE',
          path: '/books/1201',
          target: 'book1201',
          reqPacket: 'DELETE /books/1201',
          reqJson: '(empty body — remove resource 1201)',
          status: 200,
          statusText: '200 OK',
          resJson: '{ "deleted": 1201, "status": "removed" }',
          applyEffect() {
            store.book1201 = null;
          }
        };
      }
      return {
        method: 'DELETE',
        path: '/books/1201',
        target: 'book1201',
        reqPacket: 'DELETE /books/1201',
        reqJson: '(empty body — target 1201 missing)',
        status: 404,
        statusText: '404 Not Found',
        resJson: '{ "error": "Book 1201 not found in catalog" }',
        applyEffect() {}
      };
    }

    // POST /loans
    const loanId = store.nextLoanId;
    return {
      method: 'POST',
      path: '/loans',
      target: 'loans',
      reqPacket: 'POST { "bookId": 42 }',
      reqJson: '{ "bookId": 42, "patron": "reader-7" }',
      status: 201,
      statusText: '201 Created',
      resJson: `{ "loanId": ${loanId}, "bookId": 42, "dueDays": 14 }`,
      applyEffect() {
        store.loansCount += 1;
        store.nextLoanId += 1;
        store.book42.available = false;
      }
    };
  }

  function dispatchRequest(actionKey) {
    state.actionKey = actionKey;
    state.tx = buildTransaction(actionKey);
    state.tx.applied = false;
    state.progress = 0;
    state.running = true;

    buttons.forEach((btn, key) => {
      const active = key === actionKey;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active) {
        btn.classList.add('is-active');
      } else {
        btn.classList.remove('is-active');
      }
    });

    liveOutput.textContent = `${state.tx.method} ${state.tx.path} returns ${state.tx.statusText}`;
  }

  ACTIONS.forEach((act) => {
    const btn = createEl(
      'button',
      {
        type: 'button',
        class: act.key === 'delete1201' ? 'btn btn--danger' : 'btn',
        'aria-pressed': 'false'
      },
      act.label
    );
    btn.addEventListener('click', () => dispatchRequest(act.key));
    buttons.set(act.key, btn);
    group.appendChild(btn);
  });

  controlsEl.appendChild(group);
  controlsEl.appendChild(liveOutput);

  // Start initial demo packet immediately
  dispatchRequest('get42');

  const cancelLoop = animate((dt) => {
    const { ctx, width, height } = engine;
    if (state.running) {
      state.progress = clamp(state.progress + dt / state.duration, 0, 1);
      if (state.tx && !state.tx.applied && state.progress >= 0.52) {
        state.tx.applyEffect();
        state.tx.applied = true;
      }
      if (state.progress >= 1) {
        state.running = false;
      }
    }

    const tx = state.tx;
    const p = state.progress;
    const L = computeLayout(width, height);
    const respAccent = tx ? statusAccent(tx.status) : PALETTE.teal;

    drawBlueprintGrid(ctx, width, height, 24);

    // Header labels
    ctx.save();
    ctx.font = `600 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('HTTP CLIENT', L.client.x, 18);
    ctx.fillText('UNIFORM INTERFACE', L.server.x, 18);
    ctx.fillStyle = PALETTE.teal;
    ctx.fillText('RESOURCE CATALOG', L.cards.book42.x, 18);
    ctx.restore();

    const clientRightX = L.client.x + L.client.w;
    const serverLeftX = L.server.x;
    const serverRightX = L.server.x + L.server.w;
    const reqY = L.client.y + 18;
    const resY = L.client.y + L.client.h - 18;

    const targetBox = L.cards[tx ? tx.target : 'book42'];
    const targetMidY = targetBox.y + targetBox.h / 2;
    const serverMidY = L.server.y + L.server.h / 2;

    // Request and Response transport arrows between Client and REST Server
    drawArrow(
      ctx,
      clientRightX + 4,
      reqY,
      serverLeftX - 4,
      reqY,
      p < 0.38 ? PALETTE.amber : 'rgba(245, 166, 35, 0.45)'
    );
    drawArrow(
      ctx,
      serverLeftX - 4,
      resY,
      clientRightX + 4,
      resY,
      p >= 0.66 ? respAccent : 'rgba(154, 166, 178, 0.35)',
      true
    );

    // Connectors from Server to all 3 resources
    Object.entries(L.cards).forEach(([key, card]) => {
      const isTarget = tx && tx.target === key;
      const cy = card.y + card.h / 2;
      drawArrow(
        ctx,
        serverRightX + 4,
        serverMidY,
        card.x - 4,
        cy,
        isTarget && p >= 0.34 ? respAccent : 'rgba(154, 166, 178, 0.24)',
        !isTarget
      );
    });

    // Client and REST API Desk boxes
    const statusBadgeDone = p >= 0.66;
    drawNodeBox(
      ctx,
      L.client.x,
      L.client.y,
      L.client.w,
      L.client.h,
      'Client',
      statusBadgeDone ? tx.statusText : `${tx.method} req`,
      statusBadgeDone ? respAccent : PALETTE.amber
    );

    drawNodeBox(
      ctx,
      L.server.x,
      L.server.y,
      L.server.w,
      L.server.h,
      'REST Desk',
      tx.path,
      p >= 0.52 ? respAccent : PALETTE.teal
    );

    // Resource shelf cards
    const b1201Present = Boolean(store.book1201);
    const b1201Sub = b1201Present
      ? `200 · edition v${store.book1201.edition}`
      : 'Not in catalog (404)';

    drawResourceCard(
      ctx,
      L.cards.book42,
      '/books/42',
      store.book42.available ? 'id:42 · available:true' : 'id:42 · on loan',
      true,
      tx.target === 'book42' && p >= 0.35,
      PALETTE.teal
    );

    drawResourceCard(
      ctx,
      L.cards.book1201,
      '/books/1201',
      b1201Sub,
      b1201Present,
      tx.target === 'book1201' && p >= 0.35,
      tx.status === 404 && p >= 0.5 ? PALETTE.coral : PALETTE.amber
    );

    drawResourceCard(
      ctx,
      L.cards.loans,
      '/loans',
      `${store.loansCount} active loan${store.loansCount === 1 ? '' : 's'}`,
      true,
      tx.target === 'loans' && p >= 0.35,
      PALETTE.amber
    );

    // Status code stamp pill above REST Desk once evaluated
    if (p >= 0.52) {
      ctx.save();
      const pillText = `HTTP ${tx.statusText}`;
      ctx.font = `700 11px ${PALETTE.fontMono}`;
      const pw = Math.ceil(ctx.measureText(pillText).width) + 18;
      const ph = 21;
      const px = L.server.x + L.server.w / 2 - pw / 2;
      const py = L.server.y - ph - 8;

      traceRoundedRect(ctx, px, py, pw, ph, 10);
      ctx.fillStyle = PALETTE.bg;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = respAccent;
      ctx.stroke();

      ctx.fillStyle = respAccent;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pillText, px + pw / 2, py + ph / 2 + 0.5);
      ctx.restore();
    }

    // Animated packets across 4 timeline phases:
    // [0.00..0.35] Client -> REST Desk (Request JSON)
    // [0.35..0.52] REST Desk -> Resource Card (Lookup / Write)
    // [0.52..0.68] Resource Card -> REST Desk (Result)
    // [0.68..1.00] REST Desk -> Client (Response JSON + Status Code)
    if (p < 0.35) {
      drawPacket(
        ctx,
        clientRightX + 4,
        reqY,
        serverLeftX - 4,
        reqY,
        p / 0.35,
        PALETTE.amber,
        tx.reqPacket
      );
    } else if (p < 0.52) {
      drawPacket(
        ctx,
        serverRightX + 4,
        serverMidY,
        targetBox.x - 4,
        targetMidY,
        (p - 0.35) / 0.17,
        PALETTE.amber,
        tx.method
      );
    } else if (p < 0.68) {
      drawPacket(
        ctx,
        targetBox.x - 4,
        targetMidY,
        serverRightX + 4,
        serverMidY,
        (p - 0.52) / 0.16,
        respAccent,
        String(tx.status)
      );
    } else if (p < 1) {
      drawPacket(
        ctx,
        serverLeftX - 4,
        resY,
        clientRightX + 4,
        resY,
        (p - 0.68) / 0.32,
        respAccent,
        `${tx.status} JSON`
      );
    }

    // Bottom HTTP Wire Inspector
    const ins = L.inspector;
    ctx.save();
    traceRoundedRect(ctx, ins.x, ins.y, ins.w, ins.h, 8);
    ctx.fillStyle = 'rgba(15, 20, 27, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = p >= 0.52 ? respAccent : 'rgba(154, 166, 178, 0.28)';
    ctx.stroke();

    const txLeft = ins.x + 12;
    const maxW = Math.max(80, ins.w - 24);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    ctx.font = `700 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.amber;
    ctx.fillText(`REQ → ${tx.method} ${tx.path} HTTP/1.1`, txLeft, ins.y + 17, maxW);

    ctx.font = `500 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText(`      ${tx.reqJson}`, txLeft, ins.y + 35, maxW);

    ctx.font = `700 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = p >= 0.52 ? respAccent : PALETTE.muted;
    const statusHeader =
      p >= 0.52 ? `RES ← HTTP/1.1 ${tx.statusText} (application/json)` : 'RES ← Awaiting resource...';
    ctx.fillText(statusHeader, txLeft, ins.y + 56, maxW);

    ctx.font = `500 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = p >= 0.52 ? PALETTE.ink : PALETTE.muted;
    const bodyLine = p >= 0.52 ? `      ${tx.resJson}` : '      ...';
    ctx.fillText(bodyLine, txLeft, ins.y + 73, maxW);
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
  if (!tag || tag === 'ch02') {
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
