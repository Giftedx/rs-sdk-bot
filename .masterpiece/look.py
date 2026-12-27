"""Capture a page as the user sees it and measure common faults.

Drives an installed Chrome, Edge, Brave or Chromium. Needs no packages.
Read the images yourself. The measurements find faults, not quality.
"""

import argparse
import base64
import contextlib
import functools
import http.server
import json
import mimetypes
import os
import re
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

HOME = Path(__file__).resolve().parent
MAX_HEIGHT = 6000
VALID_KEYS = {
    "Enter": ("Enter", "Enter", 13),
    "Escape": ("Escape", "Escape", 27),
    "Tab": ("Tab", "Tab", 9),
    "Space": (" ", "Space", 32),
    "ArrowDown": ("ArrowDown", "ArrowDown", 40),
    "ArrowUp": ("ArrowUp", "ArrowUp", 38),
    "ArrowLeft": ("ArrowLeft", "ArrowLeft", 37),
    "ArrowRight": ("ArrowRight", "ArrowRight", 39),
    "Backspace": ("Backspace", "Backspace", 8),
}
A11Y_ROLES = {
    "banner",
    "navigation",
    "main",
    "complementary",
    "contentinfo",
    "region",
    "search",
    "form",
    "dialog",
    "alertdialog",
    "alert",
    "status",
    "heading",
    "link",
    "button",
    "textbox",
    "searchbox",
    "combobox",
    "listbox",
    "checkbox",
    "radio",
    "switch",
    "slider",
    "spinbutton",
    "tab",
    "tablist",
    "tabpanel",
    "menuitem",
    "img",
}


class LookError(Exception):
    pass


class NoAnswer(LookError):
    pass


def find_browser():
    chosen = os.environ.get("BROWSER_PATH")
    if chosen:
        if Path(chosen).is_file():
            return chosen
        raise LookError(f"BROWSER_PATH names a missing file: {chosen}")
    for name in (
        "google-chrome",
        "google-chrome-stable",
        "chromium",
        "chromium-browser",
        "microsoft-edge",
        "brave-browser",
        "chrome",
        "msedge",
    ):
        found = shutil.which(name)
        if found:
            return found
    roots = [os.environ.get(k) for k in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA")]
    places = [
        Path(r) / tail
        for r in roots
        if r
        for tail in (
            "Google/Chrome/Application/chrome.exe",
            "Microsoft/Edge/Application/msedge.exe",
            "BraveSoftware/Brave-Browser/Application/brave.exe",
            "Chromium/Application/chrome.exe",
        )
    ]
    places += [
        Path("/Applications") / a
        for a in (
            "Google Chrome.app/Contents/MacOS/Google Chrome",
            "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "Brave Browser.app/Contents/MacOS/Brave Browser",
            "Chromium.app/Contents/MacOS/Chromium",
        )
    ]
    pw_caches = []
    if os.environ.get("PLAYWRIGHT_BROWSERS_PATH"):
        pw_caches.append(Path(os.environ["PLAYWRIGHT_BROWSERS_PATH"]))
    pw_caches.append(Path.home() / ".cache/ms-playwright")
    pw_caches.append(Path.home() / "Library/Caches/ms-playwright")
    if os.environ.get("LOCALAPPDATA"):
        pw_caches.append(Path(os.environ["LOCALAPPDATA"]) / "ms-playwright")
    for cache in pw_caches:
        if cache.is_dir():
            for pattern in (
                "chromium-*/chrome-linux*/chrome",
                "chromium-*/chrome-win*/chrome.exe",
                "chromium-*/chrome-mac*/Chromium.app/Contents/MacOS/Chromium",
                "chromium_headless_shell-*/chrome-linux*/headless_shell",
                "chromium_headless_shell-*/chrome-win*/headless_shell.exe",
            ):
                places += sorted(cache.glob(pattern), reverse=True)
    for place in places:
        if place.is_file():
            return str(place)
    raise LookError("No Chrome, Edge, Brave or Chromium found. Install one, or set BROWSER_PATH to its program file.")


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".woff2": "font/woff2",
        ".wasm": "application/wasm",
        ".html": "text/html; charset=utf-8",
    }

    def log_message(self, format, *args):
        pass


@contextlib.contextmanager
def serve_folder(folder):
    """Serve a local directory on an ephemeral loopback port for fetch and ES modules."""
    mimetypes.add_type("text/javascript", ".mjs")
    mimetypes.add_type("font/woff2", ".woff2")
    handler = functools.partial(_QuietHandler, directory=str(Path(folder).resolve()))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    server.daemon_threads = True
    server.handle_error = lambda *args: None
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()


