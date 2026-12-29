/**
 * Chapter 04 — MVC Request Loop (ch04-mvc-flow.js)
 * Animated request loop through Router -> Controller -> Model -> Database -> View
 * for /products/42 (Teapot, $24) with accessible Play/Pause and Step controls.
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

const STEPS = Object.freeze([
  {
    index: 0,
    from: 'client',
    to: 'router',
    packet: 'GET /products/42',
    color: PALETTE.amber,
    headline: 'Step 1/6 · Request Enters Router',
    codeLine: 'GET /products/42 → match "/products/:id" (id = 42)',
    detail: 'Convention routes /products/42 without XML plumbing.'
  },
  {
    index: 1,
    from: 'router',
    to: 'controller',
    packet: 'show(id: 42)',
    color: PALETTE.amber,
    headline: 'Step 2/6 · Router → Controller',
    codeLine: 'ProductsController#show (Rails) · product_detail(req, 42) (Django)',
    detail: 'Controller checks permissions and coordinates data lookup.'
  },
  {
    index: 2,
    from: 'controller',
    to: 'model',
    packet: 'Product.find(42)',
    color: PALETTE.teal,
    headline: 'Step 3/6 · Controller → Model',
    codeLine: '@product = Product.find(42) · Product.objects.get(pk=42)',
    detail: 'Model owns domain rules and keeps SQL out of templates.'
  },
  {
    index: 3,
    from: 'model',
    to: 'database',
    packet: 'SELECT id=42',
    color: PALETTE.teal,
    headline: 'Step 4/6 · Model → Database',
    codeLine: 'SELECT id, name, price FROM products WHERE id = $1 [42]',
    detail: 'Parameterized query fetches row #42: { name: "Teapot", price: 24 }.'
  },
  {
    index: 4,
    from: 'database',
    to: 'view',
    packet: 'Teapot · $24',
    color: PALETTE.teal,
    headline: 'Step 5/6 · Database → Model/Controller → View',
    codeLine: 'render "products/show" with { id: 42, name: "Teapot", price: "$24" }',
    detail: 'Hydrated Product record (Teapot, $24) populates the View template.'
  },
  {
    index: 5,
    from: 'view',
    to: 'client',
    packet: '200 OK ($24)',
    color: PALETTE.amber,
    headline: 'Step 6/6 · View → Client Response',
    codeLine: 'HTTP/1.1 200 OK · <article><h1>Teapot</h1><span>$24</span></article>',
    detail: 'Escaped HTML/JSON response completes the /products/42 request loop.'
  }
]);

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

function drawActiveHalo(ctx, box, color, alpha = 0.28) {
  ctx.save();
  traceRoundedRect(ctx, box.x - 3, box.y - 3, box.w + 6, box.h + 6, 10);
  ctx.strokeStyle = color;
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.restore();
}

function computeLayout(width, height) {
  const padX = clamp(Math.round(width * 0.032), 10, 18);
  const inspectorH = 88;
  const inspectorY = height - inspectorH - 10;
  const stageTop = 34;
  const stageH = Math.max(175, inspectorY - stageTop - 10);

  const colGap = clamp(Math.round(width * 0.045), 14, 30);
  const nodeW = Math.floor((width - padX * 2 - colGap * 2) / 3);
  const nodeH = clamp(Math.round(stageH * 0.29), 50, 62);

  const col0 = padX;
  const col1 = padX + nodeW + colGap;
  const col2 = col1 + nodeW + colGap;

  const topY = stageTop + 10;
  const botY = stageTop + stageH - nodeH - 10;

  return {
    padX,
    nodes: {
      client: { x: col0, y: topY, w: nodeW, h: nodeH },
      router: { x: col1, y: topY, w: nodeW, h: nodeH },
      controller: { x: col2, y: topY, w: nodeW, h: nodeH },
      model: { x: col2, y: botY, w: nodeW, h: nodeH },
      database: { x: col1, y: botY, w: nodeW, h: nodeH },
      view: { x: col0, y: botY, w: nodeW, h: nodeH }
    },
    inspector: {
      x: padX,
      y: inspectorY,
      w: width - padX * 2,
      h: inspectorH
    }
  };
}

function segmentEndpoints(nodes, stepIndex) {
  const c = nodes.client;
  const r = nodes.router;
  const ctl = nodes.controller;
  const m = nodes.model;
  const db = nodes.database;
  const v = nodes.view;

  switch (stepIndex) {
    case 0: // Client -> Router
      return {
        x1: c.x + c.w + 4,
        y1: c.y + c.h / 2,
        x2: r.x - 4,
        y2: r.y + r.h / 2
      };
    case 1: // Router -> Controller
      return {
        x1: r.x + r.w + 4,
        y1: r.y + r.h / 2,
        x2: ctl.x - 4,
        y2: ctl.y + ctl.h / 2
      };
    case 2: // Controller -> Model
      return {
        x1: ctl.x + ctl.w / 2,
        y1: ctl.y + ctl.h + 4,
        x2: m.x + m.w / 2,
        y2: m.y - 4
      };
    case 3: // Model -> Database
      return {
        x1: m.x - 4,
        y1: m.y + m.h / 2,
        x2: db.x + db.w + 4,
        y2: db.y + db.h / 2
      };
    case 4: // Database -> View (hydrated via Model/Controller)
      return {
        x1: db.x - 4,
        y1: db.y + db.h / 2,
        x2: v.x + v.w + 4,
        y2: v.y + v.h / 2
      };
    default: // View -> Client
      return {
        x1: v.x + v.w / 2,
        y1: v.y - 4,
        x2: c.x + c.w / 2,
        y2: c.y + c.h + 4
      };
  }
}

/**
 * Initialize the Chapter 04 MVC Flow diagram.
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
    playing: true,
    stepIndex: 0,
    stepProgress: 0, // [0, 1] within current step
    steppingSingle: false,
    stepDuration: 1.15,
    pulse: 0
  };

  // Accessible XHTML controls: Play/Pause, Step, and Reset
  const btnGroup = createEl('div', {
    class: 'control-group',
    role: 'group',
    'aria-label': 'MVC request loop playback controls'
  });

  const playPauseBtn = createEl(
    'button',
    {
      type: 'button',
      class: 'btn is-active',
      'aria-pressed': 'true'
    },
    'Pause'
  );

  const stepBtn = createEl(
    'button',
    {
      type: 'button',
      class: 'btn'
    },
    'Step →'
  );

  const resetBtn = createEl(
    'button',
    {
      type: 'button',
      class: 'btn'
    },
    'Reset'
  );

  const stepIndicator = createEl(
    'output',
    {
      class: 'control-value',
      'aria-live': 'polite'
    },
    'Step 1/6 · Router'
  );

  function syncButtons() {
    playPauseBtn.textContent = state.playing ? 'Pause' : 'Play';
    playPauseBtn.setAttribute('aria-pressed', state.playing ? 'true' : 'false');
    if (state.playing) {
      playPauseBtn.classList.add('is-active');
    } else {
      playPauseBtn.classList.remove('is-active');
    }
    const current = STEPS[state.stepIndex];
    const targetName = current.to.charAt(0).toUpperCase() + current.to.slice(1);
    stepIndicator.textContent = `Step ${state.stepIndex + 1}/6 → ${targetName}`;
  }

  playPauseBtn.addEventListener('click', () => {
    state.playing = !state.playing;
    state.steppingSingle = false;
    syncButtons();
  });

  stepBtn.addEventListener('click', () => {
    // Pause continuous loop and animate cleanly through one single hop
    state.playing = false;
    if (state.steppingSingle || state.stepProgress >= 0.98) {
      state.stepIndex = (state.stepIndex + 1) % STEPS.length;
      state.stepProgress = 0;
    }
    state.steppingSingle = true;
    syncButtons();
  });

  resetBtn.addEventListener('click', () => {
    state.playing = false;
    state.steppingSingle = false;
    state.stepIndex = 0;
    state.stepProgress = 0;
    syncButtons();
  });

  btnGroup.appendChild(playPauseBtn);
  btnGroup.appendChild(stepBtn);
  btnGroup.appendChild(resetBtn);
  controlsEl.appendChild(btnGroup);
  controlsEl.appendChild(stepIndicator);

  const cancelLoop = animate((dt, elapsed) => {
    const { ctx, width, height } = engine;
    state.pulse = elapsed;

    if (state.playing) {
      state.stepProgress += dt / state.stepDuration;
      if (state.stepProgress >= 1) {
        state.stepProgress -= 1;
        state.stepIndex = (state.stepIndex + 1) % STEPS.length;
        syncButtons();
      }
    } else if (state.steppingSingle) {
      state.stepProgress = clamp(state.stepProgress + dt / 0.55, 0, 1);
      if (state.stepProgress >= 1) {
        state.steppingSingle = false;
      }
    }

    const L = computeLayout(width, height);
    const N = L.nodes;
    const activeStep = STEPS[state.stepIndex];

    drawBlueprintGrid(ctx, width, height, 24);

    // Header strip
    ctx.save();
    ctx.font = `600 10px ${PALETTE.fontMono}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = PALETTE.amber;
    ctx.fillText('REQUEST: GET /products/42', L.padX, 18);
    ctx.textAlign = 'right';
    ctx.fillStyle = PALETTE.teal;
    ctx.fillText('RECORD: #42 "Teapot" ($24)', width - L.padX, 18);
    ctx.restore();

    // Subtle Controller -> View convention orchestration guide line
    ctx.save();
    drawArrow(
      ctx,
      N.controller.x + 6,
      N.controller.y + N.controller.h - 2,
      N.view.x + N.view.w - 6,
      N.view.y + 2,
      state.stepIndex === 4 ? 'rgba(79, 209, 197, 0.55)' : 'rgba(154, 166, 178, 0.16)',
      [4, 5]
    );
    ctx.restore();

    // Draw all 6 loop arrows
    for (let i = 0; i < STEPS.length; i += 1) {
      const seg = segmentEndpoints(N, i);
      const isCurrent = i === state.stepIndex;
      const isCompletedInCycle = i < state.stepIndex;
      const arrowColor = isCurrent
        ? STEPS[i].color
        : isCompletedInCycle
          ? 'rgba(79, 209, 197, 0.52)'
          : 'rgba(154, 166, 178, 0.3)';
      drawArrow(ctx, seg.x1, seg.y1, seg.x2, seg.y2, arrowColor, i === 5);
    }

    // Station metadata
    const stationMeta = [
      {
        key: 'client',
        label: 'Browser',
        sub: state.stepIndex === 5 && state.stepProgress > 0.65 ? '200 · Teapot $24' : 'GET /products/42',
        accent: PALETTE.amber
      },
      {
        key: 'router',
        label: '1. Router',
        sub: '/products/:id',
        accent: PALETTE.amber
      },
      {
        key: 'controller',
        label: '2. Controller',
        sub: 'Products#show',
        accent: PALETTE.amber
      },
      {
        key: 'model',
        label: '3. Model',
        sub: 'Product.find(42)',
        accent: PALETTE.teal
      },
      {
        key: 'database',
        label: '4. Database',
        sub: '#42 Teapot · $24',
        accent: PALETTE.teal
      },
      {
        key: 'view',
        label: '5. View',
        sub: 'Teapot — $24',
        accent: PALETTE.teal
      }
    ];

    const arrivedTarget = state.stepProgress >= 0.55 ? activeStep.to : activeStep.from;
    const haloAlpha = 0.26 + 0.14 * Math.sin(state.pulse * 5.5);

    stationMeta.forEach((st) => {
      const box = N[st.key];
      const isFocused = st.key === arrivedTarget;
      drawNodeBox(
        ctx,
        box.x,
        box.y,
        box.w,
        box.h,
        st.label,
        st.sub,
        isFocused ? activeStep.color : st.accent
      );
      if (isFocused) {
        drawActiveHalo(ctx, box, activeStep.color, haloAlpha);
      }
    });

    // Animated packet along current hop
    const activeSeg = segmentEndpoints(N, state.stepIndex);
    drawPacket(
      ctx,
      activeSeg.x1,
      activeSeg.y1,
      activeSeg.x2,
      activeSeg.y2,
      state.stepProgress,
      activeStep.color,
      activeStep.packet
    );

    // Bottom MVC Inspector Card
    const ins = L.inspector;
    ctx.save();
    traceRoundedRect(ctx, ins.x, ins.y, ins.w, ins.h, 8);
    ctx.fillStyle = 'rgba(15, 20, 27, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = activeStep.color;
    ctx.stroke();

    const textX = ins.x + 12;
    const maxW = Math.max(80, ins.w - 24);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    ctx.font = `700 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = activeStep.color;
    ctx.fillText(activeStep.headline, textX, ins.y + 18, maxW);

    ctx.font = `600 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText(activeStep.codeLine, textX, ins.y + 42, maxW);

    ctx.font = `500 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText(activeStep.detail, textX, ins.y + 66, maxW);
    ctx.restore();
  });

  syncButtons();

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
  if (!tag || tag === 'ch04') {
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
