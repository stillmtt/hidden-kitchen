/**
 * The Hidden Kitchen — Shared HiDPI Canvas & Blueprint Engine (canvas-engine.js)
 * Zero-dependency ES module providing DPR scaling, ResizeObserver management,
 * blueprint grid backgrounds, node boxes, arrows, interpolated packets, and rAF loops.
 */

export const PALETTE = Object.freeze({
  bg: '#0f141b',
  surface: '#161d26',
  elevated: '#1d2632',
  ink: '#f2eadf',
  muted: '#9aa6b2',
  amber: '#f5a623',
  teal: '#4fd1c5',
  coral: '#f06449',
  fontMono: '"SFMono-Regular", ui-monospace, "Cascadia Code", Menlo, Consolas, monospace',
  fontSans: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  fontSerif: '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'
});

/**
 * Clamp a numeric value between min and max.
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Linearly interpolate between a and b by factor t.
 * @param {number} a
 * @param {number} b
 * @param {number} t
 * @returns {number}
 */
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Draw a rounded-rectangle subpath on a 2D canvas context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {number} [r=8]
 */
export function traceRoundedRect(ctx, x, y, w, h, r = 8) {
  const radius = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Configure an HTMLCanvasElement for crisp HiDPI rendering and observe size changes.
 * Mutates `state.width`, `state.height`, and `state.dpr` in place on resize and notifies
 * all callbacks registered via `onResize(cb)`.
 *
 * @param {HTMLCanvasElement|string} canvasOrSelector
 * @returns {{
 *   ctx: CanvasRenderingContext2D,
 *   width: number,
 *   height: number,
 *   dpr: number,
 *   onResize: (cb: (info: { ctx: CanvasRenderingContext2D, width: number, height: number, dpr: number }) => void) => () => void,
 *   destroy: () => void
 * }}
 */
export function setupCanvas(canvasOrSelector) {
  const canvas =
    typeof canvasOrSelector === 'string'
      ? document.querySelector(canvasOrSelector)
      : canvasOrSelector;

  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new Error('setupCanvas requires a valid HTMLCanvasElement.');
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to acquire 2D rendering context from canvas.');
  }

  const listeners = new Set();

  const state = {
    ctx,
    width: 0,
    height: 0,
    dpr: 1,
    onResize(cb) {
      if (typeof cb === 'function') {
        listeners.add(cb);
      }
      return () => {
        listeners.delete(cb);
      };
    },
    destroy() {
      if (observer) {
        observer.disconnect();
      }
      window.removeEventListener('resize', handleWindowResize);
      listeners.clear();
    }
  };

  function syncDimensions(notify) {
    const rect = canvas.getBoundingClientRect();
    const cssWidth = Math.max(
      1,
      Math.round(rect.width || canvas.clientWidth || Number(canvas.getAttribute('width')) || 640)
    );
    const cssHeight = Math.max(
      1,
      Math.round(rect.height || canvas.clientHeight || Number(canvas.getAttribute('height')) || 380)
    );
    const dpr = clamp(window.devicePixelRatio || 1, 1, 3);

    const backingWidth = Math.max(1, Math.round(cssWidth * dpr));
    const backingHeight = Math.max(1, Math.round(cssHeight * dpr));

    const changed =
      canvas.width !== backingWidth ||
      canvas.height !== backingHeight ||
      state.width !== cssWidth ||
      state.height !== cssHeight ||
      state.dpr !== dpr;

    if (changed) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
      state.width = cssWidth;
      state.height = cssHeight;
      state.dpr = dpr;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (notify && changed) {
      const snapshot = {
        ctx,
        width: state.width,
        height: state.height,
        dpr: state.dpr
      };
      listeners.forEach((cb) => {
        cb(snapshot);
      });
    }
  }

  syncDimensions(false);

  let observer = null;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(() => {
      syncDimensions(true);
    });
    observer.observe(canvas);
  }

  function handleWindowResize() {
    syncDimensions(true);
  }

  window.addEventListener('resize', handleWindowResize, { passive: true });

  return state;
}

/**
 * Clear and paint the dark blueprint drafting-grid background.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} width
 * @param {number} height
 * @param {number} [step=24]
 */