class Socket:
    """The small part of WebSocket that the DevTools protocol needs."""

    def __init__(self, url):
        parts = urllib.parse.urlparse(url)
        self.sock = socket.create_connection((parts.hostname, parts.port), timeout=30)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall(
            (
                f"GET {parts.path} HTTP/1.1\r\nHost: {parts.netloc}\r\nUpgrade: websocket\r\n"
                f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
            ).encode()
        )
        self.buffer = b""
        while b"\r\n\r\n" not in self.buffer:
            self._fill()
        head, _, self.buffer = self.buffer.partition(b"\r\n\r\n")
        if b" 101 " not in head.split(b"\r\n")[0]:
            raise LookError("The browser refused the connection.")

    def _fill(self):
        data = self.sock.recv(1 << 16)
        if not data:
            raise LookError("The browser closed the connection.")
        self.buffer += data

    def _take(self, count):
        while len(self.buffer) < count:
            self._fill()
        data, self.buffer = self.buffer[:count], self.buffer[count:]
        return data

    def send(self, text, opcode=1):
        data, mask = text.encode() if isinstance(text, str) else text, os.urandom(4)
        size = len(data)
        head = bytes([0x80 | opcode])
        if size < 126:
            head += bytes([0x80 | size])
        elif size < 1 << 16:
            head += bytes([0x80 | 126]) + struct.pack(">H", size)
        else:
            head += bytes([0x80 | 127]) + struct.pack(">Q", size)
        self.sock.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def receive(self, timeout):
        self.sock.settimeout(max(timeout, 0.01))
        chunks = []
        while True:
            # Wait for the first byte with the caller's timeout, then finish the frame.
            if not self.buffer:
                self._fill()
            self.sock.settimeout(30)
            first, second = self._take(2)
            size = second & 0x7F
            if size == 126:
                size = struct.unpack(">H", self._take(2))[0]
            elif size == 127:
                size = struct.unpack(">Q", self._take(8))[0]
            data = self._take(size)
            opcode = first & 0x0F
            if opcode == 8:
                raise LookError("The browser closed the connection.")
            if opcode == 9:
                self.send(data, opcode=10)
                continue
            if opcode in (0, 1, 2):
                chunks.append(data)
                if first & 0x80:
                    return json.loads(b"".join(chunks))


class Page:
    def __init__(self, url):
        self.socket = Socket(url)
        self.count = 0
        self.events = []

    def call(self, method, timeout=30, **params):
        self.count += 1
        ident = self.count
        self.socket.send(json.dumps({"id": ident, "method": method, "params": params}))
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            try:
                message = self.socket.receive(end - time.monotonic())
            except socket.timeout:
                break
            self.answer_dialog(message)
            if message.get("id") == ident:
                if "error" in message:
                    raise LookError(f"{method}: {message['error'].get('message')}")
                return message["result"]
            self.events.append(message)
        raise NoAnswer(f"The page did not answer in {timeout} s. A script on it may never end ({method}).")

    def answer_dialog(self, message):
        """An open alert or confirm box stops the page. Close it with Cancel, and report it later."""
        if message.get("method") == "Page.javascriptDialogOpening":
            self.count += 1
            self.socket.send(
                json.dumps({"id": self.count, "method": "Page.handleJavaScriptDialog", "params": {"accept": False}})
            )

    def listen(self, seconds):
        """Collect events until nothing arrives for this long."""
        try:
            message = self.socket.receive(seconds)
            self.answer_dialog(message)
            self.events.append(message)
            return True
        except socket.timeout:
            return False

    def js(self, code):
        result = self.call("Runtime.evaluate", expression=code, awaitPromise=True, returnByValue=True)
        if "exceptionDetails" in result:
            detail = result["exceptionDetails"]
            raise LookError(detail.get("exception", {}).get("description") or detail["text"])
        return result["result"].get("value")


OBSERVE = """
window.__mp = {cls: 0, lcp: 0};
new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) __mp.cls += e.value; })
  .observe({type: 'layout-shift', buffered: true});
new PerformanceObserver(l => { for (const e of l.getEntries()) __mp.lcp = e.startTime; })
  .observe({type: 'largest-contentful-paint', buffered: true});
"""

# Load the images below the fold, and let each animation that has an end reach it. Wait 4 s at most.
SETTLE = """
(() => {
  for (const img of document.querySelectorAll('img[loading=lazy]')) img.loading = 'eager';
  const images = [...document.images].filter(i => !i.complete)
    .map(i => new Promise(r => { i.addEventListener('load', r); i.addEventListener('error', r); }));
  const motion = document.getAnimations().filter(a => a.playState === 'running' && a.timeline === document.timeline &&
    Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished.catch(() => 0));
  return Promise.race([Promise.all([...images, ...motion]), new Promise(r => setTimeout(r, 4000))]).then(() => 1);
})()
"""

