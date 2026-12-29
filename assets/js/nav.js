/**
 * The Hidden Kitchen — Chapter Navigation & Reading Progress Tracker (nav.js)
 * - Keyboard ArrowLeft / ArrowRight navigation reading `data-prev` and `data-next` from <body>
 * - localStorage reading-progress persistence marking visited chapters read
 * - Live badge & progress-meter rendering on index.xhtml
 */

const STORAGE_KEY = 'hiddenKitchen.readChapters.v1';

const CHAPTER_CATALOG = Object.freeze([
  { id: 'ch01', href: 'chapters/ch01-kitchen.xhtml', number: '01', title: 'The Kitchen Behind the Restaurant' },
  { id: 'ch02', href: 'chapters/ch02-rest.xhtml', number: '02', title: 'A Contract Between Programs' },
  { id: 'ch03', href: 'chapters/ch03-graphql-grpc.xhtml', number: '03', title: 'Ask for Exactly What You Need' },
  { id: 'ch04', href: 'chapters/ch04-frameworks.xhtml', number: '04', title: 'Frameworks That Shipped' },
  { id: 'ch05', href: 'chapters/ch05-stateless.xhtml', number: '05', title: 'Remembering Nothing' },
  { id: 'ch06', href: 'chapters/ch06-redis-cache.xhtml', number: '06', title: 'The Fast Shelf' },
  { id: 'ch07', href: 'chapters/ch07-queues.xhtml', number: '07', title: 'Take a Number' },
  { id: 'ch08', href: 'chapters/ch08-kafka-log.xhtml', number: '08', title: 'The Log That Remembers Everything' },
  { id: 'ch09', href: 'chapters/ch09-microservices.xhtml', number: '09', title: 'One Big Program or Many Small Ones' },
  { id: 'ch10', href: 'chapters/ch10-serverless.xhtml', number: '10', title: 'Servers You Never See' },
  { id: 'ch11', href: 'chapters/ch11-idempotency.xhtml', number: '11', title: 'Charging Only Once' },
  { id: 'ch12', href: 'chapters/ch12-rate-limiting.xhtml', number: '12', title: 'Not Too Many at Once' },
  { id: 'ch13', href: 'chapters/ch13-observability.xhtml', number: '13', title: 'Seeing Inside a Running System' },
  { id: 'ch14', href: 'chapters/ch14-chaos-sre.xhtml', number: '14', title: 'Breaking Things on Purpose' },
  { id: 'ch15', href: 'chapters/ch15-time.xhtml', number: '15', title: 'What Time Is It, Really' },
  { id: 'ch16', href: 'chapters/ch16-twelve-factors.xhtml', number: '16', title: 'The Twelve Factors' }
]);

const VALID_IDS = new Set(CHAPTER_CATALOG.map((item) => item.id));

/**
 * Normalize any chapter identifier, slug, number, or path to canonical `ch01`..`ch16`.
 * @param {string|null|undefined} raw
 * @returns {string|null}
 */
export function normalizeChapterId(raw) {
  if (!raw) {
    return null;
  }
  const value = String(raw).trim().toLowerCase();
  const chMatch = value.match(/ch(\d{1,2})\b|ch(\d{2})[-.]/);
  if (chMatch) {
    const digits = (chMatch[1] || chMatch[2]).padStart(2, '0');
    const candidate = `ch${digits}`;
    return VALID_IDS.has(candidate) ? candidate : null;
  }
  if (/^\d{1,2}$/.test(value)) {
    const candidate = `ch${value.padStart(2, '0')}`;
    return VALID_IDS.has(candidate) ? candidate : null;
  }
  return null;
}

/**
 * Read the set of completed chapter IDs from localStorage.
 * @returns {Set<string>}
 */
export function getReadChapters() {
  const result = new Set();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return result;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      parsed.forEach((entry) => {
        const id = normalizeChapterId(entry);
        if (id) {
          result.add(id);
        }
      });
    }
  } catch (_err) {
    // Ignore storage access errors in restricted browsing modes
  }
  return result;
}

/**
 * Persist a Set of chapter IDs back to localStorage.
 * @param {Set<string>} readSet
 */
function saveReadChapters(readSet) {
  try {
    const ordered = CHAPTER_CATALOG
      .map((item) => item.id)
      .filter((id) => readSet.has(id));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ordered));
  } catch (_err) {
    // Ignore storage quota / privacy restrictions
  }
}

/**
 * Mark a chapter as read and persist to localStorage.
 * @param {string} chapterRef
 * @returns {Set<string>}
 */
export function markChapterRead(chapterRef) {
  const id = normalizeChapterId(chapterRef);
  const readSet = getReadChapters();
  if (id && !readSet.has(id)) {
    readSet.add(id);
    saveReadChapters(readSet);
  }
  return readSet;
}

/**
 * Clear all reading progress from localStorage.
 */
export function resetReadingProgress() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch (_err) {
    // Ignore storage restrictions
  }
}

/**
 * Detect whether the current page is one of the 16 chapter pages.
 * Checks `<body data-chapter="...">` first, then falls back to `location.pathname`.
 * @returns {string|null}
 */
function detectCurrentChapterId() {
  const body = document.body;
  if (body && body.dataset && body.dataset.chapter) {
    const fromAttr = normalizeChapterId(body.dataset.chapter);
    if (fromAttr) {
      return fromAttr;
    }
  }
  return normalizeChapterId(window.location.pathname);
}

/**
 * Return true when keyboard focus is inside an editable or arrow-interactive control
 * (such as range sliders, inputs, selects, or textareas) where ArrowLeft/ArrowRight
 * should NOT trigger page navigation.
 *
 * @param {EventTarget|null} target
 * @returns {boolean}
 */
