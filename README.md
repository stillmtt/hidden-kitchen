# The Hidden Kitchen

*The Hidden Kitchen* is a zero-dependency interactive field guide to backend engineering built with pure HTML5, CSS3, and animated `<canvas>` diagrams across 16 chapters.

## Features

- **16 story-driven chapters** covering backend foundations, APIs, scaling, caching, queues, event logs, reliability, observability, time, and cloud-native architecture.
- **Editorial artwork** (`assets/images/`) pairing bespoke illustrations with each chapter.
- **Interactive HiDPI `<canvas>` simulations** driven by native ES modules and a shared rendering engine (`assets/js/canvas-engine.js`).
- **Keyboard navigation** using `←` / `→` (`ArrowLeft` / `ArrowRight`) to step between chapters.
- **Reading progress persistence** via `localStorage`, tracking read chapters and updating status badges and the continue-reading link automatically.

## Quick Start

Because the interactive diagrams load as native ES modules (`<script type="module">`), serve the repository over HTTP rather than opening files directly via `file://`:

```bash
python3 -m http.server 8000
```

Then open [http://localhost:8000/index.html](http://localhost:8000/index.html) in your browser.

## Project Structure

```text
.
├── index.html                  # Cover & chapter directory
├── chapters/
│   ├── ch01-kitchen.html       # Chapters 01–16
│   └── ...
│   └── ch16-twelve-factors.html
└── assets/
    ├── css/
    │   ├── tokens.css          # Palette, typography, and spacing tokens
    │   ├── layout.css          # Sticky diagram + scrolling prose grid
    │   └── components.css      # Cards, badges, callouts, and controls
    ├── images/
    │   ├── ch01-savoy-kitchen.webp
    │   └── ...
    │   └── ch16-twelve-factors.webp
    └── js/
        ├── canvas-engine.js    # Shared HiDPI <canvas> engine & primitives
        ├── nav.js              # Keyboard navigation & localStorage progress
        └── diagrams/
            ├── ch01-order-pipeline.js
            └── ...
            └── ch16-twelve-factors.js
```

## Tech Stack

- **Markup:** Pure HTML5 (`.html`)
- **Styling:** Pure CSS3 with Custom Properties, CSS Grid, and Flexbox
- **Interactivity & Diagrams:** Vanilla ES Modules + HTML5 `<canvas>` (`requestAnimationFrame`)
- **Persistence:** Native `localStorage`
- **Dependencies:** Zero external libraries, frameworks, bundlers, or build steps
