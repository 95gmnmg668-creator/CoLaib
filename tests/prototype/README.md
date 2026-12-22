# Prototype browser checks

From the repository root, start the prototype on a local port.

```sh
python3 -m http.server 3000 --bind 127.0.0.1 --directory prototype
```

In another terminal, install the pinned development dependencies and run the checks with a Chromium browser that supports Document Picture-in-Picture.

```sh
npm ci --prefix tests/prototype
COLAIB_CHROMIUM=/path/to/chromium npm --prefix tests/prototype test
```

To use Playwright's Chromium, run `npm exec --prefix tests/prototype -- playwright install chromium` and omit `COLAIB_CHROMIUM`. Override the localhost URL with `COLAIB_PROTOTYPE_URL` when needed. Use a secure context. The tests open the real floating window for the main scenario and simulate a missing or rejecting API for fallback coverage.

The checks exercise focus, both in-page close paths, browser-side close, independent attention signals, horizontal reflow and WCAG-tagged axe rules. They also check that an older snapshot never replaces a newer one and that a failed refresh keeps the last status with the reason next to it.

macOS Spaces, browser zoom and screen-reader announcements need manual validation. For the screen reader, include the loaded project cards: the project name is an `<h4>` inside `<summary>`, so check that both the heading and the expanded or collapsed state are announced, and that a refresh error is read with the card.

The separate Firefox check exercises the floating window when available and verifies recovery when it cannot open. It also checks the normal window. After starting the prototype and installing the development dependencies, run:

```sh
npm exec --prefix tests/prototype -- playwright install firefox
npm --prefix tests/prototype run test:firefox
```
