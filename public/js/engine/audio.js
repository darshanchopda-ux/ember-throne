// Sound: synthesised wind, breath and one-shot effects, plus three CC0 music tracks (see public/assets/music/CREDITS.txt)
// streamed through the same mixer so the sound toggle mutes everything and tracks can crossfade.
const MUSIC = {
  story: '/assets/music/heartfelt-battle-loop.m4a',      // menus, story panels, interludes, end screens
  battle: '/assets/music/battle-theme-a.mp3',            // waves
  boss: '/assets/music/jrpg-epic-rock-battle-loop.mp3',  // boss fights
};
const MUSIC_LEVEL = { story: 0.5, battle: 0.42, boss: 0.5 };
export class Audio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    try { const v = localStorage.getItem('ember.sound'); if (v !== null) this.enabled = v === '1'; } catch { /* ignore */ }
    this.last = {};
    this.tracks = {};      // name -> { el, gain }
    this.track = null;     // what is playing (or fading in)
    this.ducked = false;
  }

  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = new AC();
    this.ctx = c;
    this.master = c.createGain();
    this.master.gain.value = this.enabled ? 0.8 : 0;
    const comp = c.createDynamicsCompressor();
    this.master.connect(comp).connect(c.destination);
    // a shared noise buffer
    const len = c.sampleRate * 2;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // wind bed
    this.wind = this.loopNoise('bandpass', 500, 0.6);
    this.wind.gain.gain.value = 0;
    // breath bed
    this.breathBed = this.loopNoise('lowpass', 900, 0.8);
    this.breathBed.gain.gain.value = 0;
    // drone
    this.drone = c.createGain();
    this.drone.gain.value = 0;
    this.drone.connect(this.master);
    this.musicBus = c.createGain();
    this.musicBus.gain.value = 1;
    this.musicBus.connect(this.master);
    this.droneOsc = [];
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 420;
    lp.connect(this.drone);
    for (const f of [55, 55.4, 82.4]) {
      const o = c.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = f;
      const g = c.createGain(); g.gain.value = 0.06;
      o.connect(g).connect(lp);
      o.start();
      this.droneOsc.push(o);
    }
  }

  loopNoise(type, freq, q) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    src.connect(f).connect(g).connect(this.master);
    src.start();
    return { src, filter: f, gain: g };
  }

  setEnabled(on) {
    this.enabled = on;
    try { localStorage.setItem('ember.sound', on ? '1' : '0'); } catch { /* ignore */ }
    if (this.master) this.master.gain.setTargetAtTime(on ? 0.8 : 0, this.ctx.currentTime, 0.05);
  }

  /** Per-act mood: base note of the drone. */
  mood(act) {
    if (!this.ctx) return;
    const base = { 1: 55, 2: 61.7, 3: 49, 4: 46.2, 5: 41.2 }[act] || 55;
    const t = this.ctx.currentTime;
    this.droneOsc[0].frequency.setTargetAtTime(base, t, 1);
    this.droneOsc[1].frequency.setTargetAtTime(base * 1.007, t, 1);
    this.droneOsc[2].frequency.setTargetAtTime(base * (act >= 4 ? 1.189 : 1.498), t, 1); // minor third for the dark acts
    this.drone.gain.setTargetAtTime(0.25, t, 2); // a low bed under the music
  }

  /** Crossfade to a music track: 'story', 'battle', 'boss', or null for silence. Streams, so phones do not decode it all. */
  music(name) {
    if (!this.ctx || name === this.track) return;
    const t = this.ctx.currentTime;
    const prev = this.track && this.tracks[this.track];
    if (prev) {
      prev.gain.gain.setTargetAtTime(0, t, 0.6);
      const el = prev.el;
      setTimeout(() => { if (this.tracks[this.track] !== prev) el.pause(); }, 3000);
    }
    this.track = name;
    if (!name || !MUSIC[name]) return;
    let tr = this.tracks[name];
    if (!tr) {
      const el = document.createElement('audio');
      el.src = MUSIC[name];
      el.loop = true;
      el.preload = 'auto';
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      this.ctx.createMediaElementSource(el).connect(gain).connect(this.musicBus);
      tr = this.tracks[name] = { el, gain };
    }
    if (name !== 'story' || tr.el.paused) { if (name !== 'story') tr.el.currentTime = 0; } // battles start from the top
    tr.el.play().catch(() => { /* blocked until a gesture; the next music() call after one will start it */ });
    tr.gain.gain.cancelScheduledValues(t);
    tr.gain.gain.setTargetAtTime(MUSIC_LEVEL[name], t, 0.8);
  }

  /** Pause menu and dialogs: music drops back, effects beds stop. */
  duck(on) {
    if (!this.ctx || on === this.ducked) return;
    this.ducked = on;
    this.musicBus.gain.setTargetAtTime(on ? 0.35 : 1, this.ctx.currentTime, 0.3);
  }

  silenceBeds() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.wind.gain.gain.setTargetAtTime(0, t, 0.3);
    this.breathBed.gain.gain.setTargetAtTime(0, t, 0.1);
  }

  /** Continuous sounds that follow the player. */
  update(speed, breathing, boosting) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const s = Math.min(1, speed / 90);
    this.wind.gain.gain.setTargetAtTime(0.05 + s * 0.22 + (boosting ? 0.12 : 0), t, 0.2);
    this.wind.filter.frequency.setTargetAtTime(300 + s * 900, t, 0.2);
    this.breathBed.gain.gain.setTargetAtTime(breathing ? 0.5 : 0, t, breathing ? 0.05 : 0.15);
    this.breathBed.filter.frequency.setTargetAtTime(breathing ? 700 + Math.random() * 300 : 400, t, 0.05);
  }

  burst({ dur = 0.3, freq = 800, type = 'lowpass', vol = 0.5, sweep = 0 }) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), c.currentTime + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(c.currentTime, Math.random());
    src.stop(c.currentTime + dur + 0.05);
  }

  tone({ freq = 220, end = 110, dur = 0.3, type = 'sine', vol = 0.3 }) {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(freq, c.currentTime);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, end), c.currentTime + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
    o.connect(g).connect(this.master);
    o.start(); o.stop(c.currentTime + dur + 0.05);
  }

  play(name) {
    if (!this.ctx || !this.enabled) return;
    const now = performance.now();
    const gap = { breath: 60, explode: 60, bolt: 90, spit: 90, whoosh: 120, bite: 120, hurt: 140 }[name] || 40;
    if (this.last[name] && now - this.last[name] < gap) return;
    this.last[name] = now;
    switch (name) {
      case 'fireball': this.burst({ dur: 0.35, freq: 1400, vol: 0.35, sweep: 0.3 }); this.tone({ freq: 180, end: 90, dur: 0.25, type: 'triangle', vol: 0.15 }); break;
      case 'explode': this.burst({ dur: 0.9, freq: 700, vol: 0.7, sweep: 0.12 }); this.tone({ freq: 90, end: 35, dur: 0.6, vol: 0.45 }); break;
      case 'bite': this.burst({ dur: 0.12, freq: 2200, type: 'bandpass', vol: 0.6 }); this.tone({ freq: 140, end: 70, dur: 0.15, type: 'square', vol: 0.12 }); break;
      case 'hurt': this.tone({ freq: 120, end: 60, dur: 0.25, type: 'sawtooth', vol: 0.18 }); break;
      case 'bolt': this.burst({ dur: 0.18, freq: 3000, type: 'highpass', vol: 0.25, sweep: 0.4 }); break;
      case 'spit': this.burst({ dur: 0.25, freq: 1500, type: 'bandpass', vol: 0.25 }); break;
      case 'whoosh': this.burst({ dur: 0.4, freq: 900, type: 'bandpass', vol: 0.35, sweep: 2.5 }); break;
      case 'roar': this.tone({ freq: 160, end: 60, dur: 1.4, type: 'sawtooth', vol: 0.3 }); this.burst({ dur: 1.3, freq: 500, vol: 0.4, sweep: 0.4 }); break;
      case 'kill': this.tone({ freq: 660, end: 990, dur: 0.12, type: 'triangle', vol: 0.12 }); break;
      case 'ui': this.tone({ freq: 520, end: 640, dur: 0.07, type: 'triangle', vol: 0.1 }); break;
      case 'win': [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone({ freq: f, end: f, dur: 0.5, type: 'triangle', vol: 0.15 }), i * 160)); break;
      case 'lose': [330, 262, 196].forEach((f, i) => setTimeout(() => this.tone({ freq: f, end: f * 0.97, dur: 0.7, type: 'sawtooth', vol: 0.12 }), i * 260)); break;
      case 'thunder': this.burst({ dur: 2.2, freq: 300, vol: 0.6, sweep: 0.3 }); break;
      default: break;
    }
  }
}