MEASURE = r"""
(() => {
  const faults = [], add = (kind, el, note) => faults.push({kind, where: el ? where(el) : '', note: note || ''});
  const where = el => {
    const id = el.id ? '#' + el.id : '';
    const cls = !id && typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    const text = (el.innerText || el.value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return el.tagName.toLowerCase() + id + cls + (text ? ` "${text}"` : '');
  };
  const shown = el => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && el.checkVisibility({opacityProperty: true, visibilityProperty: true});
  };
  // The canvas turns every CSS colour syntax into sRGB bytes.
  const ctx = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true});
  const cache = new Map();
  const rgba = c => {
    if (!cache.has(c)) {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      cache.set(c, [d[0], d[1], d[2], d[3] / 255]);
    }
    return cache.get(c);
  };
  const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  // The browser itself knows the colour of an empty page, for each way to choose a colour scheme.
  const probe = document.documentElement.appendChild(document.createElement('i'));
  probe.style.cssText = 'color:Canvas!important;position:absolute';
  const canvas = rgba(getComputedStyle(probe).color);
  probe.remove();
  // Boxes that can lie behind text without being its parent: images, video, and positioned layers with paint.
  const painters = [...document.body.querySelectorAll('*')].filter(e => {
    if (!shown(e)) return false;
    if (/^(img|video|canvas|svg|iframe)$/i.test(e.tagName)) return true;
    const s = getComputedStyle(e);
    return s.position !== 'static' && (s.backgroundImage !== 'none' || rgba(s.backgroundColor)[3] > 0);
  }).map(e => [e, e.getBoundingClientRect()]);
  const textBox = el => {
    // Only the text itself. An icon beside it can be somewhere else.
    const range = document.createRange(), node = [...el.childNodes].find(n => n.nodeType === 3 && n.data.trim());
    range.selectNodeContents(node || el);
    return range.getBoundingClientRect();
  };
  const holds = (r, box) => { const x = box.left + box.width / 2, y = box.top + box.height / 2; return r.left <= x && x <= r.right && r.top <= y && y <= r.bottom; };
  const pseudoPaint = (n, box) => ['::before', '::after'].some(which => {
    const s = getComputedStyle(n, which);
    return s.content !== 'none' && s.content !== 'normal' && /absolute|fixed/.test(s.position) &&
      (s.backgroundImage !== 'none' || rgba(s.backgroundColor)[3] > 0) &&
      parseFloat(s.width) >= box.width * .8 && parseFloat(s.height) >= box.height * .8;
  });
  // Return the colours of the text and of what lies under it as the eye gets them, or null if they cannot be known.
  const painted = (el, color) => {
    const layers = [], box = textBox(el);
    let covered = false, cover = null;
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n), c = rgba(s.backgroundColor), fade = +s.opacity;
      if (!covered && (s.backgroundImage !== 'none' || s.filter !== 'none' || s.mixBlendMode !== 'normal' || pseudoPaint(n, box))) return null;
      layers.push([c, fade]);
      // An opaque layer hides what is behind it, unless the layer itself is faded.
      const covers = (covered || c[3] === 1) && fade === 1;
      if (covers && !covered) cover = n;
      covered = covers;
    }
    if (painters.some(([p, r]) => !p.contains(el) && !el.contains(p) && (!covered || cover.contains(p)) && holds(r, box))) return null;
    // Paint from the outside in. A faded layer mixes all of its content with what is behind it.
    const paint = (i, behind) => {
      if (i < 0) return [over(rgba(color), behind), behind];
      const [c, fade] = layers[i];
      return paint(i - 1, over(c, behind)).map(v => over([v[0], v[1], v[2], fade], behind));
    };
    return paint(layers.length - 1, canvas);
  };
  const label = el => {
    const by = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(i => i && document.getElementById(i)?.textContent).join('');
    const button = el.tagName === 'INPUT' && /^(submit|button|reset)$/.test(el.type);
    return [el.getAttribute('aria-label'), by, [...(el.labels || [])].map(l => l.textContent).join(''), el.title,
      button && (el.value || el.type), el.type === 'image' && el.alt, el.tagName !== 'SELECT' && el.textContent,
      [...el.querySelectorAll('img[alt],svg title,[aria-label]')].map(n => n.alt || n.textContent || n.getAttribute('aria-label')).join('')
    ].map(name => (name || '').trim()).find(Boolean) || '';
  };

  const root = document.documentElement, wide = root.clientWidth;
  // A desktop browser does not scroll a page that hides its overflow. A phone still pans it.
  const held = wide >= 600 && [root, document.body].some(e => /hidden|clip/.test(getComputedStyle(e).overflowX));
  if (root.scrollWidth > wide + 1 && !held) {
    const past = [...document.body.querySelectorAll('*')].filter(e => shown(e) && e.getBoundingClientRect().right > wide + 1);
    const outer = past.filter(e => !past.includes(e.parentElement)).slice(0, 3);
    add('page scrolls sideways', outer[0] || null, `${root.scrollWidth - wide}px past the screen`);
  }
  if (!document.title.trim()) add('no page title');
  if (!root.lang) add('no lang attribute on html');
  if (!document.querySelector('meta[name=viewport]')) add('no viewport meta tag');
  const h1 = [...document.querySelectorAll('h1')].filter(shown).length;
  if (h1 !== 1) add(`${h1} visible h1 headings`);
  if (!document.querySelector('main,[role=main]')) add('no main landmark');

  for (const img of document.images) {
    if (!img.hasAttribute('alt')) add('image without alt', img, img.currentSrc.slice(-60));
    if (img.complete && img.currentSrc && !img.naturalWidth) add('broken image', img, img.currentSrc.slice(-60));
  }

  let smallTouch = 0;
  for (const el of document.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=tab],[role=checkbox],[role=switch]')) {
    if (!shown(el)) continue;
    if (!label(el)) add('control without a name', el, el.placeholder ? 'a placeholder is not a label' : '');
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    // A box of 1px is a skip link or a hidden native control. It gets its size when it gets focus.
    if (s.display !== 'inline' && r.width > 1 && r.height > 1 && (r.width < 24 || r.height < 24) && !(el.labels && el.labels.length))
      add('target under 24px', el, `${Math.round(r.width)}x${Math.round(r.height)}`);
    else if (wide < 600 && s.display !== 'inline' && r.width > 1 && r.height > 1 && (r.width < 44 || r.height < 44) && !(el.labels && el.labels.length))
      smallTouch++;
  }

  // Broken ARIA ID references leave screen readers with empty labels or descriptions.
  for (const el of document.querySelectorAll('[aria-labelledby],[aria-describedby]')) {
    if (!shown(el)) continue;
    for (const attr of ['aria-labelledby', 'aria-describedby']) {
      const raw = (el.getAttribute(attr) || '').trim();
      if (!raw) continue;
      for (const id of raw.split(/\s+/)) {
        if (id && !document.getElementById(id)) add('broken aria reference', el, `${attr} missing #${id}`);
      }
    }
  }

  const sizes = new Map(), colors = new Set(), fonts = new Set(), radii = new Set(), shadows = new Set();
  let unknown = 0;
  const textInputRe = /^(text|search|email|url|tel|number|password|)$/i;
  for (const el of document.body.querySelectorAll('*')) {
    if (!shown(el)) continue;
    const s = getComputedStyle(el);
    if (s.borderTopLeftRadius !== '0px') radii.add(s.borderTopLeftRadius);
    if (s.boxShadow !== 'none') shadows.add(s.boxShadow);
    const px = parseFloat(s.fontSize);

    // Form controls: text size, mobile iOS zoom threshold, and placeholder contrast.
    const isTextInput = (el.tagName === 'INPUT' && textInputRe.test(el.type || '')) || el.tagName === 'TEXTAREA';
    if (isTextInput) {
      if (px < 12) add('text under 12px', el, `${px}px`);
      else if (wide < 600 && px < 16) add('input under 16px on mobile', el, `${px}px (iOS zooms below 16px)`);
      if (el.placeholder && !el.value && !el.closest('[disabled],[aria-disabled=true],[aria-hidden=true]')) {
        const phColor = getComputedStyle(el, '::placeholder').color;
        const pair = painted(el, phColor);
        if (!pair) unknown++;
        else {
          const [a, b] = pair.map(lum);
          const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
          const large = px >= 24 || (px >= 18.66 && +s.fontWeight >= 700);
          const need = large ? 3 : 4.5;
          if (ratio < need) add('low contrast', el, `placeholder ${ratio.toFixed(2)}:1, needs ${need}`);
        }
      }
    }

    const text = [...el.childNodes].filter(n => n.nodeType === 3 && n.data.trim());
    if (!text.length) continue;
    // Text for screen readers only: a box of 1px, or text moved outside its own box.
    const own = el.getBoundingClientRect(), ink = textBox(el);
    if (own.width <= 1 || own.height <= 1 || ink.right <= own.left || ink.left >= own.right) continue;
    sizes.set(px, (sizes.get(px) || 0) + 1);
    fonts.add(s.fontFamily.split(',')[0].replace(/["']/g, ''));
    colors.add(rgba(s.color).slice(0, 3).join());
    if (px < 12) add('text under 12px', el, `${px}px`);
    if (el.scrollWidth > el.clientWidth + 1 && /hidden|clip/.test(s.overflowX) && el.clientWidth > 1)
      add('text cut off', el, s.textOverflow === 'ellipsis' ? 'ends in an ellipsis' : 'no ellipsis');
    else if (
      el.scrollHeight > el.clientHeight + 3 &&
      /hidden|clip/.test(s.overflowY) &&
      el.clientHeight > 1 &&
      s.display !== 'inline' &&
      (!s.webkitLineClamp || s.webkitLineClamp === 'none')
    )
      add('text cut off', el, 'clipped vertically');
    if (el.closest('[disabled],[aria-disabled=true],[aria-hidden=true]')) continue;
    const pair = painted(el, s.color);
    if (!pair) unknown++;
    else {
      const [a, b] = pair.map(lum);
      const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      const large = px >= 24 || (px >= 18.66 && +s.fontWeight >= 700);
      if (ratio < (large ? 3 : 4.5)) add('low contrast', el, `${ratio.toFixed(2)}:1, needs ${large ? 3 : 4.5}`);
    }
  }

  // Track web fonts that loaded or failed to load.
  const loadedFonts = new Set(), failedFonts = new Set();
  for (const f of document.fonts) {
    const fam = f.family.replace(/["']/g, '');
    if (f.status === 'loaded') loadedFonts.add(fam);
    else if (f.status === 'error') failedFonts.add(fam);
  }
  for (const fam of failedFonts) add('font failed to load', null, fam);

  return {
    faults,
    contrast_unknown: unknown,
    small_touch_targets: smallTouch,
    height: root.scrollHeight,
    cls: +__mp.cls.toFixed(3),
    lcp: Math.round(__mp.lcp),
    system: {
      sizes: [...sizes.keys()].sort((a, b) => a - b),
      fonts: [...fonts],
      loaded_fonts: [...loadedFonts],
      colors: colors.size,
      radii: radii.size,
      shadows: shadows.size,
    },
  };
})()
"""

