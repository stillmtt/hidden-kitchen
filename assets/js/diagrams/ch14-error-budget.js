/**
 * Chapter 14 — Breaking Things on Purpose (ch14-error-budget.js)
 * Interactive SLO selector (99% = 7h12m, 99.9% = 43.2m, 99.99% = 4.3m, 99.999% = 26s)
 * with a monthly Error Budget burn-down bar and an "Unleash Chaos Monkey" fault injector
 * that randomly kills stateless cluster nodes while steady-state traffic stays up.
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

const SLO_TIERS = Object.freeze([
  { id: '99', pct: '99%', budgetText: '7h 12m', seconds: 25920 },
  { id: '99.9', pct: '99.9%', budgetText: '43.2m', seconds: 2592 },
  { id: '99.99', pct: '99.99%', budgetText: '4.3m', seconds: 259.2 },
  { id: '99.999', pct: '99.999%', budgetText: '26s', seconds: 26 }
]);

const NODE_RECOVERY_SEC = 4.2;
const MIN_QUORUM_NODES = 2;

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

function formatBudgetDuration(sec) {
  const s = Math.max(0, sec);
  if (s >= 3600) {
    const hrs = Math.floor(s / 3600);
    const mins = Math.round((s % 3600) / 60);
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  if (s >= 60) {
    const mins = s / 60;
    return mins >= 10 ? `${mins.toFixed(1)}m` : `${mins.toFixed(2)}m`;
  }
  return s >= 10 ? `${s.toFixed(1)}s` : `${s.toFixed(2)}s`;
}

/**
 * Initialize the Chapter 14 Error Budget & Chaos Monkey diagram.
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

  function createClusterNodes() {
    return Array.from({ length: 6 }, (_, i) => ({
      id: `node-0${i + 1}`,
      alive: true,
      respawnTimer: 0,
      flashTimer: 0,
      box: { x: 0, y: 0, w: 0, h: 0 }
    }));
  }

  const state = {
    sloIndex: 1, // Default: 99.9% = 43.2m
    burnedSeconds: 0,
    chaosKills: 0,
    autoChaos: false,
    autoChaosCooldown: 1.6,
    lastEvent: 'Steady state nominal · 6/6 stateless nodes serving traffic',
    nodes: createClusterNodes(),
    packets: [
      { phase: 0.08, nodeIdx: 0, leg: 0 },
      { phase: 0.42, nodeIdx: 2, leg: 0 },
      { phase: 0.76, nodeIdx: 4, leg: 1 },
      { phase: 0.24, nodeIdx: 5, leg: 1 }
    ]
  };

  const sloButtons = [];
  let autoChaosBtn = null;

  function pickHealthyNodeIndex(excludeIdx = -1) {
    const healthy = [];
    state.nodes.forEach((n, idx) => {
      if (n.alive && idx !== excludeIdx) {
        healthy.push(idx);
      }
    });
    if (healthy.length === 0) {
      return -1;
    }
    return healthy[Math.floor(Math.random() * healthy.length)];
  }

  function reroutePacketsFromDeadNode(killedIdx) {
    state.packets.forEach((pkt) => {
      if (pkt.nodeIdx === killedIdx) {
        const replacement = pickHealthyNodeIndex(killedIdx);
        if (replacement >= 0) {
          pkt.nodeIdx = replacement;
        }
      }
    });
  }

  function killNode(targetIdx) {
    const node = state.nodes[targetIdx];
    if (!node || !node.alive) {
      return;
    }

    node.alive = false;
    node.respawnTimer = NODE_RECOVERY_SEC;
    node.flashTimer = 0.9;
    state.chaosKills += 1;

    reroutePacketsFromDeadNode(targetIdx);

    const aliveCount = state.nodes.filter((n) => n.alive).length;
    const tier = SLO_TIERS[state.sloIndex];

    if (aliveCount >= MIN_QUORUM_NODES) {
      // Controlled failover: traffic stays 100% UP; small in-flight retry cost burns minor budget
      const retryBlipSec = Math.max(2.2, tier.seconds * 0.035);
      state.burnedSeconds = Math.min(tier.seconds, state.burnedSeconds + retryBlipSec);
      state.lastEvent = `Chaos Monkey killed ${node.id} → LB rerouted! Traffic UP (${aliveCount}/6 live)`;
    } else {
      // Blast radius exceeded: quorum lost, steeper immediate error burn
      const outageBlipSec = Math.max(8, tier.seconds * 0.18);
      state.burnedSeconds = Math.min(tier.seconds, state.burnedSeconds + outageBlipSec);
      state.lastEvent = `BLAST RADIUS EXCEEDED (${aliveCount}/6 live) → 503 drops burning budget!`;
    }
  }

  function unleashChaosMonkey() {
    const healthyIdx = pickHealthyNodeIndex();
    if (healthyIdx >= 0) {
      killNode(healthyIdx);
    } else {
      state.lastEvent = 'All 6 nodes already terminated — auto-scaler booting replacements!';
    }
  }

  function resetSimulation() {
    state.burnedSeconds = 0;
    state.chaosKills = 0;
    state.autoChaos = false;
    state.nodes = createClusterNodes();
    state.lastEvent = 'Error budget reset · 6/6 stateless nodes healthy';
    syncControlsUI();
  }

  function syncControlsUI() {
    sloButtons.forEach((btn, idx) => {
      const active = idx === state.sloIndex;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.setAttribute('class', active ? 'is-active' : '');
    });

    if (autoChaosBtn) {
      autoChaosBtn.setAttribute('aria-pressed', state.autoChaos ? 'true' : 'false');
      autoChaosBtn.setAttribute('class', state.autoChaos ? 'btn is-active' : 'btn');
      autoChaosBtn.textContent = state.autoChaos ? 'Auto Chaos: ON' : 'Auto Chaos: OFF';
    }
  }

  function buildControls() {
    if (!controlsEl) {
      return;
    }
    clearEl(controlsEl);
    sloButtons.length = 0;

    const sloGroup = createEl('div', {
      className: 'segmented-control',
      role: 'group',
      'aria-label': 'Monthly SLO target selector'
    });

    SLO_TIERS.forEach((tier, idx) => {
      const btn = createEl(
        'button',
        {
          type: 'button',
          'aria-pressed': idx === state.sloIndex ? 'true' : 'false',
          className: idx === state.sloIndex ? 'is-active' : ''
        },
        `${tier.pct} (${tier.budgetText})`
      );
      btn.addEventListener('click', () => {
        state.sloIndex = idx;
        state.burnedSeconds = clamp(state.burnedSeconds, 0, tier.seconds);
        syncControlsUI();
      });
      sloButtons.push(btn);
      sloGroup.appendChild(btn);
    });

    const actionsGroup = createEl('div', { className: 'control-group' });

    const chaosBtn = createEl(
      'button',
      { type: 'button', className: 'btn btn--danger' },
      'Unleash Chaos Monkey'
    );
    chaosBtn.addEventListener('click', unleashChaosMonkey);

    autoChaosBtn = createEl(
      'button',
      { type: 'button', className: 'btn', 'aria-pressed': 'false' },
      'Auto Chaos: OFF'
    );
    autoChaosBtn.addEventListener('click', () => {
      state.autoChaos = !state.autoChaos;
      state.autoChaosCooldown = 0.4;
      syncControlsUI();
    });

    const resetBtn = createEl('button', { type: 'button', className: 'btn' }, 'Reset');
    resetBtn.addEventListener('click', resetSimulation);

    actionsGroup.appendChild(chaosBtn);
    actionsGroup.appendChild(autoChaosBtn);
    actionsGroup.appendChild(resetBtn);

    controlsEl.appendChild(sloGroup);
    controlsEl.appendChild(actionsGroup);
    syncControlsUI();
  }

  function handleCanvasClick(evt) {
    const rect = canvas.getBoundingClientRect();
    const px = evt.clientX - rect.left;
    const py = evt.clientY - rect.top;
    for (let i = 0; i < state.nodes.length; i += 1) {
      const b = state.nodes[i].box;
      if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
        if (state.nodes[i].alive) {
          killNode(i);
        }
        break;
      }
    }
  }

  function handlePointerMove(evt) {
    const rect = canvas.getBoundingClientRect();
    const px = evt.clientX - rect.left;
    const py = evt.clientY - rect.top;
    let overAliveNode = false;
    for (let i = 0; i < state.nodes.length; i += 1) {
      const b = state.nodes[i].box;
      if (
        state.nodes[i].alive &&
        px >= b.x &&
        px <= b.x + b.w &&
        py >= b.y &&
        py <= b.y + b.h
      ) {
        overAliveNode = true;
        break;
      }
    }
    canvas.style.cursor = overAliveNode ? 'pointer' : 'default';
  }

  canvas.addEventListener('click', handleCanvasClick);
  canvas.addEventListener('pointermove', handlePointerMove);

  buildControls();

  const stopAnimation = animate((dt) => {
    const W = viewport.width;
    const H = viewport.height;
    const { ctx } = viewport;
    const compact = W < 470;
    const padX = clamp(Math.round(W * 0.03), 12, 20);

    const tier = SLO_TIERS[state.sloIndex];

    // Auto Chaos periodic fault injection (keeps quorum alive so traffic stays up!)
    if (state.autoChaos) {
      state.autoChaosCooldown -= dt;
      if (state.autoChaosCooldown <= 0) {
        const aliveCount = state.nodes.filter((n) => n.alive).length;
        if (aliveCount > MIN_QUORUM_NODES) {
          unleashChaosMonkey();
        }
        state.autoChaosCooldown = 1.7;
      }
    }

    // Update node respawn timers
    state.nodes.forEach((node) => {
      if (node.flashTimer > 0) {
        node.flashTimer = Math.max(0, node.flashTimer - dt);
      }
      if (!node.alive) {
        node.respawnTimer -= dt;
        if (node.respawnTimer <= 0) {
          node.alive = true;
          node.respawnTimer = 0;
          const aliveNow = state.nodes.filter((n) => n.alive).length;
          state.lastEvent = `Auto-scaler replaced ${node.id} · ${aliveNow}/6 nodes serving`;
        }
      }
    });

    const aliveCount = state.nodes.filter((n) => n.alive).length;
    const trafficUp = aliveCount >= MIN_QUORUM_NODES;

    // Continuous burn if blast radius breached (<2 nodes healthy)
    if (!trafficUp) {
      state.burnedSeconds = Math.min(tier.seconds, state.burnedSeconds + dt * 45);
    }

    // Advance animated traffic packets across live nodes
    if (!reducedMotion) {
      state.packets.forEach((pkt) => {
        if (!state.nodes[pkt.nodeIdx].alive) {
          const fallback = pickHealthyNodeIndex();
          if (fallback >= 0) {
            pkt.nodeIdx = fallback;
          }
        }
        pkt.phase += dt * 0.95;
        if (pkt.phase >= 1) {
          pkt.phase = 0;
          pkt.leg = pkt.leg === 0 ? 1 : 0;
          if (pkt.leg === 0) {
            const nextIdx = pickHealthyNodeIndex();
            if (nextIdx >= 0) {
              pkt.nodeIdx = nextIdx;
            }
          }
        }
      });
    }

    drawBlueprintGrid(ctx, W, H, 24);

    // -----------------------------------------------------------------------
    // 1. Top Error Budget Burn-Down Panel
    // -----------------------------------------------------------------------
    const topPanelY = 12;
    const topPanelH = 112;
    const remainingSec = Math.max(0, tier.seconds - state.burnedSeconds);
    const remainRatio = clamp(remainingSec / tier.seconds, 0, 1);
    const burnedPct = ((1 - remainRatio) * 100).toFixed(1);

    let budgetAccent = PALETTE.teal;
    let policyLabel = 'SHIP FEATURES';
    if (remainRatio <= 0.001) {
      budgetAccent = PALETTE.coral;
      policyLabel = 'FREEZE DEPLOYS';
    } else if (remainRatio < 0.35) {
      budgetAccent = PALETTE.coral;
      policyLabel = 'CRITICAL BUDGET';
    } else if (remainRatio < 0.7) {
      budgetAccent = PALETTE.amber;
      policyLabel = 'CAUTION · BURNING';
    }

    traceRoundedRect(ctx, padX, topPanelY, W - padX * 2, topPanelH, 8);
    ctx.fillStyle = PALETTE.surface;
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = budgetAccent;
    ctx.stroke();

    ctx.save();
    ctx.font = `700 ${compact ? 10.5 : 12}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `SLO ${tier.pct} · 30-DAY BUDGET: ${tier.budgetText}`,
      padX + 12,
      topPanelY + 20
    );

    // Policy Status Pill
    ctx.font = `700 10px ${PALETTE.fontMono}`;
    const pillW = Math.ceil(ctx.measureText(policyLabel).width) + 16;
    const pillX = W - padX - 12 - pillW;
    traceRoundedRect(ctx, pillX, topPanelY + 10, pillW, 20, 10);
    ctx.fillStyle =
      budgetAccent === PALETTE.coral
        ? 'rgba(240, 100, 73, 0.18)'
        : budgetAccent === PALETTE.amber
          ? 'rgba(245, 166, 35, 0.18)'
          : 'rgba(79, 209, 197, 0.16)';
    ctx.fill();
    ctx.strokeStyle = budgetAccent;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = budgetAccent;
    ctx.textAlign = 'center';
    ctx.fillText(policyLabel, pillX + pillW / 2, topPanelY + 20.5);

    // Burn-Down Progress Track
    const barX = padX + 12;
    const barY = topPanelY + 38;
    const barW = W - padX * 2 - 24;
    const barH = 22;

    traceRoundedRect(ctx, barX, barY, barW, barH, 5);
    ctx.fillStyle = '#0b0f15';
    ctx.fill();
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Remaining Fill
    const fillW = Math.max(0, barW * remainRatio);
    if (fillW > 1) {
      ctx.save();
      traceRoundedRect(ctx, barX, barY, barW, barH, 5);
      ctx.clip();
      ctx.fillStyle = budgetAccent;
      ctx.globalAlpha = 0.82;
      ctx.fillRect(barX, barY, fillW, barH);
      ctx.restore();
    }

    // Burned Coral Hatch on right side
    const burnedW = barW - fillW;
    if (burnedW > 2) {
      ctx.save();
      traceRoundedRect(ctx, barX, barY, barW, barH, 5);
      ctx.clip();
      ctx.fillStyle = 'rgba(240, 100, 73, 0.22)';
      ctx.fillRect(barX + fillW, barY, burnedW, barH);
      ctx.restore();
    }

    // Quarter tick markers
    [0.25, 0.5, 0.75].forEach((q) => {
      const qx = Math.round(barX + barW * q) + 0.5;
      ctx.beginPath();
      ctx.moveTo(qx, barY);
      ctx.lineTo(qx, barY + barH);
      ctx.strokeStyle = 'rgba(15, 20, 27, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
    });

    ctx.font = `700 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'center';
    ctx.fillText(
      `${(remainRatio * 100).toFixed(1)}% Budget Remaining (${formatBudgetDuration(remainingSec)})`,
      barX + barW / 2,
      barY + barH / 2 + 0.5
    );

    // Sub-stats under burn bar
    ctx.font = `500 ${compact ? 9.5 : 10.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'left';
    ctx.fillText(
      `Burned: ${formatBudgetDuration(state.burnedSeconds)} (${burnedPct}%)`,
      barX,
      topPanelY + 78
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = trafficUp ? PALETTE.teal : PALETTE.coral;
    ctx.fillText(
      trafficUp
        ? `Steady-State Traffic: 100% UP (${aliveCount}/6 Nodes)`
        : `OUTAGE: QUORUM LOST (${aliveCount}/6 Nodes)`,
      barX + barW,
      topPanelY + 78
    );

    ctx.textAlign = 'left';
    ctx.font = `500 ${compact ? 9.5 : 10}px ${PALETTE.fontSans}`;
    ctx.fillStyle = PALETTE.amber;
    ctx.fillText(state.lastEvent, barX, topPanelY + 97, barW);
    ctx.restore();

    // -----------------------------------------------------------------------
    // 2. Bottom Resilient Cluster Blueprint (LB -> 6 Stateless Nodes -> Traffic)
    // -----------------------------------------------------------------------
    const stageTop = 136;
    const stageBottom = H - 12;
    const stageH = stageBottom - stageTop;
    const stageMidY = stageTop + stageH / 2;

    const endpointW = compact ? 74 : clamp(Math.round(W * 0.16), 88, 110);
    const endpointH = 62;
    const lbX = padX;
    const lbY = stageMidY - endpointH / 2;
    const outX = W - padX - endpointW;
    const outY = stageMidY - endpointH / 2;

    // 2x3 Cluster Grid in Center
    const clusterLeft = lbX + endpointW + (compact ? 18 : 28);
    const clusterRight = outX - (compact ? 18 : 28);
    const clusterW = Math.max(120, clusterRight - clusterLeft);
    const cols = 2;
    const rows = 3;
    const gapX = compact ? 10 : 16;
    const gapY = 12;
    const nodeW = (clusterW - gapX) / cols;
    const nodeH = clamp(Math.floor((stageH - gapY * 2 - 12) / rows), 46, 62);
    const gridTotalH = nodeH * rows + gapY * (rows - 1);
    const gridStartY = stageMidY - gridTotalH / 2;

    state.nodes.forEach((node, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      node.box = {
        x: clusterLeft + col * (nodeW + gapX),
        y: gridStartY + row * (nodeH + gapY),
        w: nodeW,
        h: nodeH
      };
    });

    // Connector arrows from LB -> Nodes -> Steady-State Output
    const lbOutX = lbX + endpointW;
    const lbOutY = stageMidY;

    state.nodes.forEach((node) => {
      const { x, y, w, h } = node.box;
      const cy = y + h / 2;
      if (node.alive) {
        drawArrow(ctx, lbOutX + 2, lbOutY, x - 3, cy, 'rgba(79, 209, 197, 0.36)', false);
        drawArrow(ctx, x + w + 2, cy, outX - 3, stageMidY, 'rgba(79, 209, 197, 0.36)', false);
      } else {
        drawArrow(ctx, lbOutX + 2, lbOutY, x - 3, cy, 'rgba(240, 100, 73, 0.25)', true);
      }
    });

    // Ingress Load Balancer Box
    drawNodeBox(
      ctx,
      lbX,
      lbY,
      endpointW,
      endpointH,
      compact ? 'LB' : 'Load Balancer',
      'Health Checks',
      PALETTE.amber
    );

    // 6 Stateless Cluster Nodes
    state.nodes.forEach((node) => {
      const { x, y, w, h } = node.box;
      if (node.alive) {
        drawNodeBox(
          ctx,
          x,
          y,
          w,
          h,
          node.id,
          compact ? '200 OK' : 'Stateless · OK',
          PALETTE.teal
        );
      } else {
        drawNodeBox(
          ctx,
          x,
          y,
          w,
          h,
          `⚡ ${node.id}`,
          `Respawn ${node.respawnTimer.toFixed(1)}s`,
          PALETTE.coral
        );

        // Respawn progress bar at bottom of killed node
        const progress = clamp(1 - node.respawnTimer / NODE_RECOVERY_SEC, 0, 1);
        ctx.save();
        ctx.fillStyle = PALETTE.amber;
        ctx.fillRect(x + 6, y + h - 5, Math.max(2, (w - 12) * progress), 2.5);

        if (node.flashTimer > 0) {
          traceRoundedRect(ctx, x - 2, y - 2, w + 4, h + 4, 9);
          ctx.strokeStyle = PALETTE.coral;
          ctx.globalAlpha = node.flashTimer;
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }
        ctx.restore();
      }
    });

    // Right Output Box (Steady-State User Traffic)
    drawNodeBox(
      ctx,
      outX,
      outY,
      endpointW,
      endpointH,
      trafficUp ? (compact ? 'Traffic UP' : 'Traffic: UP') : '503 Outage',
      trafficUp ? '200 OK Stream' : 'Budget Burn!',
      trafficUp ? PALETTE.teal : PALETTE.coral
    );

    // Live Animated Traffic Packets rerouting exclusively through healthy nodes
    if (aliveCount > 0) {
      state.packets.forEach((pkt) => {
        const targetNode = state.nodes[pkt.nodeIdx];
        if (!targetNode || !targetNode.alive) {
          return;
        }
        const { x, y, w, h } = targetNode.box;
        const cy = y + h / 2;

        if (pkt.leg === 0) {
          drawPacket(
            ctx,
            lbOutX + 2,
            lbOutY,
            x - 3,
            cy,
            pkt.phase,
            PALETTE.amber,
            ''
          );
        } else {
          drawPacket(
            ctx,
            x + w + 2,
            cy,
            outX - 3,
            stageMidY,
            pkt.phase,
            trafficUp ? PALETTE.teal : PALETTE.coral,
            ''
          );
        }
      });
    }
  });

  function destroy() {
    stopAnimation();
    viewport.destroy();
    canvas.removeEventListener('click', handleCanvasClick);
    canvas.removeEventListener('pointermove', handlePointerMove);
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
