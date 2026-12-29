/**
 * Chapter 15 — What Time Is It, Really (ch15-time-traps.js)
 * Dual clock visualization showing:
 *   (a) Leap Second 23:59:60 jump vs Google's smooth Leap Smear curve
 *   (b) Spring Forward (missing 02:30 AM) vs Fall Back (duplicate 01:30 AM) cron simulation
 */

import {
  PALETTE,
  clamp,
  lerp,
  traceRoundedRect,
  setupCanvas,
  drawBlueprintGrid,
  drawPacket,
  animate
} from '../canvas-engine.js';

const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const instances = new WeakMap();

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

function smoothStep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function pad2(n) {
  return String(Math.floor(Math.max(0, n))).padStart(2, '0');
}

/**
 * Compute standard leap-second clock display & hand angle for real time t in [-2, 4]
 * where t in [0, 1) is the inserted 23:59:60 leap second.
 */
function getLeapJumpClock(tReal) {
  if (tReal < 0) {
    // 23:59:58.0 -> 23:59:59.9
    const sec = 60 + tReal; // 58..60
    const whole = Math.min(59, Math.floor(sec));
    const tenths = Math.floor((sec - Math.floor(sec)) * 10);
    return {
      digital: `23:59:${pad2(whole)}.${tenths}`,
      secAngleVal: sec,
      isTrap: false,
      status: 'UTC Tick Normal'
    };
  }
  if (tReal < 1) {
    // Extra 61st second: 23:59:60 / NTP backward step!
    const frac = tReal;
    const tenths = Math.floor(frac * 10);
    return {
      digital: `23:59:60.${tenths}`,
      // Second hand jerks backward / vibrates at top of dial
      secAngleVal: 59 + frac * 0.85,
      isTrap: true,
      status: '23:59:60 LIVELOCK!'
    };
  }
  // 00:00:00.0 -> 00:00:03.0
  const after = tReal - 1;
  const whole = Math.floor(after);
  const tenths = Math.floor((after - whole) * 10);
  return {
    digital: `00:00:${pad2(whole)}.${tenths}`,
    secAngleVal: after,
    isTrap: false,
    status: '00:00 UTC Resumed'
  };
}

/**
 * Compute Google Leap Smear clock display & smooth monotonic angle over tReal in [-2, 4].
 * Maps 6 atomic seconds smoothly onto 5 smeared clock seconds (23:59:58.0 -> 00:00:03.0)
 * with continuous positive derivative and zero :60 state.
 */
function getLeapSmearClock(tReal) {
  const u = clamp((tReal + 2) / 6, 0, 1);
  // Subtle S-curve offset accumulating -1.0s gracefully across the window
  const smearOffset = -smoothStep(u);
  const smearedSecFromMidnight = tReal + smearOffset; // [-2 .. +3]

  if (smearedSecFromMidnight < 0) {
    const sec = 60 + smearedSecFromMidnight;
    const whole = Math.min(59, Math.floor(sec));
    const tenths = Math.floor((sec - Math.floor(sec)) * 10);
    return {
      digital: `23:59:${pad2(whole)}.${tenths}`,
      secAngleVal: sec,
      status: 'Smear +13.9 µs/s'
    };
  }
  const whole = Math.floor(smearedSecFromMidnight);
  const tenths = Math.floor((smearedSecFromMidnight - whole) * 10);
  return {
    digital: `00:00:${pad2(whole)}.${tenths}`,
    secAngleVal: smearedSecFromMidnight,
    status: 'Monotonic · No :60'
  };
}

