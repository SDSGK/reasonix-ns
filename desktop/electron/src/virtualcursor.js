"use strict";
const { BrowserWindow: ElectronBrowserWindow } = require("electron");

// The agent's pointer lives on a transparent, click-through window above the
// Studio window — never inside the page's DOM and never inside the page's
// capture, so a screenshot taken by the kernel shows the page alone. Its
// position is window-content coordinates plus the main window's screen origin,
// the same coordinate chain placement() and scaleInput() use for the view.
const SIZE = 96;
const HOTSPOT = { x: 28, y: 26 };

const CURSOR_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><style>
html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; }
#stage { position: relative; width: 96px; height: 96px; }
#arrow { transform-origin: 28px 26px; transition: transform 80ms ease-out; filter: drop-shadow(0 1px 2px rgba(0,0,0,.55)); }
#stage.pressed #arrow { transform: scale(.82); }
#ripple { position: absolute; left: 14px; top: 12px; width: 28px; height: 28px; border-radius: 50%;
  border: 2px solid #38bdf8; background: rgba(56,189,248,.28); opacity: 0; transform: scale(.2); }
#ripple.go { animation: rx-ripple 420ms ease-out; }
@keyframes rx-ripple { 0% { opacity: .95; transform: scale(.2); } 100% { opacity: 0; transform: scale(1.8); } }
</style></head><body><div id="stage">
  <div id="ripple"></div>
  <svg id="arrow" width="96" height="96" viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg">
    <path d="M28 26 L28 54 L35 47.5 L40 58 L44.6 55.6 L39.6 45.2 L48.5 45.2 Z"
      fill="#ffffff" stroke="#111827" stroke-width="2.2" stroke-linejoin="round"/>
  </svg>
