/**
 * Chapter 05 — Stateless Servers & Round-Robin Load Balancing (ch05-load-balancer.js)
 * Simulates 3,000 req/s distributed round-robin across 10 stateless servers (300/s each),
 * with health-check failure detection (GET /health probes) and automatic redistribution
 * (~333 req/s across 9 survivors when 1 server fails).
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

const TOTAL_RPS = 3000;
const SERVER_COUNT = 10;
const PROBE_DURATION = 1.05; // seconds to detect missed /health probes and quarantine

/**
 * Resolve a DOM element from an element reference or selector string.
 * @param {Element|string|null|undefined} target
 * @returns {Element|null}
 */
function resolveElement(target) {
  if (!target) return null;
  if (typeof target === 'string') {
    return typeof document !== 'undefined' ? document.querySelector(target) : null;
  }
  return target;
}

/**
 * Initialize the Chapter 05 Load Balancer diagram.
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

  // 10 stateless server records
  const servers = Array.from({ length: SERVER_COUNT }, (_, idx) => {
    const num = idx + 1;
    return {
      index: idx,
      code: `S${String(num).padStart(2, '0')}`,
      status: 'healthy', // 'healthy' | 'probing' | 'down'
      probeTimer: 0,
      hitFlash: 0,
      healthFlash: 0,
      displayRps: TOTAL_RPS / SERVER_COUNT,
      rect: { x: 0, y: 0, w: 0, h: 0 }
    };
  });

  // Active packets: ingress -> LB, LB -> server, and health-check probes
  const ingressPackets = [];
  const dispatchPackets = [];
  const probePulses = [];

  let rrCursor = 0;
  let dispatchAcc = 0;
  let ingressAcc = 0;
  let sweepAcc = 0;
  let hoveredServer = -1;

  // Control references
  let killBtn = null;
  let restoreBtn = null;
  let statusOutput = null;

  function getHealthyCount() {
    let count = 0;
    for (let i = 0; i < servers.length; i += 1) {
      if (servers[i].status === 'healthy') count += 1;
    }
    return count;
  }

  function getProbingServers() {
    return servers.filter((s) => s.status === 'probing');
  }

  function getRoutableServers() {
    // Before health-check completes quarantine, LB may still attempt probing node,
    // once quarantined ('down') LB skips it cleanly.
    return servers.filter((s) => s.status !== 'down');
  }

  function syncControlsState() {
    const healthyCount = getHealthyCount();
    const probing = getProbingServers();
    const allHealthy = healthyCount === SERVER_COUNT;

    if (killBtn) {
      killBtn.disabled = healthyCount === 0;
    }
    if (restoreBtn) {
      restoreBtn.disabled = allHealthy && probing.length === 0;
    }
    if (statusOutput) {
      if (probing.length > 0) {
        const codes = probing.map((s) => s.code).join(', ');
        statusOutput.textContent = `Probing ${codes} (GET /health timeout)…`;
        statusOutput.style.color = PALETTE.amber;
      } else if (healthyCount === SERVER_COUNT) {
        statusOutput.textContent = '10/10 healthy · 300 req/s each';
        statusOutput.style.color = PALETTE.teal;
      } else if (healthyCount > 0) {
        const perNode = Math.round(TOTAL_RPS / healthyCount);
        const deltaPct = Math.round(((perNode - 300) / 300) * 100);
        statusOutput.textContent = `${healthyCount}/10 healthy · ~${perNode.toLocaleString()} req/s (+${deltaPct}%)`;
        statusOutput.style.color = healthyCount >= 7 ? PALETTE.amber : PALETTE.coral;
      } else {
        statusOutput.textContent = '0/10 healthy · 503 Service Unavailable';
        statusOutput.style.color = PALETTE.coral;
      }
    }
  }

  function triggerKillServer(targetServer) {
    if (!targetServer || targetServer.status !== 'healthy') return;
    targetServer.status = 'probing';
    targetServer.probeTimer = 0;
    probePulses.push({
      targetIndex: targetServer.index,
      t: 0,
      speed: 2.3,
      failed: true
    });
    syncControlsState();
  }

  function killRandomServer() {
    const healthy = servers.filter((s) => s.status === 'healthy');
    if (healthy.length === 0) return;
    const pick = healthy[Math.floor(Math.random() * healthy.length)];
    triggerKillServer(pick);
  }

  function restoreAllServers() {
    for (let i = 0; i < servers.length; i += 1) {
      servers[i].status = 'healthy';
      servers[i].probeTimer = 0;
      servers[i].healthFlash = 1;
    }
    probePulses.length = 0;
    syncControlsState();
  }

  // Build accessible XHTML-safe controls via createElement
  if (controlsRoot) {
    while (controlsRoot.firstChild) {
      controlsRoot.removeChild(controlsRoot.firstChild);
    }

    const btnGroup = document.createElement('div');
    btnGroup.className = 'control-group';

    killBtn = document.createElement('button');
    killBtn.type = 'button';
    killBtn.className = 'btn btn--danger';
    killBtn.textContent = 'Kill Random Server';
    killBtn.addEventListener('click', killRandomServer);

    restoreBtn = document.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'btn btn--teal';
    restoreBtn.textContent = 'Restore All';
    restoreBtn.addEventListener('click', restoreAllServers);

    btnGroup.appendChild(killBtn);
    btnGroup.appendChild(restoreBtn);

    statusOutput = document.createElement('output');
    statusOutput.className = 'control-value';
    statusOutput.setAttribute('aria-live', 'polite');

    controlsRoot.appendChild(btnGroup);
    controlsRoot.appendChild(statusOutput);
  }

  syncControlsState();

  // Direct canvas click/hover on server boxes for tactile exploration
  function getPointerPos(evt) {
    const rect = canvasEl.getBoundingClientRect();
    return {
      x: evt.clientX - rect.left,
      y: evt.clientY - rect.top
    };
  }

  function findServerAt(x, y) {
    for (let i = 0; i < servers.length; i += 1) {
      const r = servers[i].rect;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        return servers[i];
      }
    }
    return null;
  }

  function onPointerMove(evt) {
    const pos = getPointerPos(evt);
    const hit = findServerAt(pos.x, pos.y);
    hoveredServer = hit ? hit.index : -1;
    canvasEl.style.cursor = hit ? 'pointer' : 'default';
  }

  function onPointerLeave() {
    hoveredServer = -1;
    canvasEl.style.cursor = 'default';
  }

  function onCanvasClick(evt) {
    const pos = getPointerPos(evt);
    const hit = findServerAt(pos.x, pos.y);
    if (!hit) return;
    if (hit.status === 'healthy') {
      triggerKillServer(hit);
    } else {
      hit.status = 'healthy';
      hit.probeTimer = 0;
      hit.healthFlash = 1;
      syncControlsState();
    }
  }

  canvasEl.addEventListener('pointermove', onPointerMove);
  canvasEl.addEventListener('pointerleave', onPointerLeave);
  canvasEl.addEventListener('click', onCanvasClick);

  function computeLayout(w, h) {
    const compact = w < 480;
    const padX = compact ? 10 : 16;
    const topBarH = 34;
    const stageTop = topBarH + 14;
    const stageBottom = h - 22;
    const stageH = Math.max(220, stageBottom - stageTop);

    const lbW = compact ? 86 : 112;
    const lbH = 88;
    const ingressX = padX + 4;
    const lbX = padX + (compact ? 30 : 48);
    const lbY = stageTop + stageH / 2 - lbH / 2;

    const gridLeft = lbX + lbW + (compact ? 26 : 48);
    const colGap = compact ? 8 : 14;
    const availGridW = Math.max(150, w - gridLeft - padX);
    const cardW = Math.floor((availGridW - colGap) / 2);

    const rows = 5;
    const rowGap = 10;
    const cardH = clamp(Math.floor((stageH - rowGap * (rows - 1)) / rows), 40, 52);
    const totalRowsH = cardH * rows + rowGap * (rows - 1);
    const gridStartY = stageTop + (stageH - totalRowsH) / 2;

    for (let i = 0; i < SERVER_COUNT; i += 1) {
      const col = i < 5 ? 0 : 1;
      const row = i % 5;
      servers[i].rect = {
        x: gridLeft + col * (cardW + colGap),
        y: gridStartY + row * (cardH + rowGap),
        w: cardW,
        h: cardH
      };
    }

    return {
      compact,
      padX,
      ingressX,
      lb: { x: lbX, y: lbY, w: lbW, h: lbH },
      gridLeft,
      colGap
    };
  }

  function advanceNextRoutableServer() {
    for (let step = 0; step < SERVER_COUNT; step += 1) {
      const idx = (rrCursor + step) % SERVER_COUNT;
      if (servers[idx].status !== 'down') {
        rrCursor = (idx + 1) % SERVER_COUNT;
        return servers[idx];
      }
    }
    return null;
  }

  function stepSimulation(dt) {
    let stateChanged = false;

    // Update health-check failure timers and smooth RPS counters
    const healthyCount = getHealthyCount();
    const targetPerHealthy = healthyCount > 0 ? TOTAL_RPS / healthyCount : 0;

    for (let i = 0; i < servers.length; i += 1) {
      const srv = servers[i];
      srv.hitFlash = Math.max(0, srv.hitFlash - dt * 3.4);
      srv.healthFlash = Math.max(0, srv.healthFlash - dt * 2.2);

      if (srv.status === 'probing') {
        const prevTimer = srv.probeTimer;
        srv.probeTimer += dt;
        // Fire second probe halfway through failure detection window
        if (prevTimer < PROBE_DURATION * 0.48 && srv.probeTimer >= PROBE_DURATION * 0.48) {
          probePulses.push({
            targetIndex: srv.index,
            t: 0,
            speed: 2.5,
            failed: true
          });
        }
        if (srv.probeTimer >= PROBE_DURATION) {
          srv.status = 'down';
          srv.probeTimer = PROBE_DURATION;
          stateChanged = true;
        }
      }

      const desiredRps = srv.status === 'healthy' ? targetPerHealthy : 0;
      srv.displayRps = lerp(srv.displayRps, desiredRps, clamp(dt * 8, 0, 1));
    }

    if (stateChanged) {
      syncControlsState();
    }

    // Spawn steady ingress stream representing 3,000 req/s
    ingressAcc += dt * 7.5;
    while (ingressAcc >= 1) {
      ingressAcc -= 1;
      ingressPackets.push({ t: 0, speed: 2.8 });
    }

    for (let i = ingressPackets.length - 1; i >= 0; i -= 1) {
      ingressPackets[i].t += dt * ingressPackets[i].speed;
      if (ingressPackets[i].t >= 1) {
        ingressPackets.splice(i, 1);
      }
    }

    // Round-robin dispatch stream across active nodes
    dispatchAcc += dt * 11;
    while (dispatchAcc >= 1) {
      dispatchAcc -= 1;
      const target = advanceNextRoutableServer();
      if (target) {
        dispatchPackets.push({
          targetIndex: target.index,
          t: 0,
          speed: 2.15,
          willFail: target.status !== 'healthy'
        });
      }
    }

    for (let i = dispatchPackets.length - 1; i >= 0; i -= 1) {
      const pkt = dispatchPackets[i];
      pkt.t += dt * pkt.speed;
      if (pkt.t >= 1) {
        const srv = servers[pkt.targetIndex];
        if (srv && srv.status === 'healthy') {
          srv.hitFlash = 1;
        }
        dispatchPackets.splice(i, 1);
      }
    }

    // Periodic background GET /health sweep across healthy servers
    sweepAcc += dt;
    if (sweepAcc >= 2.2) {
      sweepAcc = 0;
      for (let i = 0; i < servers.length; i += 1) {
        if (servers[i].status === 'healthy') {
          probePulses.push({
            targetIndex: i,
            t: -i * 0.04,
            speed: 2.1,
            failed: false
          });
        }
      }
    }

    for (let i = probePulses.length - 1; i >= 0; i -= 1) {
      const p = probePulses[i];
      p.t += dt * p.speed;
      if (p.t >= 1) {
        const srv = servers[p.targetIndex];
        if (srv && !p.failed && srv.status === 'healthy') {
          srv.healthFlash = 0.85;
        }
        probePulses.splice(i, 1);
      }
    }
  }

  function drawTopHud(w, healthyCount) {
    const probing = getProbingServers();
    ctx.save();

    // Subtle top telemetry bar
    traceRoundedRect(ctx, 10, 8, w - 20, 28, 6);
    ctx.fillStyle = 'rgba(22, 29, 38, 0.88)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.2)';
    ctx.stroke();

    ctx.font = `600 11px ${PALETTE.fontMono}`;
    ctx.textBaseline = 'middle';

    // Left: Total ingress
    ctx.textAlign = 'left';
    ctx.fillStyle = PALETTE.amber;
    ctx.fillText('INGRESS: 3,000 req/s', 20, 22.5);

    // Right: Pool health & per-node share
    ctx.textAlign = 'right';
    if (probing.length > 0) {
      ctx.fillStyle = PALETTE.amber;
      ctx.fillText(
        `HEALTH CHECK: ${probing[0].code} TIMEOUT`,
        w - 20,
        22.5
      );
    } else if (healthyCount > 0) {
      const perNode = Math.round(TOTAL_RPS / healthyCount);
      ctx.fillStyle = healthyCount === SERVER_COUNT ? PALETTE.teal : PALETTE.amber;
      ctx.fillText(
        `POOL: ${healthyCount}/10 · ~${perNode.toLocaleString()}/s each`,
        w - 20,
        22.5
      );
    } else {
      ctx.fillStyle = PALETTE.coral;
      ctx.fillText('POOL: 0/10 · 503 OUTAGE', w - 20, 22.5);
    }

    ctx.restore();
  }

  function drawServerCard(srv, isHovered, compact) {
    const { x, y, w, h } = srv.rect;
    const isHealthy = srv.status === 'healthy';
    const isProbing = srv.status === 'probing';

    let accent = PALETTE.teal;
    if (isProbing) {
      accent = PALETTE.amber;
    } else if (!isHealthy) {
      accent = PALETTE.coral;
    } else if (srv.displayRps > 450) {
      accent = PALETTE.coral;
    } else if (srv.displayRps > 340) {
      accent = PALETTE.amber;
    }

    ctx.save();

    // Card surface
    traceRoundedRect(ctx, x, y, w, h, 6);
    if (!isHealthy && !isProbing) {
      ctx.fillStyle = 'rgba(18, 22, 29, 0.72)';
    } else {
      ctx.fillStyle = isHovered ? PALETTE.elevated : PALETTE.surface;
    }
    ctx.fill();

    // Arrival flash highlight
    if (srv.hitFlash > 0.02 && isHealthy) {
      ctx.fillStyle = `rgba(245, 166, 35, ${(srv.hitFlash * 0.14).toFixed(3)})`;
      ctx.fill();
    }

    // Border
    ctx.lineWidth = isHovered ? 1.8 : 1.25;
    ctx.strokeStyle = accent;
    ctx.globalAlpha = !isHealthy && !isProbing ? 0.52 : 0.82;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Left vertical status stripe
    ctx.save();
    traceRoundedRect(ctx, x, y, w, h, 6);
    ctx.clip();
    ctx.fillStyle = accent;
    ctx.fillRect(x, y, 3.5, h);
    ctx.restore();

    // Server ID label
    ctx.font = `700 ${compact ? '11px' : '12px'} ${PALETTE.fontMono}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = !isHealthy && !isProbing ? PALETTE.muted : PALETTE.ink;
    ctx.fillText(srv.code, x + 10, y + h * 0.36);

    // Health indicator dot / cross on top-right
    const dotX = x + w - 12;
    const dotY = y + h * 0.36;
    if (isHealthy) {
      if (srv.healthFlash > 0.05) {
        ctx.beginPath();
        ctx.arc(dotX, dotY, 7, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(79, 209, 197, ${(srv.healthFlash * 0.35).toFixed(3)})`;
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(dotX, dotY, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.teal;
      ctx.fill();
    } else if (isProbing) {
      ctx.beginPath();
      ctx.arc(dotX, dotY, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.amber;
      ctx.fill();
    } else {
      ctx.strokeStyle = PALETTE.coral;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(dotX - 3.5, dotY - 3.5);
      ctx.lineTo(dotX + 3.5, dotY + 3.5);
      ctx.moveTo(dotX + 3.5, dotY - 3.5);
      ctx.lineTo(dotX - 3.5, dotY + 3.5);
      ctx.stroke();
    }

    // RPS or Health Status sublabel
    ctx.font = `600 ${compact ? '10px' : '10.5px'} ${PALETTE.fontMono}`;
    ctx.textAlign = 'right';
    if (isHealthy) {
      const rounded = Math.round(srv.displayRps);
      const prefix = Math.abs(srv.displayRps - Math.round(srv.displayRps)) > 0.15 ? '~' : '';
      ctx.fillStyle = accent;
      ctx.fillText(`${prefix}${rounded}/s`, dotX - 9, y + h * 0.36);
    } else if (isProbing) {
      ctx.fillStyle = PALETTE.amber;
      ctx.fillText(compact ? 'PROBE…' : '/health ✕', dotX - 9, y + h * 0.36);
    } else {
      ctx.fillStyle = PALETTE.coral;
      ctx.fillText(compact ? 'DOWN' : 'QUARANTINED', dotX - 9, y + h * 0.36);
    }

    // Mini capacity bar along bottom (normalized against 600 req/s max headroom)
    const barX = x + 10;
    const barY = y + h - 9;
    const barW = Math.max(20, w - 20);
    const barH = 4;

    traceRoundedRect(ctx, barX, barY, barW, barH, 2);
    ctx.fillStyle = 'rgba(11, 15, 21, 0.85)';
    ctx.fill();

    if (isHealthy && srv.displayRps > 1) {
      const fillRatio = clamp(srv.displayRps / 600, 0, 1);
      traceRoundedRect(ctx, barX, barY, Math.max(4, barW * fillRatio), barH, 2);
      ctx.fillStyle = accent;
      ctx.fill();
    } else if (isProbing) {
      const prog = clamp(1 - srv.probeTimer / PROBE_DURATION, 0, 1);
      traceRoundedRect(ctx, barX, barY, Math.max(2, barW * prog), barH, 2);
      ctx.fillStyle = PALETTE.amber;
      ctx.fill();
    }

    ctx.restore();
  }

  const stopAnimation = animate((dt) => {
    const w = view.width;
    const h = view.height;
    stepSimulation(dt);

    drawBlueprintGrid(ctx, w, h, 24);

    const healthyCount = getHealthyCount();
    const layout = computeLayout(w, h);
    const { lb, ingressX, compact } = layout;

    drawTopHud(w, healthyCount);

    const lbRightX = lb.x + lb.w;
    const lbCenterY = lb.y + lb.h / 2;

    // Ingress feeder arrow into Load Balancer
    drawArrow(ctx, ingressX, lbCenterY, lb.x - 3, lbCenterY, PALETTE.amber, false);
    for (let i = 0; i < ingressPackets.length; i += 1) {
      drawPacket(
        ctx,
        ingressX,
        lbCenterY,
        lb.x - 4,
        lbCenterY,
        ingressPackets[i].t,
        PALETTE.amber
      );
    }

    // Connector lines from Load Balancer to all 10 servers
    for (let i = 0; i < servers.length; i += 1) {
      const srv = servers[i];
      const targetX = srv.rect.x;
      const targetY = srv.rect.y + srv.rect.h / 2;
      const originY = lb.y + 16 + ((lb.h - 32) * (i % 5)) / 4;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(lbRightX, originY);
      const midX = lerp(lbRightX, targetX, i < 5 ? 0.5 : 0.35);
      ctx.bezierCurveTo(midX, originY, midX, targetY, targetX, targetY);

      if (srv.status === 'down') {
        ctx.setLineDash([4, 5]);
        ctx.strokeStyle = 'rgba(240, 100, 73, 0.22)';
        ctx.lineWidth = 1;
      } else if (srv.status === 'probing') {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(245, 166, 35, 0.65)';
        ctx.lineWidth = 1.4;
      } else {
        ctx.strokeStyle =
          i < 5 ? 'rgba(79, 209, 197, 0.26)' : 'rgba(79, 209, 197, 0.17)';
        ctx.lineWidth = 1.2;
      }
      ctx.stroke();
      ctx.restore();
    }

    // Animated health-check probe pulses
    for (let i = 0; i < probePulses.length; i += 1) {
      const p = probePulses[i];
      if (p.t < 0) continue;
      const srv = servers[p.targetIndex];
      const originY = lb.y + 16 + ((lb.h - 32) * (p.targetIndex % 5)) / 4;
      const targetX = srv.rect.x;
      const targetY = srv.rect.y + srv.rect.h / 2;
      drawPacket(
        ctx,
        lbRightX,
        originY,
        targetX,
        targetY,
        p.t,
        p.failed ? PALETTE.coral : PALETTE.teal,
        p.failed && !compact ? '/health ✕' : ''
      );
    }

    // Animated round-robin request packets
    for (let i = 0; i < dispatchPackets.length; i += 1) {
      const pkt = dispatchPackets[i];
      const srv = servers[pkt.targetIndex];
      const originY = lb.y + 16 + ((lb.h - 32) * (pkt.targetIndex % 5)) / 4;
      const targetX = srv.rect.x;
      const targetY = srv.rect.y + srv.rect.h / 2;
      drawPacket(
        ctx,
        lbRightX,
        originY,
        targetX,
        targetY,
        pkt.t,
        pkt.willFail ? PALETTE.coral : PALETTE.amber
      );
    }

    // Load Balancer node box
    const nextIdx = rrCursor % SERVER_COUNT;
    const lbAccent =
      healthyCount === 0
        ? PALETTE.coral
        : healthyCount < SERVER_COUNT
          ? PALETTE.amber
          : PALETTE.teal;
    drawNodeBox(
      ctx,
      lb.x,
      lb.y,
      lb.w,
      lb.h,
      compact ? 'LB · RR' : 'Load Balancer',
      healthyCount > 0 ? `Next → S${String(nextIdx + 1).padStart(2, '0')}` : 'No Healthy Nodes',
      lbAccent
    );

    // Draw all 10 server cards
    for (let i = 0; i < servers.length; i += 1) {
      drawServerCard(servers[i], hoveredServer === i, compact);
    }

    // Footer interaction hint
    ctx.save();
    ctx.font = `500 10px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(
      'Stateless pool · Click any server node or use controls to toggle health',
      w / 2,
      h - 5
    );
    ctx.restore();
  });

  function destroy() {
    stopAnimation();
    view.destroy();
    canvasEl.removeEventListener('pointermove', onPointerMove);
    canvasEl.removeEventListener('pointerleave', onPointerLeave);
    canvasEl.removeEventListener('click', onCanvasClick);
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