/**
 * Initialize the Chapter 15 Time Traps diagram.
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
    mode: 'leap', // 'leap' | 'dst'
    progress: reducedMotion ? 0.42 : 0, // [0, 1] normalized cycle
    paused: false,
    utcGuard: false // In DST mode: toggles local wall-clock cron vs UTC + Idempotency fix
  };

  let btnLeap = null;
  let btnDst = null;
  let btnPause = null;
  let contextGroup = null;

  function syncControlsUI() {
    const isLeap = state.mode === 'leap';
    if (btnLeap && btnDst) {
      btnLeap.setAttribute('aria-pressed', isLeap ? 'true' : 'false');
      btnLeap.setAttribute('class', isLeap ? 'is-active' : '');
      btnDst.setAttribute('aria-pressed', !isLeap ? 'true' : 'false');
      btnDst.setAttribute('class', !isLeap ? 'is-active' : '');
    }

    if (btnPause) {
      btnPause.textContent = state.paused ? 'Play' : 'Pause';
      btnPause.setAttribute('aria-pressed', state.paused ? 'true' : 'false');
    }

    if (!contextGroup) {
      return;
    }
    clearEl(contextGroup);

    if (!isLeap) {
      const guardBtn = createEl(
        'button',
        {
          type: 'button',
          className: state.utcGuard ? 'btn btn--teal is-active' : 'btn',
          'aria-pressed': state.utcGuard ? 'true' : 'false'
        },
        state.utcGuard ? 'Cron: UTC + Idempotent' : 'Cron: Local Wall Time'
      );
      guardBtn.addEventListener('click', () => {
        state.utcGuard = !state.utcGuard;
        syncControlsUI();
      });
      contextGroup.appendChild(guardBtn);
    }

    const replayBtn = createEl(
      'button',
      { type: 'button', className: 'btn' },
      'Replay'
    );
    replayBtn.addEventListener('click', () => {
      state.progress = 0;
      state.paused = false;
      syncControlsUI();
    });
    contextGroup.appendChild(replayBtn);
  }

  function buildControls() {
    if (!controlsEl) {
      return;
    }
    clearEl(controlsEl);

    const modeGroup = createEl('div', {
      className: 'segmented-control',
      role: 'group',
      'aria-label': 'Time trap visualization mode'
    });

    btnLeap = createEl(
      'button',
      { type: 'button', className: 'is-active', 'aria-pressed': 'true' },
      'Leap Second vs Leap Smear'
    );
    btnDst = createEl(
      'button',
      { type: 'button', 'aria-pressed': 'false' },
      'DST Cron: Spring vs Fall'
    );

    btnLeap.addEventListener('click', () => {
      state.mode = 'leap';
      state.progress = reducedMotion ? 0.42 : 0.18;
      syncControlsUI();
    });

    btnDst.addEventListener('click', () => {
      state.mode = 'dst';
      state.progress = reducedMotion ? 0.58 : 0.05;
      syncControlsUI();
    });

    modeGroup.appendChild(btnLeap);
    modeGroup.appendChild(btnDst);

    const actions = createEl('div', { className: 'control-group' });
    btnPause = createEl(
      'button',
      { type: 'button', className: 'btn', 'aria-pressed': 'false' },
      'Pause'
    );
    btnPause.addEventListener('click', () => {
      state.paused = !state.paused;
      syncControlsUI();
    });

    contextGroup = createEl('div', { className: 'control-group' });

    actions.appendChild(btnPause);
    controlsEl.appendChild(modeGroup);
    controlsEl.appendChild(contextGroup);
    controlsEl.appendChild(actions);

    syncControlsUI();
  }

  function drawAnalogFace(ctx, cx, cy, radius, accent, sectorOpts = null) {
    ctx.save();

    // Dial circle
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#0b0f15';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = accent;
    ctx.stroke();

    // Optional highlighted wedge sector (missing hour or repeated hour)
    if (sectorOpts) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius - 2, sectorOpts.startAngle, sectorOpts.endAngle);
      ctx.closePath();
      ctx.fillStyle = sectorOpts.fill;
      ctx.fill();
    }

    // 12 tick marks
    for (let i = 0; i < 12; i += 1) {
      const ang = (i / 12) * Math.PI * 2 - Math.PI / 2;
      const inner = i % 3 === 0 ? radius - 7 : radius - 4.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
      ctx.lineTo(
        cx + Math.cos(ang) * (radius - 1.5),
        cy + Math.sin(ang) * (radius - 1.5)
      );
      ctx.strokeStyle = i % 3 === 0 ? PALETTE.ink : 'rgba(154, 166, 178, 0.45)';
      ctx.lineWidth = i % 3 === 0 ? 1.5 : 1;
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawClockHand(ctx, cx, cy, angleRad, length, color, width = 2) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angleRad) * length, cy + Math.sin(angleRad) * length);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fillStyle = PALETTE.ink;
    ctx.fill();
    ctx.restore();
  }

  function renderLeapMode(ctx, W, H) {
    const padX = clamp(Math.round(W * 0.03), 12, 20);
    const compact = W < 470;
    const gap = compact ? 10 : 16;
    const cardW = (W - padX * 2 - gap) / 2;
    const cardY = 12;
    const cardH = 186;

    // tReal spans [-2.0, +4.0] around midnight leap second [0.0, +1.0)
    const tReal = lerp(-2.0, 4.0, state.progress);
    const jumpClock = getLeapJumpClock(tReal);
    const smearClock = getLeapSmearClock(tReal);

    // -----------------------------------------------------------------------
    // Left Clock Card: 23:59:60 Leap Second Step
    // -----------------------------------------------------------------------
    const leftX = padX;
    const leftAccent = jumpClock.isTrap ? PALETTE.coral : PALETTE.amber;

    traceRoundedRect(ctx, leftX, cardY, cardW, cardH, 8);
    ctx.fillStyle = PALETTE.surface;
    ctx.fill();
    ctx.lineWidth = jumpClock.isTrap ? 2 : 1.25;
    ctx.strokeStyle = leftAccent;
    ctx.stroke();

    ctx.save();
    ctx.font = `700 ${compact ? 10 : 11}px ${PALETTE.fontMono}`;
    ctx.fillStyle = leftAccent;
    ctx.textAlign = 'center';
    ctx.fillText(
      compact ? 'LEAP JUMP (2012)' : 'STANDARD LEAP SECOND',
      leftX + cardW / 2,
      cardY + 18
    );

    const dialR = compact ? 34 : 40;
    const leftCx = leftX + cardW / 2;
    const dialCy = cardY + 74;

    drawAnalogFace(
      ctx,
      leftCx,
      dialCy,
      dialR,
      leftAccent,
      jumpClock.isTrap
        ? {
            startAngle: -Math.PI / 2 - 0.24,
            endAngle: -Math.PI / 2 + 0.08,
            fill: 'rgba(240, 100, 73, 0.35)'
          }
        : null
    );

    const jumpHandAngle =
      ((jumpClock.secAngleVal % 60) / 60) * Math.PI * 2 - Math.PI / 2;
    drawClockHand(ctx, leftCx, dialCy, -Math.PI / 2, dialR * 0.52, PALETTE.muted, 2.2);
    drawClockHand(ctx, leftCx, dialCy, jumpHandAngle, dialR * 0.82, leftAccent, 2);

    // Digital readout
    ctx.font = `700 ${compact ? 14 : 16}px ${PALETTE.fontMono}`;
    ctx.fillStyle = jumpClock.isTrap ? PALETTE.coral : PALETTE.ink;
    ctx.fillText(jumpClock.digital, leftCx, cardY + 138);

    ctx.font = `600 ${compact ? 9.5 : 10.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = jumpClock.isTrap ? PALETTE.coral : PALETTE.muted;
    ctx.fillText(jumpClock.status, leftCx, cardY + 162, cardW - 12);
    ctx.restore();

    // -----------------------------------------------------------------------
    // Right Clock Card: Google Smooth Leap Smear
    // -----------------------------------------------------------------------
    const rightX = leftX + cardW + gap;
    traceRoundedRect(ctx, rightX, cardY, cardW, cardH, 8);
    ctx.fillStyle = PALETTE.surface;
    ctx.fill();
    ctx.lineWidth = 1.35;
    ctx.strokeStyle = PALETTE.teal;
    ctx.stroke();

    ctx.save();
    ctx.font = `700 ${compact ? 10 : 11}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.teal;
    ctx.textAlign = 'center';
    ctx.fillText(
      compact ? 'GOOGLE LEAP SMEAR' : 'GOOGLE 20h LEAP SMEAR',
      rightX + cardW / 2,
      cardY + 18
    );

    const rightCx = rightX + cardW / 2;
    drawAnalogFace(ctx, rightCx, dialCy, dialR, PALETTE.teal, {
      startAngle: -Math.PI / 2 - 0.35,
      endAngle: -Math.PI / 2 + 0.35,
      fill: 'rgba(79, 209, 197, 0.14)'
    });

    const smearHandAngle =
      ((smearClock.secAngleVal % 60) / 60) * Math.PI * 2 - Math.PI / 2;
    drawClockHand(ctx, rightCx, dialCy, -Math.PI / 2, dialR * 0.52, PALETTE.muted, 2.2);
    drawClockHand(ctx, rightCx, dialCy, smearHandAngle, dialR * 0.82, PALETTE.teal, 2);

    ctx.font = `700 ${compact ? 14 : 16}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText(smearClock.digital, rightCx, cardY + 138);

    ctx.font = `600 ${compact ? 9.5 : 10.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.teal;
    ctx.fillText(smearClock.status, rightCx, cardY + 162, cardW - 12);
    ctx.restore();

    // -----------------------------------------------------------------------
    // Bottom Graph: Step Jump Discontinuity vs Smooth Leap Smear Curve
    // -----------------------------------------------------------------------
    const graphY = 210;
    const graphH = H - graphY - 12;
    traceRoundedRect(ctx, padX, graphY, W - padX * 2, graphH, 8);
    ctx.fillStyle = PALETTE.surface;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.28)';
    ctx.stroke();

    const plotLeft = padX + (compact ? 42 : 56);
    const plotRight = W - padX - 18;
    const plotW = plotRight - plotLeft;
    const plotTop = graphY + 32;
    const plotBottom = graphY + graphH - 26;
    const plotH = plotBottom - plotTop;

    ctx.save();
    ctx.font = `700 ${compact ? 10 : 11}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'left';
    ctx.fillText('CLOCK OFFSET CURVE: :60 BACKWARD STEP vs SMOOTH SMEAR', padX + 12, graphY + 17);

    // Axes & Leap Window Band (u in [2/6, 3/6])
    const leapStartX = plotLeft + (2 / 6) * plotW;
    const leapEndX = plotLeft + (3 / 6) * plotW;
    ctx.fillStyle = 'rgba(240, 100, 73, 0.11)';
    ctx.fillRect(leapStartX, plotTop - 4, leapEndX - leapStartX, plotH + 8);

    ctx.font = `500 9.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.textAlign = 'right';
    ctx.fillText('+0.0s', plotLeft - 6, plotTop + 4);
    ctx.fillText('-1.0s', plotLeft - 6, plotBottom);

    // X labels
    ctx.textAlign = 'center';
    ctx.fillText('23:59:58', plotLeft, plotBottom + 14);
    ctx.fillStyle = PALETTE.coral;
    ctx.fillText('23:59:60', (leapStartX + leapEndX) / 2, plotBottom + 14);
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText('00:00:03', plotRight, plotBottom + 14);

    // Helper mapping normalized u in [0,1] -> offset y
    // Step clock: accumulates drift 0 until leap second u=2/6..3/6, where it steps sharply -1.0s!
    function stepCurveY(u) {
      if (u < 2 / 6) {
        return plotTop;
      }
      if (u < 2.15 / 6) {
        const k = (u - 2 / 6) / (0.15 / 6);
        return lerp(plotTop, plotBottom, k);
      }
      return plotBottom;
    }

    function smearCurveY(u) {
      return lerp(plotTop, plotBottom, smoothStep(u));
    }

    // Draw Coral Step Curve
    ctx.beginPath();
    const samples = 72;
    for (let i = 0; i <= samples; i += 1) {
      const u = i / samples;
      const sx = plotLeft + u * plotW;
      const sy = stepCurveY(u);
      if (i === 0) {
        ctx.moveTo(sx, sy);
      } else {
        ctx.lineTo(sx, sy);
      }
    }
    ctx.strokeStyle = PALETTE.coral;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Draw Teal Smooth Leap Smear Curve
    ctx.beginPath();
    for (let i = 0; i <= samples; i += 1) {
      const u = i / samples;
      const sx = plotLeft + u * plotW;
      const sy = smearCurveY(u);
      if (i === 0) {
        ctx.moveTo(sx, sy);
      } else {
        ctx.lineTo(sx, sy);
      }
    }
    ctx.strokeStyle = PALETTE.teal;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Live playhead markers on both curves
    const curX = plotLeft + state.progress * plotW;
    const curStepY = stepCurveY(state.progress);
    const curSmearY = smearCurveY(state.progress);

    drawPacket(ctx, curX, curStepY, curX, curStepY, 0, PALETTE.coral, '');
    drawPacket(
      ctx,
      curX,
      curSmearY,
      curX,
      curSmearY,
      0,
      PALETTE.teal,
      jumpClock.isTrap ? 'Smooth' : ''
    );

    ctx.restore();
  }

  function renderDstMode(ctx, W, H) {
    const padX = clamp(Math.round(W * 0.03), 12, 20);
    const compact = W < 470;
    const gap = compact ? 10 : 16;
    const cardW = (W - padX * 2 - gap) / 2;
    const cardY = 12;
    const cardH = 196;

    const u = state.progress; // [0, 1] maps 3 elapsed real hours across each transition

    // -----------------------------------------------------------------------
    // 1. Compute Spring Forward State (3 elapsed hours: 01:00->01:59, JUMP 03:00->05:00)
    // -----------------------------------------------------------------------
    const springElapsedMin = u * 180; // 0..180 real minutes starting at 01:00 local
    let springLocalMin = 60 + springElapsedMin; // minutes after midnight
    const springJumped = springElapsedMin >= 60;
    if (springJumped) {
      springLocalMin += 60; // Jump +60m from 02:00 straight to 03:00!
    }
    const springHr = Math.floor(springLocalMin / 60);
    const springMin = Math.floor(springLocalMin % 60);
    const springDigital = `${pad2(springHr)}:${pad2(springMin)} AM`;
    const springRuns = state.utcGuard ? (u >= 0.5 ? 1 : 0) : 0;

    // -----------------------------------------------------------------------
    // 2. Compute Fall Back State (3 elapsed hours: 01:00..01:59 EDT -> 01:00..01:59 EST -> 02:00..03:00 EST)
    // -----------------------------------------------------------------------
    const fallElapsedMin = u * 180; // 0..180 real minutes starting at 01:00 EDT
    let fallLocalMin = 60 + fallElapsedMin;
    let fallZone = 'EDT';
    if (fallElapsedMin >= 60 && fallElapsedMin < 120) {
      fallLocalMin = 60 + (fallElapsedMin - 60); // Folded 01:00..01:59 EST!
      fallZone = 'EST (2nd)';
    } else if (fallElapsedMin >= 120) {
      fallLocalMin = 120 + (fallElapsedMin - 120); // 02:00..03:00 EST
      fallZone = 'EST';
    }
    const fallHr = Math.floor(fallLocalMin / 60);
    const fallMin = Math.floor(fallLocalMin % 60);
    const fallDigital = `${pad2(fallHr)}:${pad2(fallMin)} ${fallZone}`;

    let fallRuns = 0;
    if (fallElapsedMin >= 30) {
      fallRuns += 1;
    }
    if (fallElapsedMin >= 90 && !state.utcGuard) {
      fallRuns += 1;
    }

    const dialR = compact ? 33 : 39;
    const dialCy = cardY + 74;

    // -----------------------------------------------------------------------
    // Left Clock Card: Spring Forward (Missing 02:30 AM)
    // -----------------------------------------------------------------------
    const leftX = padX;
    const leftAccent = state.utcGuard ? PALETTE.teal : PALETTE.amber;
    traceRoundedRect(ctx, leftX, cardY, cardW, cardH, 8);
    ctx.fillStyle = PALETTE.surface;
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = leftAccent;
    ctx.stroke();

    ctx.save();
    ctx.font = `700 ${compact ? 10 : 11}px ${PALETTE.fontMono}`;
    ctx.fillStyle = leftAccent;
    ctx.textAlign = 'center';
    ctx.fillText(
      compact ? 'SPRING FORWARD' : 'SPRING FORWARD (MISSING 02:30)',
      leftX + cardW / 2,
      cardY + 18,
      cardW - 10
    );

    const leftCx = leftX + cardW / 2;
    // Highlight missing 2:00 -> 3:00 wedge on 12-hour dial (each hour = 30 deg = PI/6)
    const ang2 = (2 / 12) * Math.PI * 2 - Math.PI / 2;
    const ang3 = (3 / 12) * Math.PI * 2 - Math.PI / 2;
    drawAnalogFace(ctx, leftCx, dialCy, dialR, leftAccent, {
      startAngle: ang2,
      endAngle: ang3,
      fill: 'rgba(240, 100, 73, 0.34)'
    });

    const springHourAngle = ((springLocalMin / 60) / 12) * Math.PI * 2 - Math.PI / 2;
    const springMinAngle = ((springMin % 60) / 60) * Math.PI * 2 - Math.PI / 2;
    drawClockHand(ctx, leftCx, dialCy, springHourAngle, dialR * 0.56, PALETTE.ink, 2.4);
    drawClockHand(ctx, leftCx, dialCy, springMinAngle, dialR * 0.82, leftAccent, 1.8);

    ctx.font = `700 ${compact ? 13 : 15}px ${PALETTE.fontMono}`;
    ctx.fillStyle = springJumped && !state.utcGuard ? PALETTE.amber : PALETTE.ink;
    ctx.fillText(springDigital, leftCx, cardY + 136);

    ctx.font = `600 ${compact ? 9.5 : 10.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = state.utcGuard ? PALETTE.teal : PALETTE.coral;
    ctx.fillText(
      state.utcGuard
        ? `UTC Cron: ${springRuns} Exact Run`
        : springJumped
          ? '02:30 SKIPPED · 0 Runs!'
          : 'cron 30 2 * * * Waiting',
      leftCx,
      cardY + 158,
      cardW - 12
    );

    ctx.font = `500 9.5px ${PALETTE.fontSans}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText('01:59 → jumps to 03:00', leftCx, cardY + 178, cardW - 12);
    ctx.restore();

    // -----------------------------------------------------------------------
    // Right Clock Card: Fall Back (Duplicate 01:30 AM)
    // -----------------------------------------------------------------------
    const rightX = leftX + cardW + gap;
    const rightAccent = state.utcGuard
      ? PALETTE.teal
      : fallRuns >= 2
        ? PALETTE.coral
        : PALETTE.amber;

    traceRoundedRect(ctx, rightX, cardY, cardW, cardH, 8);
    ctx.fillStyle = PALETTE.surface;
    ctx.fill();
    ctx.lineWidth = fallRuns >= 2 ? 2 : 1.3;
    ctx.strokeStyle = rightAccent;
    ctx.stroke();

    ctx.save();
    ctx.font = `700 ${compact ? 10 : 11}px ${PALETTE.fontMono}`;
    ctx.fillStyle = rightAccent;
    ctx.textAlign = 'center';
    ctx.fillText(
      compact ? 'FALL BACK' : 'FALL BACK (DUPLICATE 01:30)',
      rightX + cardW / 2,
      cardY + 18,
      cardW - 10
    );

    const rightCx = rightX + cardW / 2;
    const ang1 = (1 / 12) * Math.PI * 2 - Math.PI / 2;
    drawAnalogFace(ctx, rightCx, dialCy, dialR, rightAccent, {
      startAngle: ang1,
      endAngle: ang2,
      fill: 'rgba(245, 166, 35, 0.3)'
    });

    const fallHourAngle = ((fallLocalMin / 60) / 12) * Math.PI * 2 - Math.PI / 2;
    const fallMinAngle = ((fallMin % 60) / 60) * Math.PI * 2 - Math.PI / 2;
    drawClockHand(ctx, rightCx, dialCy, fallHourAngle, dialR * 0.56, PALETTE.ink, 2.4);
    drawClockHand(ctx, rightCx, dialCy, fallMinAngle, dialR * 0.82, rightAccent, 1.8);

    ctx.font = `700 ${compact ? 12.5 : 14.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = fallRuns >= 2 ? PALETTE.coral : PALETTE.ink;
    ctx.fillText(fallDigital, rightCx, cardY + 136, cardW - 10);

    ctx.font = `600 ${compact ? 9.5 : 10.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = state.utcGuard
      ? PALETTE.teal
      : fallRuns >= 2
        ? PALETTE.coral
        : PALETTE.amber;
    ctx.fillText(
      state.utcGuard
        ? `Deduped: ${fallRuns} Safe Run`
        : fallRuns >= 2
          ? '01:30 RAN TWICE (2× BILL!)'
          : `cron 30 1 * * * · Runs: ${fallRuns}`,
      rightCx,
      cardY + 158,
      cardW - 12
    );

    ctx.font = `500 9.5px ${PALETTE.fontSans}`;
    ctx.fillStyle = PALETTE.muted;
    ctx.fillText('01:59 → folds back to 01:00', rightCx, cardY + 178, cardW - 12);
    ctx.restore();

    // -----------------------------------------------------------------------
    // Bottom Panel: Cron Job Execution Timeline Simulation
    // -----------------------------------------------------------------------
    const panelY = 220;
    const panelH = H - panelY - 12;
    traceRoundedRect(ctx, padX, panelY, W - padX * 2, panelH, 8);
    ctx.fillStyle = PALETTE.surface;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.28)';
    ctx.stroke();

    const trackLeft = padX + (compact ? 74 : 104);
    const trackRight = W - padX - 18;
    const trackW = trackRight - trackLeft;
    const row1Y = panelY + 52;
    const row2Y = panelY + 106;

    ctx.save();
    ctx.font = `700 ${compact ? 10 : 11}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.ink;
    ctx.textAlign = 'left';
    ctx.fillText(
      state.utcGuard
        ? 'CRON TIMELINE · UTC SCHEDULE + IDEMPOTENCY GUARD'
        : 'CRON TIMELINE · LOCAL WALL-CLOCK ANOMALIES',
      padX + 12,
      panelY + 18
    );

    // Lane 1: Spring Forward Cron Track
    ctx.font = `600 ${compact ? 9.5 : 10.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.amber;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(compact ? 'Spring 02:30' : 'Spring Job 02:30', padX + 12, row1Y);

    const gapStartX = trackLeft + (1 / 3) * trackW;
    const gapEndX = trackLeft + (2 / 3) * trackW;

    // Solid segments + missing 02:00-03:00 gap
    ctx.beginPath();
    ctx.moveTo(trackLeft, row1Y);
    ctx.lineTo(gapStartX, row1Y);
    ctx.moveTo(gapEndX, row1Y);
    ctx.lineTo(trackRight, row1Y);
    ctx.strokeStyle = PALETTE.amber;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Missing gap box
    traceRoundedRect(ctx, gapStartX, row1Y - 10, gapEndX - gapStartX, 20, 4);
    ctx.fillStyle = state.utcGuard
      ? 'rgba(79, 209, 197, 0.16)'
      : 'rgba(240, 100, 73, 0.18)';
    ctx.fill();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = state.utcGuard ? PALETTE.teal : PALETTE.coral;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = `600 9.5px ${PALETTE.fontMono}`;
    ctx.fillStyle = state.utcGuard ? PALETTE.teal : PALETTE.coral;
    ctx.textAlign = 'center';
    ctx.fillText(
      state.utcGuard ? '✓ 07:30 UTC RAN' : '✕ NO 02:30 AM',
      (gapStartX + gapEndX) / 2,
      row1Y + 0.5
    );

    // Animated Spring playhead (skips over missing wall-clock gap when local!)
    const springVisualT =
      !state.utcGuard && u >= 1 / 3
        ? clamp(2 / 3 + ((u - 1 / 3) / (2 / 3)) * (1 / 3), 0, 1)
        : u;
    drawPacket(
      ctx,
      trackLeft,
      row1Y,
      trackRight,
      row1Y,
      springVisualT,
      state.utcGuard ? PALETTE.teal : PALETTE.amber,
      ''
    );

    // Lane 2: Fall Back Cron Track (01:30 EDT #1 + 01:30 EST #2)
    ctx.font = `600 ${compact ? 9.5 : 10.5}px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.coral;
    ctx.textAlign = 'left';
    ctx.fillText(compact ? 'Fall 01:30' : 'Fall Job 01:30', padX + 12, row2Y);

    ctx.beginPath();
    ctx.moveTo(trackLeft, row2Y);
    ctx.lineTo(trackRight, row2Y);
    ctx.strokeStyle = 'rgba(154, 166, 178, 0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();

    const run1X = trackLeft + (30 / 180) * trackW;
    const run2X = trackLeft + (90 / 180) * trackW;

    // Marker #1 (01:30 EDT)
    ctx.beginPath();
    ctx.arc(run1X, row2Y, 6, 0, Math.PI * 2);
    ctx.fillStyle = u >= 30 / 180 ? PALETTE.teal : PALETTE.elevated;
    ctx.fill();
    ctx.strokeStyle = PALETTE.teal;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.font = `600 9px ${PALETTE.fontMono}`;
    ctx.fillStyle = PALETTE.teal;
    ctx.textAlign = 'center';
    ctx.fillText('01:30 #1', run1X, row2Y + 16);

    // Marker #2 (01:30 EST repeated hour)
    ctx.beginPath();
    ctx.arc(run2X, row2Y, 6, 0, Math.PI * 2);
    const secondFired = u >= 90 / 180;
    ctx.fillStyle = secondFired
      ? state.utcGuard
        ? PALETTE.elevated
        : PALETTE.coral
      : PALETTE.elevated;
    ctx.fill();
    ctx.strokeStyle = state.utcGuard ? PALETTE.teal : PALETTE.coral;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = state.utcGuard ? PALETTE.teal : PALETTE.coral;
    ctx.fillText(
      state.utcGuard ? 'DEDUPED' : '01:30 #2 (2×!)',
      run2X,
      row2Y + 16
    );

    drawPacket(
      ctx,
      trackLeft,
      row2Y,
      trackRight,
      row2Y,
      u,
      fallRuns >= 2 ? PALETTE.coral : PALETTE.teal,
      ''
    );

    ctx.restore();
  }

  buildControls();

  const stopAnimation = animate((dt) => {
    const W = viewport.width;
    const H = viewport.height;
    const { ctx } = viewport;

    if (!reducedMotion && !state.paused) {
      const speed = state.mode === 'leap' ? 0.14 : 0.13;
      state.progress += dt * speed;
      if (state.progress > 1) {
        state.progress = 0;
      }
    }

    drawBlueprintGrid(ctx, W, H, 24);

    if (state.mode === 'leap') {
      renderLeapMode(ctx, W, H);
    } else {
      renderDstMode(ctx, W, H);
    }
  });

  function destroy() {
    stopAnimation();
    viewport.destroy();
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