# A control can show focus on itself, on its wrapper or on the next element (a custom checkbox).
FOCUS_BEFORE = """
(() => { const one = e => { if (!e) return ''; const s = getComputedStyle(e);
    return [s.outlineStyle === 'none' ? '' : s.outlineWidth + s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor, s.color, s.textDecorationLine].join('|'); };
  window.__style = e => [one(e), one(e.parentElement), one(e.nextElementSibling)].join('||');
  document.activeElement?.blur();
  window.__rest = new Map([...document.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]')].map(e => [e, __style(e)])); })()
"""
FOCUS_NOW = """
(async () => { const e = document.activeElement; if (!e || e === document.body) return null;
  await new Promise(r => setTimeout(r, 60));
  return {id: [...__rest.keys()].indexOf(e), same: __rest.get(e) === __style(e),
    where: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + ' "' + (e.innerText || e.getAttribute('aria-label') || e.name || '').trim().slice(0, 40) + '"'}; })()
"""


def start_browser(profile):
    flags = [
        "--headless=new",
        "--remote-debugging-port=0",
        f"--user-data-dir={profile}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--hide-scrollbars",
        "--mute-audio",
        "--disable-background-networking",
        "--force-color-profile=srgb",
    ]
    if hasattr(os, "geteuid") and (os.geteuid() == 0 or os.environ.get("CI")):
        # Chrome cannot start its sandbox as root or in most CI containers.
        flags.append("--no-sandbox")
    process = subprocess.Popen(
        [find_browser(), *flags, "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
    )
    guard = guard_browser(process, profile)
    ready = Path(profile) / "DevToolsActivePort"
    end = time.monotonic() + 20
    while time.monotonic() < end:
        if process.poll() is not None:
            break
        try:
            port = int(ready.read_text().split()[0])
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=5) as reply:
                return process, guard, json.load(reply)["webSocketDebuggerUrl"]
        except (OSError, ValueError, IndexError, KeyError):
            time.sleep(0.05)
    stop_browser(process, guard)
    raise LookError("The browser did not start in 20 s.")


