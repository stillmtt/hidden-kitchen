/**
 * Chapter 16 — The Twelve Factors (ch16-twelve-factors.js)
 * Interactive 12-Factor architecture board where clicking any of the 12 factors
 * highlights the corresponding layer on the blueprint (Code & Build, Config,
 * Port Ingress, Stateless Processes & Disposability, Backing Services, Logs)
 * and links directly back to its concept chapter(s).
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

const FACTORS = Object.freeze([
  {
    num: 'I',
    short: 'Codebase',
    name: 'I. Codebase',
    phase: 'codebase',
    layer: 'code',
    layerBadge: 'CODE & BUILD PIPELINE',
    rule: 'One version-controlled repo produces many immutable deploys.',
    chapters: [
      { code: 'Ch 01', title: 'The Kitchen Behind the Restaurant', file: 'ch01-kitchen.xhtml' },
      { code: 'Ch 04', title: 'Frameworks That Shipped', file: 'ch04-frameworks.xhtml' }
    ]
  },
  {
    num: 'II',
    short: 'Deps',
    name: 'II. Dependencies',
    phase: 'codebase',
    layer: 'code',
    layerBadge: 'EXPLICIT MANIFEST & ISOLATION',
    rule: 'Declare & lock exact packages; never rely on implicit host globals.',
    chapters: [
      { code: 'Ch 04', title: 'Frameworks That Shipped', file: 'ch04-frameworks.xhtml' },
      { code: 'Ch 10', title: 'Servers You Never See', file: 'ch10-serverless.xhtml' }
    ]
  },
  {
    num: 'III',
    short: 'Config',
    name: 'III. Config',
    phase: 'deploy',
    layer: 'config',
    layerBadge: 'ENVIRONMENT CONFIG (ENV)',
    rule: 'Inject URLs, credentials, and per-deploy knobs via environment vars.',
    chapters: [
      { code: 'Ch 05', title: 'Remembering Nothing', file: 'ch05-stateless.xhtml' },
      { code: 'Ch 01', title: 'The Kitchen Behind the Restaurant', file: 'ch01-kitchen.xhtml' }
    ]
  },
  {
    num: 'IV',
    short: 'Backing',
    name: 'IV. Backing Services',
    phase: 'deploy',
    layer: 'backing',
    layerBadge: 'ATTACHED BACKING SERVICES',
    rule: 'Treat DBs, Redis caches, and Kafka brokers as swappable URL resources.',
    chapters: [
      { code: 'Ch 06', title: 'The Fast Shelf', file: 'ch06-redis-cache.xhtml' },
      { code: 'Ch 08', title: 'The Log That Remembers Everything', file: 'ch08-kafka-log.xhtml' },
      { code: 'Ch 02', title: 'A Contract Between Programs', file: 'ch02-rest.xhtml' }
    ]
  },
  {
    num: 'V',
    short: 'Build/Run',
    name: 'V. Build, Release, Run',
    phase: 'codebase',
    layer: 'code',
    layerBadge: 'IMMUTABLE RELEASE BUNDLE',
    rule: 'Combine immutable build + ENV config into numbered rollback-ready releases.',
    chapters: [
      { code: 'Ch 04', title: 'Frameworks That Shipped', file: 'ch04-frameworks.xhtml' },
      { code: 'Ch 14', title: 'Breaking Things on Purpose', file: 'ch14-chaos-sre.xhtml' }
    ]
  },
  {
    num: 'VI',
    short: 'Processes',
    name: 'VI. Processes',
    phase: 'runtime',
    layer: 'stateless',
    layerBadge: 'STATELESS SHARE-NOTHING POOL',
    rule: 'Keep workers stateless; push durable session & ledger truth to backing stores.',
    chapters: [
      { code: 'Ch 05', title: 'Remembering Nothing', file: 'ch05-stateless.xhtml' },
      { code: 'Ch 10', title: 'Servers You Never See', file: 'ch10-serverless.xhtml' }
    ]
  },
  {
    num: 'VII',
    short: 'Port Bind',
    name: 'VII. Port Binding',
    phase: 'deploy',
    layer: 'port',
    layerBadge: 'SELF-CONTAINED PORT INGRESS',
    rule: 'Export HTTP or gRPC contracts directly by binding to a local port.',
    chapters: [
      { code: 'Ch 02', title: 'A Contract Between Programs', file: 'ch02-rest.xhtml' },
      { code: 'Ch 03', title: 'Ask for Exactly What You Need', file: 'ch03-graphql-grpc.xhtml' },
      { code: 'Ch 09', title: 'One Big Program or Many Small Ones', file: 'ch09-microservices.xhtml' }
    ]
  },
  {
    num: 'VIII',
    short: 'Scale Out',
    name: 'VIII. Concurrency',
    phase: 'runtime',
    layer: 'stateless',
    layerBadge: 'HORIZONTAL PROCESS CONCURRENCY',
    rule: 'Split web and queue worker process types and scale horizontally.',
    chapters: [
      { code: 'Ch 07', title: 'Take a Number', file: 'ch07-queues.xhtml' },
      { code: 'Ch 12', title: 'Not Too Many at Once', file: 'ch12-rate-limiting.xhtml' },
      { code: 'Ch 05', title: 'Remembering Nothing', file: 'ch05-stateless.xhtml' }
    ]
  },
  {
    num: 'IX',
    short: 'Disposable',
    name: 'IX. Disposability',
    phase: 'runtime',
    layer: 'disposability',
    layerBadge: 'FAST BOOT & GRACEFUL SIGTERM',
    rule: 'Boot fast, drain in-flight requests cleanly on SIGTERM, survive Chaos kills.',
    chapters: [
      { code: 'Ch 14', title: 'Breaking Things on Purpose', file: 'ch14-chaos-sre.xhtml' },
      { code: 'Ch 11', title: 'Charging Only Once', file: 'ch11-idempotency.xhtml' },
      { code: 'Ch 07', title: 'Take a Number', file: 'ch07-queues.xhtml' }
    ]
  },
  {
    num: 'X',
    short: 'Parity',
    name: 'X. Dev/Prod Parity',
    phase: 'codebase',
    layer: 'config',
    layerBadge: 'DEV / PROD ENVIRONMENT PARITY',
    rule: 'Align local and production engines, UTC clock rules, and continuous deploys.',
    chapters: [
      { code: 'Ch 15', title: 'What Time Is It, Really', file: 'ch15-time.xhtml' },
      { code: 'Ch 14', title: 'Breaking Things on Purpose', file: 'ch14-chaos-sre.xhtml' },
      { code: 'Ch 04', title: 'Frameworks That Shipped', file: 'ch04-frameworks.xhtml' }
    ]
  },
  {
    num: 'XI',
    short: 'Logs',
    name: 'XI. Logs',
    phase: 'runtime',
    layer: 'logs',
    layerBadge: 'STDOUT EVENT STREAM TELEMETRY',
    rule: 'Write unbuffered structured events to stdout; stream to collectors & traces.',
    chapters: [
      { code: 'Ch 13', title: 'Seeing Inside a Running System', file: 'ch13-observability.xhtml' },
      { code: 'Ch 08', title: 'The Log That Remembers Everything', file: 'ch08-kafka-log.xhtml' }
    ]
  },
  {
    num: 'XII',
    short: 'Admin',
    name: 'XII. Admin Processes',
    phase: 'deploy',
    layer: 'disposability',
    layerBadge: 'RELEASE-ISOLATED ADMIN TASKS',
    rule: 'Run migrations & idempotent backfills inside the exact release & config.',
    chapters: [
      { code: 'Ch 11', title: 'Charging Only Once', file: 'ch11-idempotency.xhtml' },
      { code: 'Ch 15', title: 'What Time Is It, Really', file: 'ch15-time.xhtml' },
      { code: 'Ch 04', title: 'Frameworks That Shipped', file: 'ch04-frameworks.xhtml' }
    ]
  }
]);

const PHASES = Object.freeze([
  { id: 'all', label: 'All (12)' },
  { id: 'codebase', label: 'Codebase' },
  { id: 'deploy', label: 'Deploy' },
  { id: 'runtime', label: 'Runtime' }
]);

function createEl(tag, attrs = {}, text = '') {
  const isXhtml =
    typeof document !== 'undefined' &&
    document.documentElement &&
    document.documentElement.namespaceURI === XHTML_NS;
  const node = isXhtml
    ? document.createElementNS(XHTML_NS, tag)
    : document.createElement(tag);

  for (const [key, val] of Object.entries(attrs)) {
    if (val === null || val === undefined || val === false) {
      continue;
    }
    if (key === 'className') {
      node.setAttribute('class', String(val));
    } else if (val === true) {
      node.setAttribute(key, key);
    } else {
      node.setAttribute(key, String(val));
    }
  }
  if (text !== '') {
    node.textContent = String(text);
  }
  return node;
}

function clearEl(el) {
  if (!el) {
    return;
  }
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function resolveElement(target, fallbackSelector) {
  if (typeof document === 'undefined') {
    return null;
  }
  if (typeof target === 'string') {
    return document.querySelector(target);
  }
  if (target && typeof target === 'object') {
    return target;
  }
  return fallbackSelector ? document.querySelector(fallbackSelector) : null;
}

function resolveChapterHref(file) {
  if (typeof window === 'undefined' || !window.location) {
    return file;
  }
  const path = window.location.pathname || '';
  return path.includes('/chapters/') ? file : `chapters/${file}`;
}

function phaseAccent(phase) {
  if (phase === 'codebase') {
    return PALETTE.amber;
  }
  if (phase === 'deploy') {
    return PALETTE.teal;
  }
  return PALETTE.coral;
}

/**
 * Initialize the Chapter 16 Twelve-Factor Architecture Board diagram.
 * @param {HTMLCanvasElement|string} [canvasOrSelector='#diagram-canvas']
 * @param {HTMLElement|string} [controlsOrSelector='#diagram-controls']
 * @returns {{ destroy: () => void } | null}
 */
