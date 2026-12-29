/**
 * Chapter 08 — The Log That Remembers Everything: Apache Kafka Spine (ch08-kafka-spine.js)
 * Toggles smoothly between "Spaghetti (10×9 = 90 pipes)" and "Kafka Spine (20 links)",
 * paired with an interactive append-only topic lane and 3 independently draggable/adjustable
 * consumer offset bookmarks (Notifications, Warehouse, Fraud Model).
 */

import {
  PALETTE,
  clamp,
  lerp,
  traceRoundedRect,
  setupCanvas,
  drawBlueprintGrid,
  drawArrow,
  drawPacket,
  animate
} from '../canvas-engine.js';

const SERVICES = [
  'Orders',
  'Pay',
  'Auth',
  'Cart',
  'Stock',
  'Search',
  'Notify',
  'DW',
  'Fraud',
  'Audit'
];

const LOG_EVENTS = [
  'ORD',
  'PAY',
  'USR',
  'CRT',
  'ORD',
  'PAY',
  'SHP',
  'ORD',
  'PAY',
  'INV',
  'ORD',
  'PAY',
  'SHP',
  'USR',
  'ORD',
  'PAY'
];

const MAX_OFFSET = LOG_EVENTS.length - 1; // Offsets 0 .. 15

function resolveElement(target) {
  if (!target) return null;
  if (typeof target === 'string') {
    return typeof document !== 'undefined' ? document.querySelector(target) : null;
  }
  return target;
}