def kill_tree(pid):
    if os.name == "nt":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(pid)], capture_output=True)
    else:
        with contextlib.suppress(ProcessLookupError):
            os.kill(pid, signal.SIGTERM)
            time.sleep(0.3)
            os.kill(pid, signal.SIGKILL)


# Waits for a word on a pipe. If the pipe closes without it, this program was killed, so the browser must go too.
GUARD = """
import os, shutil, signal, subprocess, sys, time
if not sys.stdin.read():
    if os.name == "nt":
        subprocess.run(["taskkill", "/T", "/F", "/PID", sys.argv[1]], capture_output=True)
    else:
        os.kill(int(sys.argv[1]), signal.SIGTERM)
    time.sleep(1)
    shutil.rmtree(sys.argv[2], ignore_errors=True)
"""


def guard_browser(process, profile):
    return subprocess.Popen(
        [sys.executable, "-c", GUARD, str(process.pid), str(profile)],
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        # A signal that ends this program must not end the guard as well.
        start_new_session=os.name != "nt",
    )


def stop_browser(process, guard):
    try:
        process.wait(timeout=2)
    except subprocess.TimeoutExpired:
        kill_tree(process.pid)
        with contextlib.suppress(subprocess.TimeoutExpired):
            process.wait(timeout=5)
    with contextlib.suppress(OSError, ValueError):
        guard.communicate(b"done")


@contextlib.contextmanager
def fresh_page(browser, address, enable_a11y=False):
    """Open a page with its own storage, so that one capture cannot change the next."""
    context = browser.call("Target.createBrowserContext")["browserContextId"]
    target = browser.call("Target.createTarget", url="about:blank", browserContextId=context)["targetId"]
    page = Page(f"{address.rsplit('/devtools/', 1)[0]}/devtools/page/{target}")
    try:
        domains = ("Page", "Runtime", "Network", "Accessibility") if enable_a11y else ("Page", "Runtime", "Network")
        for domain in domains:
            page.call(domain + ".enable")
        page.call("Page.addScriptToEvaluateOnNewDocument", source=OBSERVE)
        yield page
    finally:
        with contextlib.suppress(OSError):
            page.socket.sock.close()
        with contextlib.suppress(LookError, OSError):
            browser.call("Target.disposeBrowserContext", browserContextId=context)


def viewport_height(width):
    return 844 if width < 600 else 900


def navigate_and_wait(page, url, timeout):
    try:
        result = page.call("Page.navigate", timeout=max(timeout, 30), url=url)
    except NoAnswer:
        raise LookError(f"{url} sent nothing in {max(timeout, 30)} s. Use --timeout for a slow server.") from None
    if result.get("errorText"):
        raise LookError(f"Cannot open {url}: {result['errorText']}. Is the server running?")
    end, loaded = time.monotonic() + timeout, False
    # A page is ready when it has loaded and the network has been quiet for half a second.
    # Some pages never go quiet, for example when they poll. They get 3 s after the load.
    while time.monotonic() < end:
        if not loaded and any(e.get("method") == "Page.loadEventFired" for e in page.events):
            loaded, end = True, min(end, time.monotonic() + 3)
        if not page.listen(0.5) and loaded:
            break
    page.js("Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 2000))]).then(() => 1)")
    return [] if loaded else [f"the page did not finish loading in {timeout} s"]


def visit(page, url, width, scheme, args, run_after=True):
    """Open the page and wait until it is ready. Return what kept it from getting ready."""
    page.call(
        "Emulation.setDeviceMetricsOverride",
        width=width,
        height=viewport_height(width),
        deviceScaleFactor=1,
        mobile=width < 600,
    )
    page.call(
        "Emulation.setEmulatedMedia",
        features=[
            {"name": "prefers-color-scheme", "value": scheme},
            {"name": "prefers-reduced-motion", "value": "reduce" if args.reduced_motion else "no-preference"},
        ],
    )
    late = navigate_and_wait(page, url, args.timeout)
    if run_after and args.after:
        page.js(f"(async () => {{ {args.after} }})()")
    time.sleep(args.wait / 1000)
    page.js(SETTLE)
    return late