export function init(
  canvasOrSelector = '#diagram-canvas',
  controlsOrSelector = '#diagram-controls'
) {
  const canvas = resolveElement(canvasOrSelector, '#diagram-canvas');
  if (!canvas) {
    return null;
  }
  const controlsEl = resolveElement(controlsOrSelector, '#diagram-controls');

  if (instances.has(canvas)) {
    instances.get(canvas).destroy();
  }

  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const viewport = setupCanvas(canvas);

  const state = {
    selectedIndex: 5, // Default VI. Processes (Statelessness) for immediate clarity
    hoveredIndex: -1,
    hoveringChapterLink: false,
    phaseFilter: 'all',
    packetT: 0.35,
    plaqueBoxes: [],
    layerBoxes: [],
    chapterLinkBox: null
  };

  const phaseButtons = [];
  let factorSelect = null;
  let linksContainer = null;

  function selectFactor(index) {
    state.selectedIndex = clamp(index, 0, FACTORS.length - 1);
    syncControlsUI();
  }

  function syncControlsUI() {
    phaseButtons.forEach(({ id, btn }) => {
      const active = state.phaseFilter === id;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.setAttribute('class', active ? 'is-active' : '');
    });

    if (factorSelect) {
      factorSelect.value = String(state.selectedIndex);
    }

    if (linksContainer) {
      clearEl(linksContainer);
      const factor = FACTORS[state.selectedIndex];
      factor.chapters.forEach((ch, idx) => {
        const link = createEl(
          'a',
          {
            href: resolveChapterHref(ch.file),
            className: idx === 0 ? 'btn btn--primary' : 'btn'
          },
          idx === 0 ? `→ ${ch.code}: ${ch.title}` : ch.code
        );
        linksContainer.appendChild(link);
      });
    }
  }

  function buildControls() {
    if (!controlsEl) {
      return;
    }
    clearEl(controlsEl);
    phaseButtons.length = 0;

    // Lifecycle Phase Filter (All / Codebase / Deploy / Runtime)
    const phaseGroup = createEl('div', {
      className: 'segmented-control',
      role: 'group',
      'aria-label': 'Filter factors by lifecycle phase'
    });

    PHASES.forEach((p) => {
      const btn = createEl(
        'button',
        {
          type: 'button',
          'aria-pressed': p.id === state.phaseFilter ? 'true' : 'false',
          className: p.id === state.phaseFilter ? 'is-active' : ''
        },
        p.label
      );
      btn.addEventListener('click', () => {
        state.phaseFilter = p.id;
        if (p.id !== 'all' && FACTORS[state.selectedIndex].phase !== p.id) {
          const firstMatch = FACTORS.findIndex((f) => f.phase === p.id);
          if (firstMatch >= 0) {
            state.selectedIndex = firstMatch;
          }
        }
        syncControlsUI();
      });
      phaseButtons.push({ id: p.id, btn });
      phaseGroup.appendChild(btn);
    });

    // Accessible Factor Dropdown Selector
    factorSelect = createEl('select', {
      className: 'control-select',
      'aria-label': 'Select one of the twelve factors'
    });
    FACTORS.forEach((f, idx) => {
      const opt = createEl('option', { value: String(idx) }, f.name);
      factorSelect.appendChild(opt);
    });
    factorSelect.addEventListener('change', (evt) => {
      selectFactor(Number(evt.target.value) || 0);
    });

    // Live Concept Chapter Back-Links
    linksContainer = createEl('div', { className: 'control-group' });

    controlsEl.appendChild(phaseGroup);
    controlsEl.appendChild(factorSelect);
    controlsEl.appendChild(linksContainer);

    syncControlsUI();
  }

  function getPointer(evt) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: evt.clientX - rect.left,
      y: evt.clientY - rect.top
    };
  }

  function hitTest(px, py) {
    if (
      state.chapterLinkBox &&
      px >= state.chapterLinkBox.x &&
      px <= state.chapterLinkBox.x + state.chapterLinkBox.w &&
      py >= state.chapterLinkBox.y &&
      py <= state.chapterLinkBox.y + state.chapterLinkBox.h
    ) {
      return { type: 'link' };
    }

    for (let i = 0; i < state.plaqueBoxes.length; i += 1) {
      const b = state.plaqueBoxes[i];
      if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
        return { type: 'factor', index: b.index };
      }
    }

    for (let i = 0; i < state.layerBoxes.length; i += 1) {
      const b = state.layerBoxes[i];
      if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
        return { type: 'layer', layer: b.layer };
      }
    }

    return null;
  }

  function handlePointerMove(evt) {
    const { x, y } = getPointer(evt);
    const hit = hitTest(x, y);
    state.hoveredIndex = hit && hit.type === 'factor' ? hit.index : -1;
    state.hoveringChapterLink = Boolean(hit && hit.type === 'link');
    canvas.style.cursor = hit ? 'pointer' : 'default';
  }

  function handlePointerLeave() {
    state.hoveredIndex = -1;
    state.hoveringChapterLink = false;
    canvas.style.cursor = 'default';
  }

  function handleClick(evt) {
    const { x, y } = getPointer(evt);
    const hit = hitTest(x, y);
    if (!hit) {
      return;
    }
    if (hit.type === 'link') {
      const primary = FACTORS[state.selectedIndex].chapters[0];
      if (primary && typeof window !== 'undefined') {
        window.location.href = resolveChapterHref(primary.file);
      }
      return;
    }
    if (hit.type === 'factor') {
      selectFactor(hit.index);
      return;
    }
    if (hit.type === 'layer') {
      // Cycle through factors mapped to this architectural layer
      const matching = [];
      FACTORS.forEach((f, idx) => {
        if (f.layer === hit.layer) {
          matching.push(idx);
        }
      });
      if (matching.length > 0) {
        const curPos = matching.indexOf(state.selectedIndex);
        const nextIdx = matching[(curPos + 1) % matching.length];
        selectFactor(nextIdx);
      }
    }
  }

  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerleave', handlePointerLeave);
  canvas.addEventListener('click', handleClick);

  function drawLayerGlow(ctx, box, color, pulse) {
    ctx.save();
    traceRoundedRect(ctx, box.x - 3, box.y - 3, box.w + 6, box.h + 6, 10);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.12 + pulse * 0.08;
    ctx.fill();
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();
  }

  buildControls();

  const stopAnimation = animate((dt, elapsed) => {
    const W = viewport.width;
    const H = viewport.height;
    const { ctx } = viewport;
    const compact = W < 500;
    const padX = clamp(Math.round(W * 0.025), 10, 18);

    if (!reducedMotion) {
      state.packetT = (state.packetT + dt * 0.58) % 1;
    }

    drawBlueprintGrid(ctx, W, H, 24);

    const activeFactor = FACTORS[state.selectedIndex];
    const activeAccent = phaseAccent(activeFactor.phase);
    const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(elapsed * 3.4);

    const topY = 12;
    const footerY = H - 72;
    const boardH = footerY - topY - 10;

    // -----------------------------------------------------------------------
    // 1. Left Matrix: 12 Brass-Accented Factor Plaques (3 cols x 4 rows)
    // -----------------------------------------------------------------------
    const leftW = compact
      ? clamp(Math.round(W * 0.44), 144, 196)
      : clamp(Math.round(W * 0.42), 210, 268);
    const cols = 3;
    const rows = 4;
    const gap = compact ? 5 : 7;
    const plaqueStartY = topY + 20;
    const plaqueGridH = boardH - 20;
    const tileW = (leftW - gap * (cols - 1)) / cols;
    const tileH = (plaqueGridH - gap * (rows - 1)) / rows;

    ctx.save();
    ctx.font = `700 ${compact ? 9.5 : 10.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('12 FACTOR PLAQUES (CLICK)', padX, topY);
    ctx.restore();

    state.plaqueBoxes = [];

    FACTORS.forEach((factor, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const tx = padX + col * (tileW + gap);
      const ty = plaqueStartY + row * (tileH + gap);

      state.plaqueBoxes.push({ index: idx, x: tx, y: ty, w: tileW, h: tileH });

      const isSelected = idx === state.selectedIndex;
      const isHovered = idx === state.hoveredIndex;
      const matchesFilter =
        state.phaseFilter === 'all' || factor.phase === state.phaseFilter;
      const fAccent = phaseAccent(factor.phase);

      ctx.save();
      if (!matchesFilter && !isSelected) {
        ctx.globalAlpha = 0.34;
      }

      traceRoundedRect(ctx, tx, ty, tileW, tileH, 6);
      ctx.fillStyle = isSelected
        ? PALETTE.elevated
        : isHovered
          ? 'rgba(29, 38, 50, 0.78)'
          : PALETTE.surface;
      ctx.fill();

      ctx.lineWidth = isSelected ? 2 : 1.1;
      ctx.strokeStyle = isSelected
        ? fAccent
        : isHovered
          ? PALETTE.ink
          : 'rgba(154, 166, 178, 0.28)';
      ctx.stroke();

      // Top brass/phase accent strip
      ctx.save();
      traceRoundedRect(ctx, tx, ty, tileW, tileH, 6);
      ctx.clip();
      ctx.fillStyle = fAccent;
      ctx.globalAlpha = isSelected ? 1 : 0.7;
      ctx.fillRect(tx, ty, tileW, 3);
      ctx.restore();

      // Roman numeral + short label
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${compact ? 10 : 11}px ${PALETTE.fontMono}`;
      ctx.fillStyle = isSelected ? fAccent : PALETTE.ink;
      ctx.fillText(factor.num, tx + tileW / 2, ty + tileH * 0.38);

      ctx.font = `500 ${compact ? 8.5 : 9.5}px ${PALETTE.fontMono}`;
      ctx.fillStyle = isSelected ? PALETTE.ink : PALETTE.muted;
      ctx.fillText(factor.short, tx + tileW / 2, ty + tileH * 0.72, tileW - 6);

      ctx.restore();
    });

    // -----------------------------------------------------------------------
    // 2. Right Side: Layered 12-Factor Architecture Blueprint
    // -----------------------------------------------------------------------
    const bpX = padX + leftW + (compact ? 12 : 18);
    const bpW = W - bpX - padX;
    const bpTop = plaqueStartY;
    const bpH = plaqueGridH;

    ctx.save();
    ctx.font = `700 ${compact ? 9.5 : 10.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = activeAccent;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`LAYER: ${activeFactor.layerBadge}`, bpX, topY, bpW);
    ctx.restore();

    const rowGap = 14;
    const boxH = (bpH - rowGap * 2) / 3;
    const halfGap = compact ? 8 : 12;
    const halfW = (bpW - halfGap) / 2;

    // 6 distinct architectural layer boxes arranged across 3 blueprint tiers:
    // Tier 1: [Code & Build]   [Config (ENV)]
    // Tier 2: [Port :8080]     [Stateless Pool]   (+ Disposability / Admin overlay)
    // Tier 3: [Backing Svcs]   [Event Logs]
    const codeBox = { x: bpX, y: bpTop, w: halfW, h: boxH, layer: 'code' };
    const configBox = {
      x: bpX + halfW + halfGap,
      y: bpTop,
      w: halfW,
      h: boxH,
      layer: 'config'
    };

    const tier2Y = bpTop + boxH + rowGap;
    const portW = Math.round(bpW * 0.31);
    const poolW = bpW - portW - halfGap;
    const portBox = { x: bpX, y: tier2Y, w: portW, h: boxH, layer: 'port' };
    const poolBox = {
      x: bpX + portW + halfGap,
      y: tier2Y,
      w: poolW,
      h: boxH,
      layer: 'stateless'
    };

    const tier3Y = tier2Y + boxH + rowGap;
    const backingBox = { x: bpX, y: tier3Y, w: halfW, h: boxH, layer: 'backing' };
    const logsBox = {
      x: bpX + halfW + halfGap,
      y: tier3Y,
      w: halfW,
      h: boxH,
      layer: 'logs'
    };

    state.layerBoxes = [
      codeBox,
      configBox,
      portBox,
      poolBox,
      backingBox,
      logsBox
    ];

    const targetLayer = activeFactor.layer;

    // Connector arrows between architectural layers
    const arrowMuted = 'rgba(154, 166, 178, 0.32)';
    const codeMidX = codeBox.x + codeBox.w / 2;
    const cfgMidX = configBox.x + configBox.w / 2;
    const poolLeftTargetX = poolBox.x + poolBox.w * 0.3;
    const poolRightTargetX = poolBox.x + poolBox.w * 0.72;

    // Code/Build -> Stateless Process Pool
    drawArrow(
      ctx,
      codeMidX,
      codeBox.y + codeBox.h + 2,
      poolLeftTargetX,
      poolBox.y - 3,
      targetLayer === 'code' ? activeAccent : arrowMuted,
      false
    );
    // Config ENV -> Stateless Process Pool
    drawArrow(
      ctx,
      cfgMidX,
      configBox.y + configBox.h + 2,
      poolRightTargetX,
      poolBox.y - 3,
      targetLayer === 'config' ? activeAccent : arrowMuted,
      true
    );
    // Port Binding -> Stateless Process Pool
    drawArrow(
      ctx,
      portBox.x + portBox.w + 2,
      portBox.y + portBox.h / 2,
      poolBox.x - 3,
      poolBox.y + poolBox.h / 2,
      targetLayer === 'port' ? activeAccent : arrowMuted,
      false
    );
    // Stateless Pool -> Attached Backing Services
    drawArrow(
      ctx,
      poolLeftTargetX,
      poolBox.y + poolBox.h + 2,
      backingBox.x + backingBox.w / 2,
      backingBox.y - 3,
      targetLayer === 'backing' || targetLayer === 'stateless'
        ? activeAccent
        : arrowMuted,
      false
    );
    // Stateless Pool -> stdout Event Stream Logs
    drawArrow(
      ctx,
      poolRightTargetX,
      poolBox.y + poolBox.h + 2,
      logsBox.x + logsBox.w / 2,
      logsBox.y - 3,
      targetLayer === 'logs' ? activeAccent : arrowMuted,
      false
    );

    // Highlight active layer box before drawing crisp nodes
    let highlightedBox = poolBox;
    if (targetLayer === 'code') {
      highlightedBox = codeBox;
    } else if (targetLayer === 'config') {
      highlightedBox = configBox;
    } else if (targetLayer === 'port') {
      highlightedBox = portBox;
    } else if (targetLayer === 'backing') {
      highlightedBox = backingBox;
    } else if (targetLayer === 'logs') {
      highlightedBox = logsBox;
    }
    drawLayerGlow(ctx, highlightedBox, activeAccent, pulse);

    // Draw the 6 Blueprint Layer Nodes
    drawNodeBox(
      ctx,
      codeBox.x,
      codeBox.y,
      codeBox.w,
      codeBox.h,
      compact ? 'Code & Build' : 'Code · Build · Release',
      compact ? 'Git + Lockfile' : 'I · II · V Immutable',
      targetLayer === 'code' ? activeAccent : PALETTE.muted
    );

    drawNodeBox(
      ctx,
      configBox.x,
      configBox.y,
      configBox.w,
      configBox.h,
      compact ? 'ENV Config' : 'Config (ENV Vars)',
      compact ? 'Secrets · Parity' : 'III · X Env & Parity',
      targetLayer === 'config' ? activeAccent : PALETTE.muted
    );

    drawNodeBox(
      ctx,
      portBox.x,
      portBox.y,
      portBox.w,
      portBox.h,
      compact ? ':8080' : 'Port :8080',
      'VII HTTP/gRPC',
      targetLayer === 'port' ? activeAccent : PALETTE.muted
    );

    const isPoolActive =
      targetLayer === 'stateless' || targetLayer === 'disposability';
    const poolSub =
      activeFactor.num === 'IX'
        ? 'SIGTERM Graceful Drain'
        : activeFactor.num === 'XII'
          ? 'One-Off Admin Release'
          : compact
            ? 'Web + Workers'
            : 'VI · VIII · IX · XII';

    drawNodeBox(
      ctx,
      poolBox.x,
      poolBox.y,
      poolBox.w,
      poolBox.h,
      compact ? 'Stateless Pool' : 'Stateless Processes',
      poolSub,
      isPoolActive ? activeAccent : PALETTE.teal
    );

    drawNodeBox(
      ctx,
      backingBox.x,
      backingBox.y,
      backingBox.w,
      backingBox.h,
      compact ? 'Backing Svcs' : 'Backing Services',
      compact ? 'DB · Redis · Log' : 'IV DB · Redis · Kafka',
      targetLayer === 'backing' ? activeAccent : PALETTE.muted
    );

    drawNodeBox(
      ctx,
      logsBox.x,
      logsBox.y,
      logsBox.w,
      logsBox.h,
      compact ? 'stdout Logs' : 'Event Stream Logs',
      compact ? 'XI → Traces' : 'XI stdout → Traces',
      targetLayer === 'logs' ? activeAccent : PALETTE.muted
    );

    // Animated packet along the active factor's architectural arrow!
    if (targetLayer === 'code') {
      drawPacket(
        ctx,
        codeMidX,
        codeBox.y + codeBox.h + 2,
        poolLeftTargetX,
        poolBox.y - 3,
        state.packetT,
        activeAccent,
        'release'
      );
    } else if (targetLayer === 'config') {
      drawPacket(
        ctx,
        cfgMidX,
        configBox.y + configBox.h + 2,
        poolRightTargetX,
        poolBox.y - 3,
        state.packetT,
        activeAccent,
        'ENV'
      );
    } else if (targetLayer === 'port') {
      drawPacket(
        ctx,
        portBox.x + portBox.w + 2,
        portBox.y + portBox.h / 2,
        poolBox.x - 3,
        poolBox.y + poolBox.h / 2,
        state.packetT,
        activeAccent,
        ':8080'
      );
    } else if (targetLayer === 'backing') {
      drawPacket(
        ctx,
        poolLeftTargetX,
        poolBox.y + poolBox.h + 2,
        backingBox.x + backingBox.w / 2,
        backingBox.y - 3,
        state.packetT,
        activeAccent,
        'URL'
      );
    } else if (targetLayer === 'logs') {
      drawPacket(
        ctx,
        poolRightTargetX,
        poolBox.y + poolBox.h + 2,
        logsBox.x + logsBox.w / 2,
        logsBox.y - 3,
        state.packetT,
        activeAccent,
        'stdout'
      );
    } else {
      // Stateless / Concurrency / Disposability / Admin flow through pool -> backing
      drawPacket(
        ctx,
        poolLeftTargetX,
        poolBox.y + poolBox.h + 2,
        backingBox.x + backingBox.w / 2,
        backingBox.y - 3,
        state.packetT,
        activeAccent,
        activeFactor.num === 'IX' ? 'SIGTERM' : activeFactor.num === 'XII' ? 'migrate' : 'state'
      );
    }

    // -----------------------------------------------------------------------
    // 3. Bottom Synthesis Card + Clickable Concept Chapter Pill
    // -----------------------------------------------------------------------
    const cardH = H - footerY - 10;
    traceRoundedRect(ctx, padX, footerY, W - padX * 2, cardH, 8);
    ctx.fillStyle = PALETTE.surface;
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = activeAccent;
    ctx.stroke();

    const primaryCh = activeFactor.chapters[0];
    const linkLabel = compact ? `${primaryCh.code} ↗` : `Open ${primaryCh.code} ↗`;

    ctx.save();
    ctx.font = `700 10.5px ${PALETTE.fontMono}`;
    const linkW = Math.ceil(ctx.measureText(linkLabel).width) + 20;
    const linkH = 26;
    const linkX = W - padX - 12 - linkW;
    const linkY = footerY + (cardH - linkH) / 2;

    state.chapterLinkBox = { x: linkX, y: linkY, w: linkW, h: linkH };

    traceRoundedRect(ctx, linkX, linkY, linkW, linkH, 6);
    ctx.fillStyle = state.hoveringChapterLink
      ? activeAccent
      : 'rgba(245, 166, 35, 0.14)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = activeAccent;
    ctx.stroke();

    ctx.fillStyle = state.hoveringChapterLink ? PALETTE.bg : activeAccent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(linkLabel, linkX + linkW / 2, linkY + linkH / 2 + 0.5);

    // Factor Title & Rule Summary on left of card
    const textMaxW = Math.max(120, linkX - padX - 24);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `700 ${compact ? 11 : 12}px ${PALETTE.fontMono}`;
    ctx.fillStyle = activeAccent;
    const relatedCodes = activeFactor.chapters.map((c) => c.code).join(', ');
    ctx.fillText(
      `${activeFactor.name} · Links to ${relatedCodes}`,
      padX + 12,
      footerY + 10,
      textMaxW
    );

    ctx.font = `500 ${compact ? 10 : 11}px ${PALETTE.fontSans}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText(activeFactor.rule, padX + 12, footerY + 32, textMaxW);
    ctx.restore();
  });

  function destroy() {
    stopAnimation();
    viewport.destroy();
    canvas.removeEventListener('pointermove', handlePointerMove);
    canvas.removeEventListener('pointerleave', handlePointerLeave);
    canvas.removeEventListener('click', handleClick);
    canvas.style.cursor = 'default';
    clearEl(controlsEl);
    instances.delete(canvas);
  }

  const handle = { destroy };
  instances.set(canvas, handle);
  return handle;
}

function autoInit() {
  if (typeof document === 'undefined') {
    return;
  }
  const canvas = document.querySelector('#diagram-canvas');
  const controls = document.querySelector('#diagram-controls');
  if (canvas && !instances.has(canvas)) {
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