/**
 * Initialize the Chapter 08 Kafka Spine & Consumer Offsets diagram.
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

  // Topology mode: 'spaghetti' (90 pipes) | 'kafka' (20 links)
  let mode = 'kafka';
  let morph = 1; // 0 = spaghetti, 1 = kafka spine

  // 3 independent consumer offset bookmarks
  const consumers = [
    {
      id: 'notifications',
      name: 'Notifications',
      color: PALETTE.teal,
      offset: 14,
      displayOffset: 14,
      tier: 0, // Above topic cells
      hitBox: { x: 0, y: 0, w: 0, h: 0 },
      slider: null,
      output: null
    },
    {
      id: 'warehouse',
      name: 'Warehouse',
      color: PALETTE.amber,
      offset: 9,
      displayOffset: 9,
      tier: 1, // First row below topic cells
      hitBox: { x: 0, y: 0, w: 0, h: 0 },
      slider: null,
      output: null
    },
    {
      id: 'fraud',
      name: 'Fraud Model',
      color: PALETTE.coral,
      offset: 3,
      displayOffset: 3,
      tier: 2, // Second row below topic cells
      hitBox: { x: 0, y: 0, w: 0, h: 0 },
      slider: null,
      output: null
    }
  ];

  // Animated packets in the upper topology stage
  const meshPackets = [];
  const spinePackets = [];
  let pktAcc = 0;

  // Dragging & hover state for canvas bookmarks
  let activeDragConsumer = null;
  let hoveredConsumer = null;
  let laneBounds = { left: 20, right: 600, cellW: 32, top: 264, h: 30 };

  // Topology toggle buttons
  let spaghettiBtn = null;
  let kafkaBtn = null;

  function setTopologyMode(nextMode) {
    mode = nextMode === 'spaghetti' ? 'spaghetti' : 'kafka';
    if (spaghettiBtn) {
      const isSpag = mode === 'spaghetti';
      spaghettiBtn.classList.toggle('is-active', isSpag);
      spaghettiBtn.setAttribute('aria-pressed', isSpag ? 'true' : 'false');
    }
    if (kafkaBtn) {
      const isKafka = mode === 'kafka';
      kafkaBtn.classList.toggle('is-active', isKafka);
      kafkaBtn.setAttribute('aria-pressed', isKafka ? 'true' : 'false');
    }
  }

  function setConsumerOffset(consumer, nextOffset) {
    const clamped = clamp(Math.round(Number(nextOffset) || 0), 0, MAX_OFFSET);
    consumer.offset = clamped;
    if (consumer.slider && Number(consumer.slider.value) !== clamped) {
      consumer.slider.value = String(clamped);
    }
    if (consumer.output) {
      const lag = MAX_OFFSET - clamped;
      consumer.output.textContent = `#${clamped} (lag ${lag})`;
      consumer.output.style.color = consumer.color;
    }
  }

  // Build accessible XHTML-safe controls
  if (controlsRoot) {
    while (controlsRoot.firstChild) {
      controlsRoot.removeChild(controlsRoot.firstChild);
    }

    const segGroup = document.createElement('div');
    segGroup.className = 'segmented-control';
    segGroup.setAttribute('role', 'group');
    segGroup.setAttribute('aria-label', 'Integration topology');

    spaghettiBtn = document.createElement('button');
    spaghettiBtn.type = 'button';
    spaghettiBtn.textContent = 'Spaghetti (10×9 = 90 pipes)';
    spaghettiBtn.addEventListener('click', () => setTopologyMode('spaghetti'));

    kafkaBtn = document.createElement('button');
    kafkaBtn.type = 'button';
    kafkaBtn.textContent = 'Kafka Spine (20 links)';
    kafkaBtn.addEventListener('click', () => setTopologyMode('kafka'));

    segGroup.appendChild(spaghettiBtn);
    segGroup.appendChild(kafkaBtn);
    controlsRoot.appendChild(segGroup);

    // 3 synchronized consumer offset sliders
    for (let i = 0; i < consumers.length; i += 1) {
      const c = consumers[i];
      const field = document.createElement('div');
      field.className = 'control-field control-field--slider';

      const row = document.createElement('div');
      row.className = 'control-label-row';

      const lbl = document.createElement('label');
      const inputId = `ch08-offset-${c.id}`;
      lbl.setAttribute('for', inputId);
      lbl.textContent = c.name;
      lbl.style.color = c.color;

      const out = document.createElement('output');
      out.className = 'control-value';
      out.setAttribute('for', inputId);

      row.appendChild(lbl);
      row.appendChild(out);

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.id = inputId;
      slider.className = 'control-slider';
      slider.min = '0';
      slider.max = String(MAX_OFFSET);
      slider.step = '1';
      slider.value = String(c.offset);
      slider.addEventListener('input', (evt) => {
        setConsumerOffset(c, evt.target.value);
      });

      c.slider = slider;
      c.output = out;

      field.appendChild(row);
      field.appendChild(slider);
      controlsRoot.appendChild(field);
    }
  }

  setTopologyMode('kafka');
  for (let i = 0; i < consumers.length; i += 1) {
    setConsumerOffset(consumers[i], consumers[i].offset);
  }

  // Pointer dragging for consumer offset bookmarks directly on canvas
  function getPointerPos(evt) {
    const rect = canvasEl.getBoundingClientRect();
    return {
      x: evt.clientX - rect.left,
      y: evt.clientY - rect.top
    };
  }

  function findBookmarkAt(px, py) {
    for (let i = 0; i < consumers.length; i += 1) {
      const b = consumers[i].hitBox;
      if (px >= b.x - 4 && px <= b.x + b.w + 4 && py >= b.y - 4 && py <= b.y + b.h + 4) {
        return consumers[i];
      }
    }
    return null;
  }

  function offsetFromCanvasX(px) {
    const span = Math.max(1, laneBounds.right - laneBounds.left);
    const ratio = clamp((px - laneBounds.left) / span, 0, 1);
    return clamp(Math.floor(ratio * LOG_EVENTS.length), 0, MAX_OFFSET);
  }

  function onPointerDown(evt) {
    const pos = getPointerPos(evt);
    const hit = findBookmarkAt(pos.x, pos.y);
    if (hit) {
      activeDragConsumer = hit;
      canvasEl.style.cursor = 'grabbing';
      if (typeof canvasEl.setPointerCapture === 'function') {
        try {
          canvasEl.setPointerCapture(evt.pointerId);
        } catch (_) {
          // Ignore synthetic pointer events without active pointerId
        }
      }
      evt.preventDefault();
      return;
    }

    // Clicking directly on an offset cell moves the nearest bookmark on that row or Fraud/active
    if (
      pos.x >= laneBounds.left &&
      pos.x <= laneBounds.right &&
      pos.y >= laneBounds.top &&
      pos.y <= laneBounds.top + laneBounds.h
    ) {
      const targetOffset = offsetFromCanvasX(pos.x);
      let closest = consumers[0];
      let bestDist = Math.abs(consumers[0].offset - targetOffset);
      for (let i = 1; i < consumers.length; i += 1) {
        const d = Math.abs(consumers[i].offset - targetOffset);
        if (d < bestDist) {
          bestDist = d;
          closest = consumers[i];
        }
      }
      setConsumerOffset(closest, targetOffset);
    }
  }

  function onPointerMove(evt) {
    const pos = getPointerPos(evt);
    if (activeDragConsumer) {
      const nextOffset = offsetFromCanvasX(pos.x);
      setConsumerOffset(activeDragConsumer, nextOffset);
      canvasEl.style.cursor = 'grabbing';
      return;
    }
    const hit = findBookmarkAt(pos.x, pos.y);
    hoveredConsumer = hit;
    canvasEl.style.cursor = hit ? 'grab' : 'default';
  }

  function onPointerUp(evt) {
    if (activeDragConsumer) {
      if (typeof canvasEl.releasePointerCapture === 'function') {
        try {
          canvasEl.releasePointerCapture(evt.pointerId);
        } catch (_) {
          // Ignore synthetic events
        }
      }
      activeDragConsumer = null;
      const pos = getPointerPos(evt);
      hoveredConsumer = findBookmarkAt(pos.x, pos.y);
      canvasEl.style.cursor = hoveredConsumer ? 'grab' : 'default';
    }
  }

  canvasEl.addEventListener('pointerdown', onPointerDown);
  canvasEl.addEventListener('pointermove', onPointerMove);
  canvasEl.addEventListener('pointerup', onPointerUp);
  canvasEl.addEventListener('pointercancel', onPointerUp);

  function computeServiceNodes(w, topAreaH, morphFactor, compact) {
    const cx = w / 2;
    const cy = topAreaH / 2 + 12;
    const rx = Math.max(115, w * 0.41);
    const ry = Math.max(58, topAreaH * 0.36);

    const padX = compact ? 14 : 26;
    const rowSpan = w - padX * 2;
    const nodes = [];

    for (let i = 0; i < SERVICES.length; i += 1) {
      // Spaghetti ring position
      const angle = -Math.PI / 2 + (i / SERVICES.length) * Math.PI * 2;
      const ringX = cx + Math.cos(angle) * rx;
      const ringY = cy + Math.sin(angle) * ry;

      // Kafka spine aligned position (5 top row, 5 bottom row)
      const col = i % 5;
      const isBottom = i >= 5;
      const gridX = padX + ((col + 0.5) / 5) * rowSpan;
      const gridY = isBottom ? topAreaH - 18 : 42;

      nodes.push({
        name: SERVICES[i],
        x: lerp(ringX, gridX, morphFactor),
        y: lerp(ringY, gridY, morphFactor),
        isBottom
      });
    }

    return nodes;
  }

  function stepSimulation(dt) {
    const targetMorph = mode === 'kafka' ? 1 : 0;
    morph = lerp(morph, targetMorph, clamp(dt * 8.5, 0, 1));

    for (let i = 0; i < consumers.length; i += 1) {
      consumers[i].displayOffset = lerp(
        consumers[i].displayOffset,
        consumers[i].offset,
        clamp(dt * 14, 0, 1)
      );
    }

    pktAcc += dt * 9.5;
    while (pktAcc >= 1) {
      pktAcc -= 1;
      if (mode === 'spaghetti') {
        const from = Math.floor(Math.random() * SERVICES.length);
        let to = Math.floor(Math.random() * (SERVICES.length - 1));
        if (to >= from) to += 1;
        if (meshPackets.length < 18) {
          meshPackets.push({ from, to, t: 0, speed: 1.4 + Math.random() * 0.9 });
        }
      } else {
        const svcIdx = Math.floor(Math.random() * SERVICES.length);
        const inbound = Math.random() < 0.5;
        if (spinePackets.length < 14) {
          spinePackets.push({ svcIdx, inbound, t: 0, speed: 2.1 });
        }
      }
    }

    for (let i = meshPackets.length - 1; i >= 0; i -= 1) {
      meshPackets[i].t += dt * meshPackets[i].speed;
      if (meshPackets[i].t >= 1) {
        meshPackets.splice(i, 1);
      }
    }

    for (let i = spinePackets.length - 1; i >= 0; i -= 1) {
      spinePackets[i].t += dt * spinePackets[i].speed;
      if (spinePackets[i].t >= 1) {
        spinePackets.splice(i, 1);
      }
    }
  }

  function drawTopologyArena(w, topAreaH, compact) {
    const nodes = computeServiceNodes(w, topAreaH, morph, compact);
    const spineX = compact ? 18 : 34;
    const spineW = w - spineX * 2;
    const spineH = 30;
    const spineY = topAreaH / 2 + 12 - spineH / 2;

    // Header badge showing link count math
    ctx.save();
    ctx.font = `700 10.5px ${PALETTE.fontMono}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    if (mode === 'spaghetti') {
      ctx.fillStyle = PALETTE.coral;
      ctx.fillText('POINT-TO-POINT MESH: 10 × 9 = 90 DIRECTED PIPES', 14, 8);
    } else {
      ctx.fillStyle = PALETTE.teal;
      ctx.fillText('CENTRAL EVENT SPINE: 10 IN + 10 OUT = 20 LINKS', 14, 8);
    }
    ctx.restore();

    // 1. Spaghetti 90 directed pipes (fades out as morph -> 1)
    if (morph < 0.98) {
      const meshAlpha = (1 - morph) * 0.24;
      ctx.save();
      ctx.lineWidth = 1;
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = 0; j < nodes.length; j += 1) {
          if (i === j) continue;
          const a = nodes[i];
          const b = nodes[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy) || 1;
          // Offset perpendicular slightly so i->j and j->i render as 90 distinct pipes
          const nx = (-dy / len) * 5;
          const ny = (dx / len) * 5;
          const mx = (a.x + b.x) / 2 + nx;
          const my = (a.y + b.y) / 2 + ny;

          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.quadraticCurveTo(mx, my, b.x, b.y);
          ctx.strokeStyle =
            (i + j) % 3 === 0
              ? `rgba(240, 100, 73, ${(meshAlpha * 1.35).toFixed(3)})`
              : `rgba(245, 166, 35, ${meshAlpha.toFixed(3)})`;
          ctx.stroke();
        }
      }
      ctx.restore();

      for (let i = 0; i < meshPackets.length; i += 1) {
        const p = meshPackets[i];
        const a = nodes[p.from];
        const b = nodes[p.to];
        drawPacket(
          ctx,
          a.x,
          a.y,
          b.x,
          b.y,
          p.t,
          (p.from + p.to) % 2 === 0 ? PALETTE.coral : PALETTE.amber
        );
      }
    }

    // 2. Kafka Spine + 20 clean links (fades in as morph -> 1)
    if (morph > 0.02) {
      ctx.save();
      ctx.globalAlpha = morph;

      for (let i = 0; i < nodes.length; i += 1) {
        const n = nodes[i];
        const attachY = n.isBottom ? spineY + spineH : spineY;
        const nodeEdgeY = n.isBottom ? n.y - 12 : n.y + 12;

        // Write link (amber) + Read link (teal) = 2 links per service (20 total)
        drawArrow(ctx, n.x - 5, nodeEdgeY, n.x - 5, attachY, PALETTE.amber, false);
        drawArrow(ctx, n.x + 5, attachY, n.x + 5, nodeEdgeY, PALETTE.teal, false);
      }

      // Central Kafka Event Log Spine bar
      traceRoundedRect(ctx, spineX, spineY, spineW, spineH, 7);
      ctx.fillStyle = PALETTE.elevated;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = PALETTE.amber;
      ctx.stroke();

      // Segmented log ticks inside spine
      ctx.strokeStyle = 'rgba(245, 166, 35, 0.22)';
      ctx.lineWidth = 1;
      const segCount = 16;
      for (let s = 1; s < segCount; s += 1) {
        const sx = spineX + (spineW * s) / segCount;
        ctx.beginPath();
        ctx.moveTo(sx, spineY + 4);
        ctx.lineTo(sx, spineY + spineH - 4);
        ctx.stroke();
      }

      ctx.font = `700 ${compact ? '10.5px' : '11.5px'} ${PALETTE.fontMono}`;
      ctx.fillStyle = PALETTE.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        compact ? 'APACHE KAFKA SPINE' : 'APACHE KAFKA · APPEND-ONLY EVENT SPINE',
        w / 2,
        spineY + spineH / 2 + 0.5
      );

      for (let i = 0; i < spinePackets.length; i += 1) {
        const p = spinePackets[i];
        const n = nodes[p.svcIdx];
        const attachY = n.isBottom ? spineY + spineH : spineY;
        const nodeEdgeY = n.isBottom ? n.y - 12 : n.y + 12;
        if (p.inbound) {
          drawPacket(ctx, n.x - 5, nodeEdgeY, n.x - 5, attachY, p.t, PALETTE.amber);
        } else {
          drawPacket(ctx, n.x + 5, attachY, n.x + 5, nodeEdgeY, p.t, PALETTE.teal);
        }
      }

      ctx.restore();
    }

    // Service pill nodes (10 systems)
    const nodeW = compact ? 52 : 64;
    const nodeH = 22;
    ctx.save();
    for (let i = 0; i < nodes.length; i += 1) {
      const n = nodes[i];
      const nx = n.x - nodeW / 2;
      const ny = n.y - nodeH / 2;
      const accent = mode === 'spaghetti' ? PALETTE.coral : PALETTE.teal;

      traceRoundedRect(ctx, nx, ny, nodeW, nodeH, 5);
      ctx.fillStyle = PALETTE.surface;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.82;
      ctx.stroke();
      ctx.globalAlpha = 1;

      ctx.font = `600 ${compact ? '9.5px' : '10.5px'} ${PALETTE.fontMono}`;
      ctx.fillStyle = PALETTE.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(n.name, n.x, n.y + 0.5);
    }
    ctx.restore();
  }

  function drawTopicOffsetLane(w, h, topY, compact) {
    const padX = compact ? 10 : 16;
    const cardX = padX;
    const cardY = topY;
    const cardW = w - padX * 2;
    const cardH = h - topY - 8;

    ctx.save();
    traceRoundedRect(ctx, cardX, cardY, cardW, cardH, 8);
    ctx.fillStyle = 'rgba(22, 29, 38, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.24)';
    ctx.stroke();

    // Header
    ctx.font = `600 10px ${PALETTE.fontMono}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText('TOPIC: orders.events (0..15)', cardX + 12, cardY + 8);

    ctx.textAlign = 'right';
    ctx.fillStyle = PALETTE.amber;
    ctx.fillText(
      compact ? 'DRAG BOOKMARKS' : 'DRAG BOOKMARKS TO SEEK / REPLAY',
      cardX + cardW - 12,
      cardY + 8
    );

    // Immutable log cells geometry
    const cellsLeft = cardX + 12;
    const cellsRight = cardX + cardW - 12;
    const totalW = Math.max(160, cellsRight - cellsLeft);
    const cellW = totalW / LOG_EVENTS.length;
    const cellY = cardY + 52;
    const cellH = 30;

    laneBounds = {
      left: cellsLeft,
      right: cellsRight,
      cellW,
      top: cellY,
      h: cellH
    };

    // Draw 16 immutable event slots
    for (let idx = 0; idx < LOG_EVENTS.length; idx += 1) {
      const cx = cellsLeft + idx * cellW + 1;
      const cw = Math.max(8, cellW - 2);

      // Check if any consumer bookmark currently points here
      let activeColor = null;
      for (let c = 0; c < consumers.length; c += 1) {
        if (consumers[c].offset === idx) {
          activeColor = consumers[c].color;
          break;
        }
      }

      traceRoundedRect(ctx, cx, cellY, cw, cellH, 3);
      ctx.fillStyle = activeColor ? 'rgba(29, 38, 50, 0.96)' : '#0b0f15';
      ctx.fill();
      ctx.lineWidth = activeColor ? 1.5 : 1;
      ctx.strokeStyle =
        activeColor ||
        (idx === MAX_OFFSET ? 'rgba(245, 166, 35, 0.5)' : 'rgba(154, 166, 178, 0.22)');
      ctx.stroke();

      // Offset index number
      ctx.font = `700 ${compact ? '8.5px' : '9.5px'} ${PALETTE.fontMono}`;
      ctx.fillStyle = activeColor || PALETTE.ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(String(idx), cx + cw / 2, cellY + 4);

      // Event tag (when wide enough)
      if (!compact || cellW >= 22) {
        ctx.font = `500 8px ${PALETTE.fontMono}`;
        ctx.fillStyle = PALETTE.muted;
        ctx.textBaseline = 'bottom';
        ctx.fillText(LOG_EVENTS[idx], cx + cw / 2, cellY + cellH - 3);
      }
    }

    // Draw 3 independent draggable consumer bookmarks on collision-free tiers
    for (let i = 0; i < consumers.length; i += 1) {
      const c = consumers[i];
      const anchorX = cellsLeft + (c.displayOffset + 0.5) * cellW;
      const isActive = activeDragConsumer === c || hoveredConsumer === c;

      const labelText = `${c.name} #${c.offset}`;
      ctx.font = `700 ${compact ? '9.5px' : '10px'} ${PALETTE.fontMono}`;
      const pillW = Math.ceil(ctx.measureText(labelText).width) + 14;
      const pillH = 20;

      let pillY = 0;
      if (c.tier === 0) {
        pillY = cellY - pillH - 7;
      } else if (c.tier === 1) {
        pillY = cellY + cellH + 8;
      } else {
        pillY = cellY + cellH + 33;
      }

      const pillX = clamp(anchorX - pillW / 2, cellsLeft, cellsRight - pillW);

      c.hitBox = { x: pillX, y: pillY, w: pillW, h: pillH };

      // Vertical bookmark pointer stem connecting pill to exact offset slot
      ctx.save();
      ctx.strokeStyle = c.color;
      ctx.lineWidth = isActive ? 2 : 1.5;
      ctx.beginPath();
      if (c.tier === 0) {
        ctx.moveTo(anchorX, pillY + pillH);
        ctx.lineTo(anchorX, cellY);
      } else {
        ctx.moveTo(anchorX, pillY);
        ctx.lineTo(anchorX, cellY + cellH);
      }
      ctx.stroke();

      // Pointer triangle tip on cell border
      ctx.fillStyle = c.color;
      ctx.beginPath();
      if (c.tier === 0) {
        ctx.moveTo(anchorX, cellY + 1);
        ctx.lineTo(anchorX - 4, cellY - 5);
        ctx.lineTo(anchorX + 4, cellY - 5);
      } else {
        ctx.moveTo(anchorX, cellY + cellH - 1);
        ctx.lineTo(anchorX - 4, cellY + cellH + 5);
        ctx.lineTo(anchorX + 4, cellY + cellH + 5);
      }
      ctx.closePath();
      ctx.fill();

      // Draggable bookmark pill
      traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 5);
      ctx.fillStyle = isActive ? PALETTE.elevated : '#111720';
      ctx.fill();
      ctx.lineWidth = isActive ? 1.8 : 1.25;
      ctx.strokeStyle = c.color;
      ctx.stroke();

      ctx.fillStyle = c.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
      ctx.restore();
    }

    ctx.restore();
  }

  const stopAnimation = animate((dt) => {
    const w = view.width;
    const h = view.height;
    const compact = w < 480;

    stepSimulation(dt);
    drawBlueprintGrid(ctx, w, h, 24);

    const topAreaH = Math.round(h * 0.53);
    drawTopologyArena(w, topAreaH, compact);
    drawTopicOffsetLane(w, h, topAreaH + 6, compact);
  });

  function destroy() {
    stopAnimation();
    view.destroy();
    canvasEl.removeEventListener('pointerdown', onPointerDown);
    canvasEl.removeEventListener('pointermove', onPointerMove);
    canvasEl.removeEventListener('pointerup', onPointerUp);
    canvasEl.removeEventListener('pointercancel', onPointerUp);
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