def messages(events):
    """Return what the console and the network reported, once each."""
    found, urls = [], {}
    for event in events:
        method, p = event.get("method"), event.get("params", {})
        if method == "Network.requestWillBeSent":
            urls[p["requestId"]] = p["request"]["url"]
        elif method == "Page.javascriptDialogOpening":
            found.append(f"{p['type']} box opened and was cancelled: {p['message'][:120]}")
        elif method == "Runtime.exceptionThrown":
            d = p["exceptionDetails"]
            found.append("uncaught error: " + (d.get("exception", {}).get("description") or d["text"]).splitlines()[0])
        elif method == "Runtime.consoleAPICalled" and p["type"] in ("error", "warning"):
            text = " ".join(str(a.get("value", a.get("description", ""))) for a in p["args"])
            found.append(f"console {p['type']}: {text[:200]}")
        elif (
            method == "Network.responseReceived"
            and p["response"]["status"] >= 400
            and not p["response"]["url"].endswith("/favicon.ico")
        ):
            found.append(f"HTTP {p['response']['status']}: {p['response']['url'][:160]}")
        elif method == "Network.loadingFailed" and not p.get("canceled"):
            found.append(f"request failed: {p.get('errorText')} {urls.get(p['requestId'], '')[:160]}")
    return list(dict.fromkeys(found))


def capture(page, path, clip_height):
    width = page.js("document.documentElement.clientWidth")
    shot = page.call(
        "Page.captureScreenshot",
        timeout=60,
        format="png",
        captureBeyondViewport=True,
        clip={"x": 0, "y": 0, "width": width, "height": clip_height, "scale": 1},
    )
    path.write_bytes(base64.b64decode(shot["data"]))


def tab_through(page, limit=40):
    page.js(FOCUS_BEFORE)
    hidden, seen, last = [], set(), None
    for _ in range(limit):
        for kind in ("rawKeyDown", "keyUp"):
            page.call("Input.dispatchKeyEvent", type=kind, key="Tab", code="Tab", windowsVirtualKeyCode=9)
        now = page.js(FOCUS_NOW)
        if now and now["id"] == last:
            continue  # A date field has several stops inside one control.
        if not now or now["id"] in seen:
            break
        last = now["id"]
        seen.add(now["id"])
        if now["same"]:
            hidden.append({"kind": "focus not visible", "where": now["where"], "note": ""})
    return hidden, len(seen)


def read_a11y(page):
    """Extract a compact list of meaningful nodes from the browser accessibility tree."""
    tree = page.call("Accessibility.getFullAXTree", timeout=20).get("nodes", [])
    items = []
    for node in tree:
        if node.get("ignored"):
            continue
        role = (node.get("role") or {}).get("value", "")
        if role not in A11Y_ROLES:
            continue
        name = ((node.get("name") or {}).get("value") or "").strip().replace("\n", " ")[:80]
        entry = {"role": role, "name": name}
        for prop in node.get("properties") or []:
            pname = prop.get("name")
            pval = (prop.get("value") or {}).get("value")
            if pname == "level" and pval:
                entry["level"] = pval
            elif pname == "invalid" and pval and pval != "false":
                entry["invalid"] = pval
            elif pname == "disabled" and pval:
                entry["disabled"] = True
        items.append(entry)
    return items


def should_tab(width, scheme, widths, schemes):
    if width == max(widths):
        return True
    if width == min(widths) and width < 600 and width != max(widths) and scheme == schemes[0]:
        return True
    return False


def wait_for_selector(page, selector, timeout):
    sel_json = json.dumps(selector)
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        found = page.js(f"Boolean(document.querySelector({sel_json}))")
        if found:
            return
        time.sleep(0.1)
    raise LookError(f"Element did not appear in {timeout} s: {selector}")


def perform_step(page, step, base_url, args):
    if "goto" in step:
        dest = urllib.parse.urljoin(base_url, step["goto"])
        late = navigate_and_wait(page, dest, args.timeout)
        page.js(SETTLE)
        return late
    if "click" in step:
        sel = step["click"]
        wait_for_selector(page, sel, args.timeout)
        page.js(
            f"(() => {{ const el = document.querySelector({json.dumps(sel)}); "
            "el.scrollIntoView({block: 'center'}); el.click(); })()"
        )
        page.js(SETTLE)
        return []
    if "fill" in step:
        sel = step["fill"]
        val = str(step.get("value", ""))
        wait_for_selector(page, sel, args.timeout)
        page.js(
            f"(() => {{ const el = document.querySelector({json.dumps(sel)}); "
            "const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; "
            "const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set; "
            f"if (setter) setter.call(el, {json.dumps(val)}); else el.value = {json.dumps(val)}; "
            "el.dispatchEvent(new Event('input', {bubbles: true})); "
            "el.dispatchEvent(new Event('change', {bubbles: true})); })()"
        )
        page.js(SETTLE)
        return []
    if "press" in step:
        key_name = step["press"]
        key, code, vk = VALID_KEYS[key_name]
        for kind in ("rawKeyDown", "keyUp"):
            page.call("Input.dispatchKeyEvent", type=kind, key=key, code=code, windowsVirtualKeyCode=vk)
        page.js(SETTLE)
        return []
    if "wait" in step:
        time.sleep(max(0, float(step["wait"])) / 1000.0)
        page.js(SETTLE)
        return []
    if "wait_for" in step:
        wait_for_selector(page, step["wait_for"], args.timeout)
        page.js(SETTLE)
        return []
    if "eval" in step:
        page.js(f"(async () => {{ {step['eval']} }})()")
        page.js(SETTLE)
        return []
    return []