function isInteractiveInput(target) {
  if (!target || !(target instanceof Element)) {
    return false;
  }
  const tag = target.tagName.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest('[contenteditable="true"]'));
}

/**
 * Attach ArrowLeft / ArrowRight keyboard navigation reading `data-prev` and `data-next`
 * from `<body>`, plus Escape closing for open `<details class="nav-drawer">` menus.
 */
function bindKeyboardNavigation() {
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) {
      return;
    }

    if (event.key === 'Escape') {
      document.querySelectorAll('details.nav-drawer[open]').forEach((drawer) => {
        drawer.removeAttribute('open');
      });
      return;
    }

    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
      return;
    }

    if (isInteractiveInput(event.target)) {
      return;
    }

    const body = document.body;
    if (!body) {
      return;
    }

    if (event.key === 'ArrowLeft') {
      const prevHref = body.getAttribute('data-prev');
      if (prevHref && prevHref.trim().length > 0) {
        event.preventDefault();
        window.location.href = prevHref.trim();
      }
    } else if (event.key === 'ArrowRight') {
      const nextHref = body.getAttribute('data-next');
      if (nextHref && nextHref.trim().length > 0) {
        event.preventDefault();
        window.location.href = nextHref.trim();
      }
    }
  });

  // Close open navigation drawer when clicking outside it
  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }
    document.querySelectorAll('details.nav-drawer[open]').forEach((drawer) => {
      if (!drawer.contains(event.target)) {
        drawer.removeAttribute('open');
      }
    });
  });
}

/**
 * Render chapter status badges, card read states, continue-reading CTA,
 * and overall completion progress on index.xhtml (and any drawer badges).
 *
 * @param {Set<string>} readSet
 */
export function renderProgressUI(readSet = getReadChapters()) {
  const totalCount = CHAPTER_CATALOG.length;
  const readCount = readSet.size;
  const percent = Math.round((readCount / totalCount) * 100);

  // 1. Update chapter cards & status badges
  const cards = document.querySelectorAll('.chapter-card, [data-chapter-card]');
  cards.forEach((card) => {
    const explicitAttr =
      card.getAttribute('data-chapter') || card.getAttribute('data-chapter-card');
    const linkEl = card.querySelector('a[href]');
    const badgeEl = card.querySelector('.progress-badge, [data-chapter-badge]');
    const badgeAttr = badgeEl ? badgeEl.getAttribute('data-chapter-badge') : null;

    const id =
      normalizeChapterId(explicitAttr) ||
      normalizeChapterId(badgeAttr) ||
      normalizeChapterId(linkEl ? linkEl.getAttribute('href') : '');

    if (!id) {
      return;
    }

    const isRead = readSet.has(id);
    card.classList.toggle('is-read', isRead);

    if (badgeEl) {
      badgeEl.classList.toggle('is-read', isRead);
      badgeEl.textContent = isRead ? '✓ Read' : 'Unread';
      badgeEl.setAttribute(
        'aria-label',
        isRead ? 'Chapter completed' : 'Chapter unread'
      );
    }
  });

  // 2. Update any standalone `[data-chapter-badge]` elements outside `.chapter-card`
  document.querySelectorAll('[data-chapter-badge]').forEach((badgeEl) => {
    if (badgeEl.closest('.chapter-card, [data-chapter-card]')) {
      return;
    }
    const id = normalizeChapterId(badgeEl.getAttribute('data-chapter-badge'));
    if (!id) {
      return;
    }
    const isRead = readSet.has(id);
    badgeEl.classList.toggle('is-read', isRead);
    badgeEl.textContent = isRead ? '✓ Read' : 'Unread';
  });

  // 3. Update overall summary counter & progress bar on index.xhtml
  document.querySelectorAll('[data-progress-count]').forEach((el) => {
    el.textContent = `${readCount} / ${totalCount} Read`;
  });

  document.querySelectorAll('[data-progress-percent]').forEach((el) => {
    el.textContent = `${percent}% complete`;
  });

  document.querySelectorAll('[data-progress-bar]').forEach((bar) => {
    bar.style.width = `${percent}%`;
    bar.setAttribute('aria-valuenow', String(readCount));
  });

  // 4. Update primary "Start / Continue Reading" CTA on index.xhtml
  const continueLinks = document.querySelectorAll('[data-continue-link]');
  if (continueLinks.length > 0) {
    const nextUnread =
      CHAPTER_CATALOG.find((ch) => !readSet.has(ch.id)) || CHAPTER_CATALOG[0];

    continueLinks.forEach((link) => {
      link.setAttribute('href', nextUnread.href);
      if (readCount === 0) {
        link.textContent = 'Begin Chapter 01 →';
      } else if (readCount >= totalCount) {
        link.textContent = 'Revisit Chapter 01 →';
      } else {
        link.textContent = `Continue · Ch ${nextUnread.number} →`;
      }
    });
  }
}

/**
 * Bind Reset Progress buttons and cross-tab storage synchronization.
 */
function bindProgressControls() {
  document.querySelectorAll('[data-reset-progress]').forEach((btn) => {
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      resetReadingProgress();
      renderProgressUI(new Set());
    });
  });

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      renderProgressUI(getReadChapters());
    }
  });
}

/**
 * Initialize navigation and reading-progress tracking on page load.
 */
export function initNav() {
  const currentChapterId = detectCurrentChapterId();
  const readSet = currentChapterId
    ? markChapterRead(currentChapterId)
    : getReadChapters();

  renderProgressUI(readSet);
  bindKeyboardNavigation();
  bindProgressControls();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initNav, { once: true });
} else {
  initNav();
}
