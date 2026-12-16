// In-flight HUD: DOM for text and meters, a 2D canvas for the reticle, lock bracket and enemy markers.
import * as THREE from 'three';
import { speedBonus } from '../game/rules.js';

const tmp = new THREE.Vector3();

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c2 4 7 6 7 12a7 7 0 0 1-14 0c0-3 2-5 3-8 1 2 2 3 3 3 0-3 0-5 1-7z"/></svg>';

export class Hud {
  constructor(root) {
    this.root = el('div', 'hud');
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="hud-tl">
        <div class="lives" role="img" aria-label="Lives"></div>
        <div class="bar hp" aria-label="Health"><i></i></div>
        <div class="bar flame" aria-label="Flame"><i></i><span>FLAME</span></div>
        <div class="bar boost" aria-label="Boost"><i></i><span>BOOST</span></div>
      </div>
      <div class="hud-tc">
        <div class="act-label"></div>
        <div class="wave-label"></div>
        <div class="boss" hidden><div class="boss-name"></div><div class="bar bosshp"><i></i></div></div>
      </div>
      <div class="hud-tr">
        <div class="score" aria-live="off">0</div>
        <div class="combo" hidden></div>
        <div class="timer" title="Act time; the speed bonus shrinks as it runs"><span class="t-clock">0:00</span> <span class="t-bonus"></span></div>
        <div class="hud-buttons">
          <button class="hbtn ai" aria-label="How the AI works" title="How the AI works (T)">AI</button>
          <button class="hbtn sound" aria-label="Sound" title="Sound (M)">&#9835;</button>
          <button class="hbtn pause" aria-label="Pause" title="Pause (Esc)">II</button>
        </div>
      </div>
      <div class="warn" role="status"></div>
      <div class="callout" role="status"></div>
      <div class="cine-bar top" aria-hidden="true"></div><div class="cine-bar bottom" aria-hidden="true"></div>
      <div class="boss-card" role="status"><div class="bc-name"></div><div class="bc-title"></div></div>
      <div class="subtitle" aria-live="polite" hidden><div class="portrait"></div><div><b class="who"></b><p class="line"></p></div></div>
      <div class="hint" hidden></div>
      <div class="vignette"></div>
      <div class="points-pop"></div>`;
    root.appendChild(this.root);
    this.canvas = el('canvas', 'hud-canvas');
    root.appendChild(this.canvas);
    this.ctx2d = this.canvas.getContext('2d');
    this.q = (s) => this.root.querySelector(s);
    this.lives = this.q('.lives');
    this.hp = this.q('.hp i');
    this.flame = this.q('.flame i');
    this.boost = this.q('.boost i');
    this.flameBar = this.q('.flame');
    this.score = this.q('.score');
    this.combo = this.q('.combo');
    this.clock = this.q('.t-clock');
    this.bonusEl = this.q('.t-bonus');
    this.actLabel = this.q('.act-label');
    this.waveLabel = this.q('.wave-label');
    this.bossBox = this.q('.boss');
    this.bossName = this.q('.boss-name');
    this.bossHp = this.q('.bosshp i');
    this.warnEl = this.q('.warn');
    this.calloutEl = this.q('.callout');
    this.bossCard = this.q('.boss-card');
    this.sub = this.q('.subtitle');
    this.hintEl = this.q('.hint');
    this.vignette = this.q('.vignette');
    this.pop = this.q('.points-pop');
    this.subQueue = [];
    this.subTimer = 0;
    this.calloutTimer = 0;
    this.shownLives = -1;
    this.displayScore = 0;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  on(name, fn) { this.q(`.hbtn.${name}`).addEventListener('click', fn); }

  show(on) { this.root.hidden = !on; this.canvas.hidden = !on; }

  /** A new run: no score rolling down from the last one, no stale subtitles or callouts. */
  resetRun() {
    this.displayScore = 0;
    this.subQueue = [];
    this.subTimer = 0;
    this.calloutTimer = 0;
    this.shownLives = -1;
    if (this.calloutEl) this.calloutEl.textContent = '';
    if (this.sub) this.sub.hidden = true;
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = window.innerWidth * dpr;
    this.canvas.height = window.innerHeight * dpr;
    this.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  setAct(text, wave) { this.actLabel.textContent = text; this.waveLabel.textContent = wave; }

  setBoss(boss) {
    this.bossBox.hidden = !boss;
    if (boss) this.bossName.textContent = boss.title ? `${boss.name}, ${boss.title}` : boss.name;
  }

  hint(text) {
    this.hintEl.hidden = !text;
    if (text) this.hintEl.textContent = text;
  }

  /** Boss entrance: letterbox bars and the boss's name; the rest of the HUD steps back. */
  cinematic(on, name = '', title = '') {
    this.root.classList.toggle('cine', on);
    document.body.classList.toggle('cine', on); // the reticle canvas and touch buttons live outside the HUD root
    if (on) {
      this.bossCard.querySelector('.bc-name').textContent = name;
      this.bossCard.querySelector('.bc-title').textContent = title;
    }
  }

  callout(text, ms = 1800) {
    this.calloutEl.textContent = text;
    this.calloutEl.classList.add('on');
    this.calloutTimer = ms / 1000;
  }

  /** Queue a line of dialogue: { who, text, color, kind: 'taunt'|'ally'|'narrator' } */
  say(line) {
    this.subQueue.push(line);
    if (this.subQueue.length > 3) this.subQueue.shift();
  }

  popPoints(points, mult) {
    const p = el('span', 'pp', `+${points}${mult > 1 ? ` <em>x${mult}</em>` : ''}`);
    this.pop.appendChild(p);
    setTimeout(() => p.remove(), 1100);
  }

  hurt(amount) {
    this.vignette.style.opacity = String(Math.min(0.9, 0.25 + amount / 30));
    clearTimeout(this.vigT);
    this.vigT = setTimeout(() => { this.vignette.style.opacity = '0'; }, 220);
  }

  update(dt, { run, player, boss, camera, enemies, target, warn, actTime }) {
    // lives
    if (run.lives !== this.shownLives) {
      this.lives.innerHTML = '';
      for (let i = 0; i < Math.max(3, run.lives); i++) { // extra lives from power-ups add hearts
        const s = el('span', i < run.lives ? 'life' : 'life lost', HEART);
        this.lives.appendChild(s);
      }
      this.lives.setAttribute('aria-label', `Lives: ${run.lives}`);
      this.shownLives = run.lives;
    }
    this.hp.style.width = `${Math.max(0, player.hp)}%`;
    this.hp.parentElement.classList.toggle('low', player.hp < 30);
    this.flame.style.width = `${player.flame * 100}%`;
    this.flameBar.classList.toggle('locked', player.flameLocked);
    this.boost.style.width = `${player.boost * 100}%`;
    // rolling score
    this.displayScore += (run.score - this.displayScore) * Math.min(1, dt * 8);
    if (Math.abs(run.score - this.displayScore) < 1) this.displayScore = run.score;
    this.score.textContent = Math.round(this.displayScore).toLocaleString('en-US');
    const c = run.combo;
    this.combo.hidden = c.mult <= 1;
    if (c.mult > 1) this.combo.textContent = `x${c.mult} combo`;
    if (actTime !== undefined) {
      const t = Math.max(0, actTime);
      this.clock.textContent = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
      const bonus = speedBonus(t);
      this.bonusEl.textContent = bonus > 0 ? `speed +${bonus.toLocaleString('en-US')}` : 'no speed bonus';
      this.bonusEl.classList.toggle('gone', bonus <= 0);
    }
    if (boss) this.bossHp.style.width = `${Math.max(0, boss.hp / boss.maxHp) * 100}%`;
    this.warnEl.textContent = warn || '';
    if (this.calloutTimer > 0) {
      this.calloutTimer -= dt;
      if (this.calloutTimer <= 0) this.calloutEl.classList.remove('on');
    }
    // subtitles
    this.subTimer -= dt;
    if (this.subTimer <= 0) {
      const next = this.subQueue.shift();
      if (next) {
        this.sub.hidden = false;
        this.sub.className = `subtitle ${next.kind || ''}`;
        this.q('.who').textContent = next.who;
        this.q('.line').textContent = next.text;
        const por = this.q('.portrait');
        por.textContent = (next.who || '?').replace(/^(the|lord|lady|ser)\s+/i, '').charAt(0).toUpperCase();
        por.style.background = next.color || '#5a1a1a';
        this.subTimer = Math.min(7, 2.4 + next.text.length / 18);
      } else if (this.subTimer < -0.2) {
        this.sub.hidden = true;
      }
    }
    this.drawOverlay(camera, enemies, target, player);
  }

  drawOverlay(camera, enemies, target, player) {
    const g = this.ctx2d;
    const w = window.innerWidth, h = window.innerHeight;
    g.clearRect(0, 0, w, h);
    if (!player.alive) return;
    // reticle where the fire goes
    tmp.copy(player.pos).addScaledVector(player.forward, 60).project(camera);
    const rx = (tmp.x * 0.5 + 0.5) * w, ry = (-tmp.y * 0.5 + 0.5) * h;
    g.strokeStyle = 'rgba(255,220,170,0.85)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(rx, ry, 11, 0, Math.PI * 2);
    g.moveTo(rx - 20, ry); g.lineTo(rx - 14, ry);
    g.moveTo(rx + 14, ry); g.lineTo(rx + 20, ry);
    g.moveTo(rx, ry - 20); g.lineTo(rx, ry - 14);
    g.stroke();
    // enemies: markers on screen, arrows at the edge when off screen
    for (const e of enemies) {
      if (!e.alive) continue;
      tmp.copy(e.pos).project(camera);
      const behind = tmp.z > 1;
      let x = (tmp.x * 0.5 + 0.5) * w, y = (-tmp.y * 0.5 + 0.5) * h;
      const onScreen = !behind && x > 0 && x < w && y > 0 && y < h;
      const color = e.kind === 'boss' ? '255,80,60' : e.kind === 'airship' || e.kind === 'tower' ? '255,190,90' : '255,120,100';
      if (onScreen) {
        if (e.hp < e.maxHp && e.kind !== 'boss') {
          const bw = e.kind === 'airship' ? 46 : 28;
          g.fillStyle = 'rgba(0,0,0,0.5)';
          g.fillRect(x - bw / 2, y - 22, bw, 4);
          g.fillStyle = `rgba(${color},0.95)`;
          g.fillRect(x - bw / 2, y - 22, bw * Math.max(0, e.hp / e.maxHp), 4);
        }
        g.fillStyle = `rgba(${color},0.75)`;
        g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 5, y); g.lineTo(x, y + 6); g.lineTo(x - 5, y); g.closePath(); g.fill();
      } else {
        if (behind) { x = w - x; y = h - y; }
        const cx = w / 2, cy = h / 2;
        const ang = Math.atan2(y - cy, x - cx);
        const ex = cx + Math.cos(ang) * (w / 2 - 28), ey = cy + Math.sin(ang) * (h / 2 - 28);
        g.save();
        g.translate(Math.min(w - 20, Math.max(20, ex)), Math.min(h - 20, Math.max(20, ey)));
        g.rotate(ang);
        g.fillStyle = `rgba(${color},${e.kind === 'boss' ? 0.95 : 0.6})`;
        const s = e.kind === 'boss' ? 14 : 8;
        g.beginPath(); g.moveTo(s, 0); g.lineTo(-s * 0.6, s * 0.7); g.lineTo(-s * 0.6, -s * 0.7); g.closePath(); g.fill();
        g.restore();
      }
    }
    // lock bracket on the aim-assist target
    if (target && target.alive) {
      tmp.copy(target.pos).project(camera);
      if (tmp.z < 1) {
        const x = (tmp.x * 0.5 + 0.5) * w, y = (-tmp.y * 0.5 + 0.5) * h;
        const s = target.kind === 'boss' ? 34 : 18;
        g.strokeStyle = 'rgba(255,90,60,0.95)';
        g.lineWidth = 2.5;
        g.beginPath();
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          g.moveTo(x + sx * s, y + sy * s * 0.6);
          g.lineTo(x + sx * s, y + sy * s);
          g.lineTo(x + sx * s * 0.6, y + sy * s);
        }
        g.stroke();
      }
    }
  }
}