export function drawBlueprintGrid(ctx, width, height, step = 24) {
  const gridStep = Math.max(8, Number(step) || 24);
  const majorStep = gridStep * 4;

  ctx.save();

  // Base late-night slate fill
  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient blueprint glow
  const glow = ctx.createRadialGradient(
    width * 0.5,
    height * 0.42,
    10,
    width * 0.5,
    height * 0.42,
    Math.max(width, height) * 0.72
  );
  glow.addColorStop(0, 'rgba(79, 209, 197, 0.035)');
  glow.addColorStop(1, 'rgba(15, 20, 27, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Minor grid lines (half-pixel aligned for sharpness)
  ctx.beginPath();
  for (let x = gridStep; x < width; x += gridStep) {
    if (x % majorStep !== 0) {
      const px = Math.round(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
    }
  }
  for (let y = gridStep; y < height; y += gridStep) {
    if (y % majorStep !== 0) {
      const py = Math.round(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
    }
  }
  ctx.strokeStyle = 'rgba(79, 209, 197, 0.05)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Major grid lines
  ctx.beginPath();
  for (let x = majorStep; x < width; x += majorStep) {
    const px = Math.round(x) + 0.5;
    ctx.moveTo(px, 0);
    ctx.lineTo(px, height);
  }
  for (let y = majorStep; y < height; y += majorStep) {
    const py = Math.round(y) + 0.5;
    ctx.moveTo(0, py);
    ctx.lineTo(width, py);
  }
  ctx.strokeStyle = 'rgba(79, 209, 197, 0.11)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Blueprint registration crosses at major intersections
  ctx.beginPath();
  for (let x = majorStep; x < width; x += majorStep) {
    for (let y = majorStep; y < height; y += majorStep) {
      const px = Math.round(x) + 0.5;
      const py = Math.round(y) + 0.5;
      ctx.moveTo(px - 3, py);
      ctx.lineTo(px + 3, py);
      ctx.moveTo(px, py - 3);
      ctx.lineTo(px, py + 3);
    }
  }
  ctx.strokeStyle = 'rgba(79, 209, 197, 0.2)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.restore();
}

/**
 * Draw a styled rounded service/station box with primary label, optional sublabel,
 * and a colored top/border accent.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {string} label
 * @param {string} [sublabel='']
 * @param {string} [accentColor='#4fd1c5']
 */
export function drawNodeBox(
  ctx,
  x,
  y,
  w,
  h,
  label,
  sublabel = '',
  accentColor = PALETTE.teal
) {
  const accent = accentColor || PALETTE.teal;
  const radius = Math.min(8, Math.abs(w) / 4, Math.abs(h) / 4);

  ctx.save();

  // Subtle drop shadow + surface fill
  ctx.shadowColor = 'rgba(4, 7, 11, 0.55)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 4;

  traceRoundedRect(ctx, x, y, w, h, radius);
  ctx.fillStyle = PALETTE.surface;
  ctx.fill();

  // Reset shadow before strokes and text
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // Border tinted by accent
  ctx.lineWidth = 1.35;
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.72;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Top accent bar clipped inside box
  ctx.save();
  traceRoundedRect(ctx, x, y, w, h, radius);
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.globalAlpha = 0.9;
  ctx.fillRect(x, y, w, 3);
  ctx.restore();

  // Typography
  const cx = x + w / 2;
  const cy = y + h / 2;
  const maxTextWidth = Math.max(16, w - 16);
  const hasSublabel = Boolean(sublabel && String(sublabel).trim().length > 0);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (label) {
    ctx.font = `600 12.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText(String(label), cx, hasSublabel ? cy - 7 : cy + 1, maxTextWidth);
  }

  if (hasSublabel) {
    ctx.font = `500 10.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText(String(sublabel), cx, cy + 10, maxTextWidth);
  }

  ctx.restore();
}

/**
 * Draw a directional connector line with an arrowhead at (x2, y2).
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @param {string} [color='#9aa6b2']
 * @param {boolean|number[]} [dashed=false]
 */
export function drawArrow(
  ctx,
  x1,
  y1,
  x2,
  y2,
  color = PALETTE.muted,
  dashed = false
) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (length < 1) {
    return;
  }

  const strokeColor = color || PALETTE.muted;
  const angle = Math.atan2(dy, dx);
  const headLength = Math.min(9, length * 0.45);
  const headSpread = Math.PI / 6.5;

  // Stop shaft slightly inside arrowhead tip for clean join
  const shaftEndX = x2 - Math.cos(angle) * (headLength * 0.65);
  const shaftEndY = y2 - Math.sin(angle) * (headLength * 0.65);

  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.fillStyle = strokeColor;
  ctx.lineWidth = 1.75;
  ctx.lineCap = 'round';

  if (Array.isArray(dashed)) {
    ctx.setLineDash(dashed);
  } else if (dashed) {
    ctx.setLineDash([6, 5]);
  } else {
    ctx.setLineDash([]);
  }

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(shaftEndX, shaftEndY);
  ctx.stroke();

  // Solid triangular arrowhead
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(
    x2 - headLength * Math.cos(angle - headSpread),
    y2 - headLength * Math.sin(angle - headSpread)
  );
  ctx.lineTo(
    x2 - headLength * Math.cos(angle + headSpread),
    y2 - headLength * Math.sin(angle + headSpread)
  );
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

/**
 * Draw an animated request/event packet interpolated at progress t in [0, 1]
 * along the segment from (x1, y1) to (x2, y2), with an optional floating pill label.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @param {number} t - Normalized progress between 0 and 1
 * @param {string} [color='#f5a623']
 * @param {string} [label='']
 */
export function drawPacket(
  ctx,
  x1,
  y1,
  x2,
  y2,
  t,
  color = PALETTE.amber,
  label = ''
) {
  const progress = clamp(Number(t) || 0, 0, 1);
  const px = lerp(x1, x2, progress);
  const py = lerp(y1, y2, progress);
  const packetColor = color || PALETTE.amber;

  ctx.save();

  // Outer luminous halo
  ctx.beginPath();
  ctx.arc(px, py, 10, 0, Math.PI * 2);
  ctx.fillStyle = packetColor;
  ctx.globalAlpha = 0.22;
  ctx.fill();

  // Core packet dot
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(px, py, 5, 0, Math.PI * 2);
  ctx.fillStyle = packetColor;
  ctx.fill();

  // Crisp inner highlight
  ctx.beginPath();
  ctx.arc(px, py, 2, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.ink;
  ctx.fill();

  // Optional monospace badge above packet
  if (label && String(label).trim().length > 0) {
    const text = String(label);
    ctx.font = `600 10.5px ${PALETTE.fontMono}`;
    const metrics = ctx.measureText(text);
    const padX = 6;
    const pillW = Math.ceil(metrics.width) + padX * 2;
    const pillH = 18;
    const pillX = px - pillW / 2;
    const pillY = py - 14 - pillH;

    traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 4);
    ctx.fillStyle = 'rgba(15, 20, 27, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = packetColor;
    ctx.stroke();

    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, px, pillY + pillH / 2 + 0.5);
  }

  ctx.restore();
}

/**
 * Managed requestAnimationFrame loop.
 * Calls `renderFn(dt, elapsed, timestamp)` on every animation frame, where:
 *   - `dt`: delta time since previous frame in seconds (clamped to <= 0.1s)
 *   - `elapsed`: total elapsed time in seconds since `animate()` started
 *   - `timestamp`: raw DOMHighResTimeStamp in milliseconds
 *
 * @param {(dt: number, elapsed: number, timestamp: number) => void} renderFn
 * @returns {() => void} Cancel function that stops the animation loop
 */
export function animate(renderFn) {
  if (typeof renderFn !== 'function') {
    throw new Error('animate(renderFn) expects a callback function.');
  }

  let frameId = 0;
  let active = true;
  let startTime = null;
  let lastTime = null;

  function tick(now) {
    if (!active) {
      return;
    }

    if (startTime === null) {
      startTime = now;
      lastTime = now;
    }

    const dt = clamp((now - lastTime) / 1000, 0, 0.1);
    const elapsed = (now - startTime) / 1000;
    lastTime = now;

    renderFn(dt, elapsed, now);

    if (active) {
      frameId = window.requestAnimationFrame(tick);
    }
  }

  frameId = window.requestAnimationFrame(tick);

  return function cancelAnimation() {
    active = false;
    if (frameId) {
      window.cancelAnimationFrame(frameId);
      frameId = 0;
    }
  };
}