def load_steps(spec):
    if not spec:
        return None
    text = spec
    if spec.startswith("@"):
        path = Path(spec[1:])
        if not path.is_file():
            raise LookError(f"Steps file not found: {path}")
        text = path.read_text(encoding="utf-8")
    elif not spec.lstrip().startswith("[") and Path(spec).is_file():
        text = Path(spec).read_text(encoding="utf-8")
    try:
        steps = json.loads(text)
    except ValueError as exc:
        raise LookError(f"--steps must be valid JSON: {exc}") from None
    if not isinstance(steps, list) or not steps:
        raise LookError("--steps must be a non-empty JSON list of step objects.")
    allowed = {"snap", "goto", "click", "fill", "press", "wait", "wait_for", "eval"}
    snap_count = 0
    for idx, step in enumerate(steps):
        if not isinstance(step, dict):
            raise LookError(f"Step {idx + 1} must be a JSON object.")
        keys = set(step) & allowed
        if len(keys) != 1:
            raise LookError(f"Step {idx + 1} needs one action from {sorted(allowed)}, got {sorted(step)}.")
        action = next(iter(keys))
        if action == "snap":
            if not isinstance(step["snap"], str) or not re.fullmatch(r"[\w.-]+", step["snap"]):
                raise LookError(f"Step {idx + 1}: snap name accepts letters, digits, dots, _ and -.")
            snap_count += 1
        elif action == "press":
            if step["press"] not in VALID_KEYS:
                raise LookError(f"Step {idx + 1}: unsupported key {step['press']!r}. Use one of {sorted(VALID_KEYS)}.")
        elif action == "wait":
            if isinstance(step["wait"], bool) or not isinstance(step["wait"], (int, float)) or step["wait"] < 0:
                raise LookError(f"Step {idx + 1}: wait must be milliseconds >= 0.")
        elif action == "fill":
            if not isinstance(step["fill"], str) or "value" not in step:
                raise LookError(f'Step {idx + 1}: fill needs "fill" (selector) and "value".')
        elif not isinstance(step[action], str):
            raise LookError(f"Step {idx + 1}: {action} must be a string.")
    if snap_count == 0:
        raise LookError('--steps needs at least one {"snap": "name"} step.')
    return steps


def load_after(spec):
    if not spec or not spec.startswith("@"):
        return spec
    path = Path(spec[1:])
    if not path.is_file():
        raise LookError(f"--after file not found: {path}")
    return path.read_text(encoding="utf-8")


def show(faults):
    groups = {}
    for fault in faults:
        groups.setdefault(fault["kind"], []).append(fault)
    for kind, items in groups.items():
        print(f"  {kind}" + (f"  x{len(items)}" if len(items) > 1 else ""))
        for item in items[:4]:
            if item["where"] or item["note"]:
                print(f"      {item['where']}  {item['note']}".rstrip())
        if len(items) > 4:
            print(f"      and {len(items) - 4} more")


def record_snapshot(page, out, prefix, width, scheme, args, late, event_start, seen, report, pictures):
    data = page.js(MEASURE)
    vp_h = viewport_height(width)
    path = out / f"{prefix}-{width}-{scheme}.png"
    clip_h = vp_h if args.viewport else min(data["height"], MAX_HEIGHT)
    capture(page, path, clip_h)
    fold_path = None
    if not args.viewport and data["height"] > vp_h * 1.4:
        fold_path = out / f"{prefix}-{width}-{scheme}-fold.png"
        capture(page, fold_path, vp_h)
    if should_tab(width, scheme, args.widths, {"both": ["light", "dark"]}.get(args.scheme, [args.scheme])):
        hidden, stops = tab_through(page)
        data["faults"] += hidden
        data["tab_stops"] = stops
    if args.a11y:
        data["a11y"] = read_a11y(page)
    data["messages"] = late + messages(page.events[event_start:])
    entry = {"width": width, "scheme": scheme, "state": prefix, "snap": prefix[len(args.name) + 1 :], "image": str(path), **data}
    if fold_path:
        entry["fold_image"] = str(fold_path)
    pictures[(prefix, width, scheme)] = path.read_bytes()
    report.append(entry)
    s = data["system"]
    print(
        f"\n{path}\n  {width}x{data['height']}  LCP {data['lcp']} ms  CLS {data['cls']}  "
        f"{len(s['fonts'])} fonts, {len(s['sizes'])} sizes, {s['colors']} text colours, "
        f"{s['radii']} radii, {s['shadows']} shadows"
    )
    if fold_path:
        print(f"  fold: {fold_path} ({width}x{vp_h})")
    if not args.viewport and data["height"] > MAX_HEIGHT:
        print(f"  The image ends at {MAX_HEIGHT} px. The page is {data['height']} px high.")
    if data["contrast_unknown"]:
        print(
            f"  Contrast not measured for {data['contrast_unknown']} texts on an image, a gradient or "
            "a filter. Judge them in the image."
        )
    if data.get("small_touch_targets"):
        n = data["small_touch_targets"]
        print(f"  note: {n} mobile control(s) between 24px and 43px (44px is safer for touch)")
    if args.a11y:
        for node in data["a11y"][:35]:
            lvl = f" L{node['level']}" if node.get("level") else ""
            inv = f" invalid={node['invalid']}" if node.get("invalid") else ""
            dis = " disabled" if node.get("disabled") else ""
            name_text = f' "{node["name"]}"' if node["name"] else ""
            print(f"  a11y: {node['role']}{lvl}{name_text}{inv}{dis}")
        if len(data["a11y"]) > 35:
            print(f"  a11y: and {len(data['a11y']) - 35} more nodes in JSON report")
    # A fault can appear in every capture. Print it once, where it first appears.
    keys = [(f["kind"], f["where"]) for f in data["faults"]]
    new = [f for f, key in zip(data["faults"], keys) if key not in seen]
    fresh = [m for m in data["messages"] if m not in seen]
    show(new)
    for message in fresh[:8]:
        print("  " + message)
    repeated = len(keys) + len(data["messages"]) - len(new) - len(fresh)
    if repeated:
        print(f"  {repeated} faults repeated from an earlier capture")
    seen.update(keys, data["messages"])