</div><script>
window.__rxVirtualCursor = {
  press() {
    var stage = document.getElementById('stage');
    var ripple = document.getElementById('ripple');
    if (!stage || !ripple) return;
    stage.classList.add('pressed');
    ripple.classList.remove('go');
    void ripple.offsetWidth;
    ripple.classList.add('go');
  },
  release() {
    var stage = document.getElementById('stage');
    if (stage) stage.classList.remove('pressed');
  }
};
</script></body></html>`;
const CURSOR_URL = "data:text/html;charset=utf-8," + encodeURIComponent(CURSOR_HTML);

const USER_HOLD_MS = 300;

function sameRect(a, b) {
  return !!a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

// The tip of the SVG arrow is at (hotspot.x, hotspot.y) inside the overlay, so
// placing the overlay at screenPoint - hotspot lands the tip exactly on the
// pixel the model aimed at, including any scaling the view was fitted with.
function cursorScreenRect(contentBounds, x, y, size = SIZE, hotspot = HOTSPOT) {
  return {
    x: Math.round(contentBounds.x + x - hotspot.x),
    y: Math.round(contentBounds.y + y - hotspot.y),
    width: size,
    height: size,
  };
}

class VirtualCursor {
  constructor({ win, BrowserWindow = ElectronBrowserWindow, size = SIZE, hotspot = HOTSPOT } = {}) {
    this.win = win;
    this.size = size;
    this.hotspot = hotspot;
    this.last = null; // window-content coordinates, same basis as entry.at
    this.visible = false;
    this.destroyed = false;
    this.holdUntil = 0;
    this.rect = null;
    this.overlay = null;
    this.bound = new Map();
    if (!BrowserWindow || !win) return;
    try {
      this.overlay = new BrowserWindow({
        parent: win,
        transparent: true,
        frame: false,
        hasShadow: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        closable: false,
        focusable: false,
        skipTaskbar: true,
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
        },
      });
      this.overlay.setIgnoreMouseEvents(true);
      this.overlay.loadURL?.(CURSOR_URL)?.catch?.(() => {});
      this.watch(win);
    } catch {
      // An environment without a usable transparent window simply has no
      // overlay; the driver must not fail because a decoration was refused.
      this.overlay = null;
    }
  }

  watch(win) {
    const bind = (name, fn) => {
      if (typeof win.on !== "function") return;
      win.on(name, fn);
      this.bound.set(name, fn);
    };
    bind("move", () => this.sync());
    bind("resize", () => this.sync());
    bind("show", () => this.sync());
    bind("restore", () => this.sync());
    bind("hide", () => this.hide());
    bind("minimize", () => this.hide());
    bind("closed", () => this.destroy());
  }

  contentBounds() {
    try {
      if (typeof this.win?.getContentBounds === "function") return this.win.getContentBounds();
      if (typeof this.win?.getBounds === "function") return this.win.getBounds();
    } catch {}
    return null;
  }

  canShow() {
    if (this.destroyed || !this.overlay || !this.last) return false;
    if (typeof this.win?.isDestroyed === "function" && this.win.isDestroyed()) return false;
    if (typeof this.win?.isVisible === "function" && !this.win.isVisible()) return false;
    if (typeof this.win?.isMinimized === "function" && this.win.isMinimized()) return false;
    return true;
  }

  place(force = false) {
    const bounds = this.contentBounds();
    if (!bounds || !this.last || !this.overlay) return;
    const rect = cursorScreenRect(bounds, this.last.x, this.last.y, this.size, this.hotspot);
    if (!force && sameRect(this.rect, rect)) return;
    this.rect = rect;
    try {
      this.overlay.setBounds?.(rect);
    } catch {}
  }

  show() {
    if (!this.canShow()) return this.hide();
    this.visible = true;
    this.place();
    try {
      if (typeof this.overlay.show === "function") this.overlay.show();
    } catch {}
  }

  hide() {
    const wasVisible = this.visible;
    this.visible = false;
    if (!wasVisible || !this.overlay) return;
    try {
      if (typeof this.overlay.hide === "function") this.overlay.hide();
    } catch {}
  }

  // sync repositions a visible overlay after the window moved or resized; a
  // hidden one stays hidden until the model sends another pointer event.
  sync() {
    if (this.destroyed || !this.overlay) return;
    if (!this.canShow()) return this.hide();
    if (!this.visible) return;
    this.place();
  }

  // follow takes one scaled Input.dispatchMouseEvent and the entry whose view
  // drew it: entry.at is that view's rect in window-content coordinates, and
  // params.x/y are already in the same scale by the time dispatch() calls us.
  follow(entry, params) {
    if (this.destroyed) return;
    const at = entry?.at;
    if (!at || !params || !Number.isFinite(params.x) || !Number.isFinite(params.y)) return this.hide();
    const type = String(params.type || "");
    if (type === "mousePressed") this.holdUntil = 0;
    else if (Date.now() < this.holdUntil) return this.hide();
    this.last = { x: at.x + params.x, y: at.y + params.y };
    this.show();
    if (type === "mousePressed") this.feedback("press");
    else if (type === "mouseReleased") this.feedback("release");
    return this.last;
  }

  feedback(kind) {
    try {
      const code = `window.__rxVirtualCursor && window.__rxVirtualCursor.${kind}()`;
      this.overlay?.webContents?.executeJavaScript?.(code)?.catch?.(() => {});
    } catch {}
  }

  // hold hides the pointer the instant a person touches the page and keeps
  // synthetic pointer movement from reappearing over their own hand briefly.
  hold(ms = USER_HOLD_MS) {
    this.holdUntil = Date.now() + ms;
    this.hide();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.visible = false;
    for (const [name, fn] of this.bound) {
      try {
        this.win?.removeListener?.(name, fn);
      } catch {}
    }
    this.bound.clear();
    const overlay = this.overlay;
    this.overlay = null;
    if (overlay && !overlay.isDestroyed?.()) {
      try {
        overlay.close?.();
      } catch {}
    }
  }
}

module.exports = { VirtualCursor, CURSOR_HTML, CURSOR_URL, SIZE, HOTSPOT, USER_HOLD_MS, cursorScreenRect };
