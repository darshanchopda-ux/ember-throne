// Unified input: mouse steering + keyboard on desktop, virtual stick + buttons on touch, and gamepads.
// Produces one small state object the game reads each frame.
export class Input {
  constructor(canvas, touchRoot) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mouse = { x: 0, y: 0, active: false, left: false, right: false };
    this.state = { steerX: 0, steerY: 0, fire: false, boost: false, fireball: false, dodge: 0, pause: false };
    this.edges = { fireball: false, dodge: 0, pause: false };
    this.padMenu = {};
    this.touch = { stickId: null, ox: 0, oy: 0, x: 0, y: 0, fire: false, boost: false };
    this.invertY = false;
    this.mouseSteer = true;
    this.isTouch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    this.enabled = false;

    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.left = this.mouse.right = false; });
    canvas.addEventListener('mousemove', (e) => { this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.active = true; });
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.mouse.left = true;
      if (e.button === 2) { this.mouse.right = true; this.edges.fireball = true; }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('mouseleave', () => { this.mouse.active = false; });
    this.buildTouch(touchRoot);
  }

  onKey(e, down) {
    const k = e.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k) && this.enabled) e.preventDefault();
    if (down && !this.keys.has(k)) {
      if (k === 'f' || k === 'k' || k === 'e') this.edges.fireball = true;
      if (k === ' ') this.edges.dodge = this.lastTurn || 1;
      if (k === 'q') this.edges.dodge = -1;
      if (k === 'escape' || k === 'p') this.edges.pause = true;
    }
    if (down) this.keys.add(k); else this.keys.delete(k);
  }

  buildTouch(root) {
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'touch-controls';
    el.innerHTML = `
      <div class="stick-zone" aria-hidden="true"><div class="stick-base"><div class="stick-knob"></div></div></div>
      <div class="touch-buttons">
        <button class="tbtn fire" aria-label="Breathe fire (hold)">FIRE</button>
        <button class="tbtn fireball" aria-label="Fireball">BLAST</button>
        <button class="tbtn boost" aria-label="Boost (hold)">BOOST</button>
        <button class="tbtn dodge" aria-label="Dodge roll">ROLL</button>
      </div>`;
    root.appendChild(el);
    this.touchEl = el;
    const zone = el.querySelector('.stick-zone');
    const base = el.querySelector('.stick-base');
    const knob = el.querySelector('.stick-knob');
    this.stickBase = base;
    this.stickKnob = knob;
    const R = 60;
    zone.addEventListener('pointerdown', (e) => {
      this.touch.stickId = e.pointerId;
      this.touch.ox = e.clientX; this.touch.oy = e.clientY; this.touch.x = e.clientX; this.touch.y = e.clientY;
      base.style.left = `${e.clientX}px`; base.style.top = `${e.clientY}px`;
      base.classList.add('on');
      zone.setPointerCapture(e.pointerId);
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.touch.stickId) return;
      this.touch.x = e.clientX; this.touch.y = e.clientY;
      let dx = this.touch.x - this.touch.ox, dy = this.touch.y - this.touch.oy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
    });
    const end = (e) => {
      if (e.pointerId !== this.touch.stickId) return;
      this.touch.stickId = null;
      knob.style.transform = 'translate(0px, 0px)';
      base.classList.remove('on');
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
    const hold = (sel, key) => {
      const b = el.querySelector(sel);
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); this.touch[key] = true; b.classList.add('down'); });
      const up = () => { this.touch[key] = false; b.classList.remove('down'); };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('pointerleave', up);
    };
    hold('.fire', 'fire');
    hold('.boost', 'boost');
    el.querySelector('.fireball').addEventListener('pointerdown', (e) => { e.preventDefault(); this.edges.fireball = true; });
    el.querySelector('.dodge').addEventListener('pointerdown', (e) => { e.preventDefault(); this.edges.dodge = this.lastTurn || 1; });
  }

  showTouch(on) {
    const visible = on && this.isTouch;
    if (this.touchEl) this.touchEl.classList.toggle('visible', visible);
    document.body.classList.toggle('touch-on', visible);
  }

  clearEdges() {
    this.edges.fireball = false;
    this.edges.dodge = 0;
    this.edges.pause = false;
  }

  /** Gamepad in menus and story screens: returns 'confirm' (A) or 'start' (Start) on the press, else null. */
  pollMenuPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads && Array.from(pads).find((p) => p && p.connected);
    if (!pad) return null;
    const a = !!(pad.buttons[0] && pad.buttons[0].pressed);
    const st = !!(pad.buttons[9] && pad.buttons[9].pressed);
    let out = null;
    if (a && !this.padMenu.a) out = 'confirm';
    if (st && !this.padMenu.st) out = 'start';
    this.padMenu.a = a;
    this.padMenu.st = st;
    // the same press must not also fire a fireball or pause once play resumes
    this.padFb = this.padFb || a;
    this.padPs = st;
    return out;
  }

  update() {
    const s = this.state;
    const k = this.keys;
    let x = 0, y = 0;
    if (k.has('a') || k.has('arrowleft')) x -= 1;
    if (k.has('d') || k.has('arrowright')) x += 1;
    if (k.has('w') || k.has('arrowup')) y += 1;
    if (k.has('s') || k.has('arrowdown')) y -= 1;
    const keyboard = x !== 0 || y !== 0;

    if (!keyboard && this.touch.stickId !== null) {
      const dx = (this.touch.x - this.touch.ox) / 60, dy = (this.touch.y - this.touch.oy) / 60;
      x = clamp(dx, -1, 1);
      y = clamp(-dy, -1, 1);
    } else if (!keyboard && this.mouseSteer && this.mouse.active && !this.isTouch) {
      // the mouse is a virtual stick centred on the screen
      const nx = (this.mouse.x - window.innerWidth / 2) / (window.innerWidth / 2);
      const ny = (this.mouse.y - window.innerHeight / 2) / (window.innerHeight / 2);
      x = deadzone(nx * 1.5, 0.08);
      y = deadzone(-ny * 1.6, 0.08);
    }
    // gamepad (first connected)
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads && Array.from(pads).find((p) => p && p.connected);
    let padFire = false, padBoost = false;
    if (pad) {
      const gx = deadzone(pad.axes[0] || 0, 0.15), gy = deadzone(pad.axes[1] || 0, 0.15);
      if (gx || gy) { x = gx; y = -gy; }
      padFire = !!(pad.buttons[7] && pad.buttons[7].pressed) || !!(pad.buttons[0] && pad.buttons[0].pressed);
      padBoost = !!(pad.buttons[6] && pad.buttons[6].pressed) || !!(pad.buttons[4] && pad.buttons[4].pressed);
      const fb = !!(pad.buttons[2] && pad.buttons[2].pressed) || !!(pad.buttons[5] && pad.buttons[5].pressed);
      if (fb && !this.padFb) this.edges.fireball = true;
      this.padFb = fb;
      const dg = !!(pad.buttons[1] && pad.buttons[1].pressed);
      if (dg && !this.padDg) this.edges.dodge = this.lastTurn || 1;
      this.padDg = dg;
      const ps = !!(pad.buttons[9] && pad.buttons[9].pressed);
      if (ps && !this.padPs) this.edges.pause = true;
      this.padPs = ps;
    }

    s.steerX = clamp(x, -1, 1);
    s.steerY = clamp(this.invertY ? -y : y, -1, 1);
    if (Math.abs(s.steerX) > 0.2) this.lastTurn = Math.sign(s.steerX);
    s.fire = this.mouse.left || k.has('j') || k.has('control') || this.touch.fire || padFire;
    s.boost = k.has('shift') || this.touch.boost || padBoost;
    s.fireball = this.edges.fireball;
    s.dodge = this.edges.dodge;
    s.pause = this.edges.pause;
    this.edges.fireball = false;
    this.edges.dodge = 0;
    this.edges.pause = false;
    return s;
  }
}

function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
function deadzone(v, d) {
  if (Math.abs(v) < d) return 0;
  return Math.sign(v) * Math.min(1, (Math.abs(v) - d) / (1 - d));
}