def resolve_target(target, serve_dir):
    if serve_dir is not None:
        folder = Path(serve_dir)
        if not folder.is_dir():
            raise LookError(f"--serve folder not found: {serve_dir}")
        rel = target or ""
        if rel.startswith(("?", "/")):
            rel = rel.lstrip("/")
        return folder, rel
    if "://" not in target and not target.startswith("about:"):
        path = Path(target)
        if path.is_dir():
            return path, ""
        if path.is_file():
            return None, path.resolve().as_uri()
        if target.split("/")[0].split(":")[0] in ("localhost", "127.0.0.1"):
            return None, "http://" + target
        raise LookError(f"{target} is not a file or a URL.")
    return None, target


def run(args):
    if not re.fullmatch(r"[\w.-]+", args.name):
        raise LookError("--name accepts letters, digits, dots, _ and -.")
    args.after = load_after(args.after)
    steps = load_steps(args.steps)
    folder, target_url = resolve_target(args.target, args.serve)
    out = Path(args.out) if args.out else HOME / "state" / "look"
    out.mkdir(parents=True, exist_ok=True)
    schemes = {"both": ["light", "dark"]}.get(args.scheme, [args.scheme])
    report, pictures, seen = [], {}, set()
    profile = tempfile.mkdtemp(prefix="mp-look-")
    process = guard = browser = None
    with contextlib.ExitStack() as stack:
        if folder is not None:
            base = stack.enter_context(serve_folder(folder))
            url = urllib.parse.urljoin(base + "/", target_url)
        else:
            url = target_url
        try:
            process, guard, address = start_browser(profile)
            browser = Page(address)
            for width in args.widths:
                for scheme in schemes:
                    with fresh_page(browser, address, enable_a11y=args.a11y) as page:
                        if steps:
                            late = visit(page, url, width, scheme, args, run_after=True)
                            event_start = 0
                            for step in steps:
                                if "snap" in step:
                                    prefix = f"{args.name}-{step['snap']}"
                                    record_snapshot(
                                        page, out, prefix, width, scheme, args, late, event_start, seen, report, pictures
                                    )
                                    late = []
                                    event_start = len(page.events)
                                else:
                                    late += perform_step(page, step, url, args)
                        else:
                            late = visit(page, url, width, scheme, args, run_after=True)
                            record_snapshot(page, out, args.name, width, scheme, args, late, 0, seen, report, pictures)
        finally:
            if browser is not None:
                with contextlib.suppress(LookError, OSError):
                    browser.call("Browser.close", timeout=3)
                with contextlib.suppress(OSError):
                    browser.socket.sock.close()
            if process is not None:
                stop_browser(process, guard)
            shutil.rmtree(profile, ignore_errors=True)
    prefixes = list(dict.fromkeys(k[0] for k in pictures))
    if len(schemes) == 2 and all(
        pictures[(p, w, "light")] == pictures[(p, w, "dark")] for p in prefixes for w in args.widths
    ):
        print("\nLight and dark look identical. The page has no dark theme.")
    (out / f"{args.name}.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(
        f"\n{len(seen)} faults measured. Now open the images. Judge hierarchy, rhythm and character with your own eyes."
    )
    return int(bool(args.strict and seen))


def main(argv=None):
    parser = argparse.ArgumentParser(
        prog="mp.py look", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("target", help="a URL, an HTML file, a folder, or a path relative to --serve")
    parser.add_argument("--widths", type=int, nargs="+", default=[390, 820, 1440])
    parser.add_argument("--scheme", choices=["light", "dark", "both"], default="both")
    parser.add_argument("--name", default="page", help="prefix for the image files")
    parser.add_argument("--serve", help="serve this local folder on 127.0.0.1 for fetch and ES modules")
    parser.add_argument("--after", help="JavaScript to run first, or @path/to/file.js")
    parser.add_argument("--steps", help="JSON list (or file path) of actions and snaps in one session")
    parser.add_argument("--viewport", action="store_true", help="capture only the initial viewport height")
    parser.add_argument("--a11y", action="store_true", help="read and print the browser accessibility tree")
    parser.add_argument("--wait", type=int, default=400, help="milliseconds to wait before the capture")
    parser.add_argument("--reduced-motion", action="store_true")
    parser.add_argument("--timeout", type=int, default=10, help="seconds to wait for each load")
    parser.add_argument("--out", help="folder for images (default .masterpiece/state/look)")
    parser.add_argument("--strict", action="store_true", help="exit 1 if any fault is measured")
    try:
        return run(parser.parse_args(argv))
    except LookError as exc:
        print(exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
