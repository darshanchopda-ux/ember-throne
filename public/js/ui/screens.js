// Menus, story panels and dialogs. All AI-written text is inserted with textContent, never innerHTML.
const $ = (s, r = document) => r.querySelector(s);

const TEMPLATE = `
<section class="screen title" id="s-title" hidden>
  <div class="title-inner">
    <p class="kicker">A saga of fire and betrayal</p>
    <h1 class="logo">EMBER<span>THRONE</span></h1>
    <p class="tag">Ride your dragon through a war of five realms. One of your own will turn on you. The AI decides who.</p>
    <div class="menu">
      <button class="btn primary" data-act="play">Take to the skies</button>
      <button class="btn" data-act="acts" id="btn-acts" hidden>Replay an act</button>
      <button class="btn" data-act="howto">How to play</button>
      <button class="btn" data-act="settings">Settings</button>
    </div>
    <div class="rules-card" aria-label="Rules and controls">
      <p><b>Goal</b> Win five acts (two waves, then a boss, each harder than the last) and take the Ember Throne.</p>
      <p><b>Lives</b> 3. Your dragon falls when its health runs out; the third fall loses the war.</p>
      <p><b>Score</b> Kills x combo (up to x5), act bonuses, and a speed bonus that counts down from 7:00 each act.</p>
      <p class="ctl-desktop"><b>Controls</b> Mouse or WASD to fly · hold click to breathe fire · right click fireball · Shift boost · Space roll · Esc pause</p>
      <p class="ctl-touch"><b>Controls</b> Drag on the left half to fly · FIRE, BLAST, BOOST and ROLL buttons on the right</p>
    </div>
    <p class="status" id="title-who" hidden>Playing as <b id="who-name"></b> · <button type="button" class="linklike" data-act="switch">Change player</button></p>
    <p class="status" id="title-status"></p>
    <p class="status" id="title-high"></p>
    <p class="cw">Contains fantasy violence. Gore is off by default (Settings).</p>
    <p class="cw">Dragon: “Dragon flying” by NORBERTO-3D · Airship: “Add your part to this scene” by pinguinoconpulgares (both CC BY 4.0) · Wyverns: “Mega Wyvern” by ArachnoBoy (CC BY-NC-SA 4.0) · Music: cynicmusic, HydroGene, request (CC0) · Skies and textures: Poly Haven (CC0)</p>
  </div>
</section>

<section class="screen loading" id="s-loading" hidden aria-live="polite">
  <div class="sigil-spin" aria-hidden="true"></div>
  <p id="loading-text">The maesters are writing your saga&hellip;</p>
</section>

<section class="screen story" id="s-story" hidden>
  <div class="letterbox top"></div>
  <div class="story-panel">
    <p class="story-title" id="story-title"></p>
    <div class="story-line">
      <div class="portrait" id="story-portrait" aria-hidden="true"></div>
      <div>
        <b id="story-who"></b>
        <p id="story-text" aria-live="polite"></p>
      </div>
    </div>
    <div class="choices" id="story-choices" hidden></div>
    <div class="story-actions">
      <button class="btn ghost small" id="story-skip">Skip</button>
      <button class="btn primary small" id="story-next">Continue</button>
    </div>
  </div>
  <div class="letterbox bottom"></div>
</section>

<section class="screen actcard" id="s-actcard" hidden>
  <p class="kicker" id="actcard-num"></p>
  <h2 id="actcard-title"></h2>
  <p id="actcard-island"></p>
</section>

<section class="screen result" id="s-result" hidden>
  <div class="card">
    <p class="kicker" id="result-kicker"></p>
    <h2 id="result-title"></h2>
    <table id="result-table"></table>
    <button class="btn primary" id="result-next">Continue</button>
  </div>
</section>

<section class="screen end" id="s-end" hidden>
  <div class="card wide">
    <p class="kicker" id="end-kicker"></p>
    <h2 id="end-title"></h2>
    <p class="epilogue" id="end-epilogue"></p>
    <div class="big-score"><span id="end-score">0</span><small>glory</small></div>
    <p class="rank">Rank: <b id="end-rank"></b></p>
    <p class="status" id="end-high"></p>
    <dl class="stats" id="end-stats"></dl>
    <div class="menu row">
      <button class="btn primary" data-act="again">Ride again</button>
      <button class="btn" data-act="ai">How the AI shaped your war</button>
    </div>
  </div>
</section>

<section class="screen pause" id="s-pause" hidden>
  <div class="card">
    <h2>Paused</h2>
    <div class="menu">
      <button class="btn primary" data-act="resume">Resume</button>
      <button class="btn" data-act="howto">How to play</button>
      <button class="btn" data-act="settings">Settings</button>
      <button class="btn" data-act="ai">How the AI works</button>
      <button class="btn ghost" data-act="quit">Abandon the war</button>
    </div>
  </div>
</section>

<dialog id="d-player" aria-labelledby="player-h"><form method="dialog" class="dlg" id="player-form">
  <h2 id="player-h">Who rides?</h2>
  <p>Enter a name so your runs and feedback can be recorded. Contact is optional.</p>
  <label class="row-opt"><span>Name <input id="player-name" required maxlength="40" autocomplete="nickname" placeholder="e.g. Aria"></span></label>
  <label class="row-opt"><span>Email or phone (optional) <input id="player-contact" maxlength="80" autocomplete="email"></span></label>
  <div class="dlg-actions"><button class="btn primary" value="ok" id="player-go">Take to the skies</button></div>
</form></dialog>

<dialog id="d-feedback" aria-labelledby="fb-h"><form method="dialog" class="dlg feedback" id="feedback-form">
  <h2 id="fb-h">How was it?</h2>
  <p>Tap the stars and tell us in a line. It really helps.</p>
  <div id="fb-stars" role="radiogroup" aria-label="Rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star" data-r="${n}" aria-label="${n} of 5">&#9733;</button>`).join('')}</div>
  <textarea id="fb-text" maxlength="600" rows="3" placeholder="What did you like? What was frustrating? (optional)"></textarea>
  <p id="fb-done" class="status"></p>
  <div class="dlg-actions"><button class="btn" type="button" id="fb-skip">Skip</button> <button class="btn primary" id="fb-send" type="submit" disabled>Send feedback</button></div>
</form></dialog>

<dialog id="d-acts" aria-labelledby="acts-h"><form method="dialog" class="dlg">
  <h2 id="acts-h">Replay an act</h2>
  <p>Start the war at any act you have reached. Earlier choices are made for you, so the betrayal may differ.</p>
  <div class="act-list" id="act-list"></div>
  <div class="dlg-actions"><button class="btn" value="cancel">Back</button></div>
</form></dialog>

<dialog id="d-howto" aria-labelledby="howto-h"><form method="dialog" class="dlg">
  <h2 id="howto-h">How to play</h2>
  <h3>Goal</h3><p>Win the war of the five realms. Each act has two waves of the usurper's forces and then a boss. Survive all five acts to take the Ember Throne. One of your inner circle will betray you before the fourth battle; who it is depends on the choices you make between acts.</p>
  <h3>Flying</h3><p><b>Desktop:</b> point the mouse where you want to fly (or W A S D / arrows). <b>Hold left click</b> (or J) to breathe fire, <b>right click</b> (or F) to hurl a fireball, <b>Shift</b> to boost, <b>Space</b> to barrel-roll (you can't be hurt mid-roll). <b>Phone:</b> drag anywhere on the left half to steer; use the FIRE, BLAST, BOOST and ROLL buttons. Gamepads work too.</p>
  <h3>Flight</h3><p>Your dragon flies by real physics: climbing costs speed, diving gains it, and hard turns bleed it. Climb too steeply for too long and you <b>stall</b>: the nose drops until you have speed again, so dive to recover. Skimming the ground is safe, but flying into it hurts in proportion to how hard you hit, and the wind pushes you around, harder in storms.</p>
  <h3>Lives</h3><p>Your dragon can fall three times. If its health runs out it falls, and you rejoin the fight with a fresh dragon. On the third fall the war is lost.</p>
  <h3>Fire</h3><p>Breath scorches everything in front of you and sets beasts alight, but drains your flame meter; let it refill. Fireballs home in on the target in your brackets.</p>
  <h3>Score</h3><p>Every kill scores glory, multiplied by your combo (chain kills within four seconds for up to x5). Clearing an act adds 1,000 x the act number, +1,500 if you didn't fall, plus a speed bonus: the timer under your score counts it down from 7:00, so the faster you clear an act the more you keep. Power-ups dropped by fallen enemies give health, flame, a shield or (rarely) an extra life. Ranks: Squire, Dragonrider, Wyrmlord, Legend of the Ember Throne.</p>
  <h3>Replay</h3><p><b>Ride again</b> after any ending, or <b>Replay an act</b> from the title screen to start at any act you have reached and chase your best score.</p>
  <h3>The AI</h3><p>An AI war director studies how you fight and builds each wave and boss to counter you; an AI storyteller writes the saga and decides who betrays you. Open <b>AI</b> in the top bar to see what it's thinking.</p>
  <div class="dlg-actions"><button class="btn primary" value="ok">Got it</button></div>
</form></dialog>

<dialog id="d-settings" aria-labelledby="settings-h"><form method="dialog" class="dlg">
  <h2 id="settings-h">Settings</h2>
  <label class="row-opt"><input type="checkbox" id="opt-gore"> <span><b>Gore</b><br><small>Blood instead of sparks, and grimmer story text. Off by default.</small></span></label>
  <label class="row-opt"><input type="checkbox" id="opt-sound"> <span><b>Sound</b></span></label>
  <label class="row-opt"><input type="checkbox" id="opt-invert"> <span><b>Invert up/down</b></span></label>
  <label class="row-opt"><input type="checkbox" id="opt-mouse"> <span><b>Steer with the mouse</b><br><small>Off: keyboard or gamepad only.</small></span></label>
  <label class="row-opt sel"><span><b>Graphics</b></span>
    <select id="opt-quality"><option value="low">Low (fastest)</option><option value="medium">Medium</option><option value="high">High</option></select></label>
  <label class="row-opt"><input type="checkbox" id="opt-offline"> <span><b>Play offline</b><br><small>No AI: hand-written sagas and a rule-based director.</small></span></label>
  <div class="dlg-actions"><button class="btn primary" value="ok">Done</button></div>
</form></dialog>

<dialog id="d-ai" aria-labelledby="ai-h"><form method="dialog" class="dlg">
  <h2 id="ai-h">The war council</h2>
  <div id="ai-body"></div>
  <div class="dlg-actions"><button class="btn primary" value="ok">Close</button></div>
</form></dialog>
`;

export class Screens {
  constructor(root) {
    this.root = root;
    root.insertAdjacentHTML('beforeend', TEMPLATE);
    this.handlers = {};
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b && this.handlers[b.dataset.act]) { e.preventDefault(); this.handlers[b.dataset.act](); }
    });
  }

  on(act, fn) { this.handlers[act] = fn; }

  show(id) {
    for (const s of this.root.querySelectorAll('.screen')) s.hidden = s.id !== `s-${id}`;
    const first = id && $(`#s-${id} .btn.primary`);
    if (first) setTimeout(() => first.focus({ preventScroll: true }), 50);
  }

  hideAll() { this.show(null); }

  loading(text) {
    $('#loading-text').textContent = text;
    this.show('loading');
  }

  /** Fill the act picker: one button per act reached; resolves with the act number, or 0 if cancelled. */
  pickAct(maxAct, names) {
    const list = $('#act-list');
    list.textContent = '';
    const d = $('#d-acts');
    return new Promise((resolve) => {
      for (let a = 1; a <= maxAct; a++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn';
        b.textContent = `Act ${['', 'I', 'II', 'III', 'IV', 'V'][a]} · ${names[a] || ''}`;
        b.addEventListener('click', () => { d.close(); resolve(a); }, { once: true });
        list.appendChild(b);
      }
      d.addEventListener('close', () => resolve(0), { once: true });
      d.showModal();
    });
  }

  title({ status, high, maxAct = 1, who = '' }) {
    $('#title-who').hidden = !who;
    $('#who-name').textContent = who;
    $('#btn-acts').hidden = maxAct < 2;
    document.body.classList.toggle('is-touch', !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches));
    $('#title-status').textContent = status;
    $('#title-high').textContent = high ? `Highest glory: ${high.toLocaleString('en-US')}` : '';
    this.show('title');
  }

  /**
   * Play dialogue lines one at a time. lines: [{ who, text, color }]. choice: { prompt, options: [{label}] }.
   * Resolves with the chosen option index (or -1 when there is no choice).
   */
  story({ title, lines, choice }) {
    this.show('story');
    $('#story-title').textContent = title || '';
    const who = $('#story-who'), text = $('#story-text'), por = $('#story-portrait');
    const next = $('#story-next'), skip = $('#story-skip'), choicesEl = $('#story-choices');
    choicesEl.hidden = true;
    choicesEl.replaceChildren();
    let i = -1;
    return new Promise((resolve) => {
      const cleanup = () => {
        next.onclick = null; skip.onclick = null;
        window.removeEventListener('keydown', onKey);
      };
      const showChoice = () => {
        if (!choice) { cleanup(); resolve(-1); return; }
        who.textContent = '';
        text.textContent = choice.prompt;
        por.style.visibility = 'hidden';
        next.hidden = true; skip.hidden = true;
        choicesEl.hidden = false;
        choice.options.forEach((o, k) => {
          const b = document.createElement('button');
          b.className = 'btn choice';
          b.textContent = o.label;
          b.onclick = () => { cleanup(); next.hidden = false; skip.hidden = false; resolve(k); };
          choicesEl.appendChild(b);
        });
        choicesEl.firstChild && choicesEl.firstChild.focus();
      };
      const advance = () => {
        i += 1;
        if (i >= lines.length) { showChoice(); return; }
        const l = lines[i];
        who.textContent = l.who || '';
        text.textContent = l.text;
        por.style.visibility = l.who ? 'visible' : 'hidden';
        por.textContent = (l.who || '').replace(/^(the|lord|lady|ser|maester|captain)\s+/i, '').charAt(0).toUpperCase();
        por.style.background = l.color || '#3a1a1a';
        next.textContent = i === lines.length - 1 && !choice ? 'Begin' : 'Continue';
      };
      const onKey = (e) => {
        if (choicesEl.hidden && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); advance(); }
      };
      next.hidden = false; skip.hidden = false;
      next.onclick = advance;
      skip.onclick = () => { i = lines.length - 1; advance(); };
      window.addEventListener('keydown', onKey);
      advance();
      setTimeout(() => next.focus({ preventScroll: true }), 50);
    });
  }

  actCard(num, title, island, ms = 2600) {
    $('#actcard-num').textContent = num;
    $('#actcard-title').textContent = title;
    $('#actcard-island').textContent = island || '';
    this.show('actcard');
    return new Promise((r) => setTimeout(() => { this.hideAll(); r(); }, ms));
  }

  result({ kicker, title, rows }) {
    $('#result-kicker').textContent = kicker;
    $('#result-title').textContent = title;
    const t = $('#result-table');
    t.replaceChildren();
    for (const [k, v, cls] of rows) {
      const tr = document.createElement('tr');
      if (cls) tr.className = cls;
      const a = document.createElement('td'); a.textContent = k;
      const b = document.createElement('td'); b.textContent = v;
      tr.append(a, b);
      t.appendChild(tr);
    }
    this.show('result');
    return new Promise((r) => { $('#result-next').onclick = () => r(); });
  }

  end({ won, title, epilogue, score, rank, high, stats }) {
    this.resetFeedback();
    $('#end-kicker').textContent = won ? 'The war is won' : 'The war is lost';
    $('#end-title').textContent = title;
    $('#end-epilogue').textContent = epilogue || '';
    $('#end-score').textContent = score.toLocaleString('en-US');
    $('#end-rank').textContent = rank;
    $('#end-high').textContent = high;
    const dl = $('#end-stats');
    dl.replaceChildren();
    for (const [k, v] of stats) {
      const d = document.createElement('div');
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      d.append(dt, dd);
      dl.appendChild(d);
    }
    this.show('end');
  }

  resetFeedback() {
    if (!$('#fb-text')) return;
    this.fbRating = 0;
    $('#fb-text').value = '';
    $('#fb-done').textContent = '';
    $('#fb-send').disabled = true;
    for (const b of document.querySelectorAll('#fb-stars .star')) b.classList.remove('on');
  }

  /** Wire the sign-in dialog and the feedback form once; callbacks come from main.js. */
  bindPlayerUi({ onSignIn, onFeedback }) {
    $('#player-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const ok = await onSignIn($('#player-name').value.trim(), $('#player-contact').value.trim());
      if (ok !== false) $('#d-player').close('ok');
    });
    for (const b of document.querySelectorAll('#fb-stars .star')) {
      b.addEventListener('click', () => {
        this.fbRating = Number(b.dataset.r);
        document.querySelectorAll('#fb-stars .star').forEach((s) => s.classList.toggle('on', Number(s.dataset.r) <= this.fbRating));
        $('#fb-send').disabled = false;
      });
    }
    $('#feedback-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('#fb-send').disabled = true;
      await onFeedback(this.fbRating, $('#fb-text').value.trim());
      $('#fb-done').textContent = 'Thank you!';
      setTimeout(() => $('#d-feedback').close(), 900);
    });
    $('#fb-skip').addEventListener('click', () => $('#d-feedback').close());
  }

  dialog(id) { if (id === 'feedback') this.resetFeedback(); const d = $(`#d-${id}`); if (!d.open) d.showModal(); return d; }

  /** The "war council": what the two AI roles did, in plain words. */
  renderAi({ status, director, story, offline }) {
    const body = $('#ai-body');
    body.replaceChildren();
    const p = (text, cls) => { const e = document.createElement('p'); if (cls) e.className = cls; e.textContent = text; body.appendChild(e); return e; };
    const h = (text) => { const e = document.createElement('h3'); e.textContent = text; body.appendChild(e); };
    p(offline
      ? 'Offline: a rule-based director and hand-written sagas stand in for the AI. The game plays the same; it just cannot surprise you as much.'
      : `Live AI: ${status.model || 'model'} via ${status.provider || 'API'}, called only from the game server (your browser never sees a key).`, 'muted');
    h('The war director');
    p('Watches how you fight (accuracy, breath vs fireball, altitude, dodging, what hurts you) and builds the next wave and the boss to counter it.');
    if (director) {
      p(`Last plan (${director.source === 'ai' ? 'written by the AI' : 'rule-based fallback'}${director.ms ? `, ${director.ms} ms` : ''}):`, 'muted');
      p(`"${director.plan.analysis}"`, 'quote');
      if (director.plan.tactic) p(`Tactic: ${director.plan.tactic}`);
      if (director.plan.groups) p(`Sent: ${director.plan.groups.map((g) => `${g.count} ${g.type}${g.count > 1 ? 's' : ''} (${g.formation}, from ${g.approach}, ${g.behavior})`).join('; ')}`);
      if (director.plan.phases) p(`Boss phases: ${director.plan.phases.map((ph) => ph.moves.join(' + ')).join('  /  ')}`);
      if (director.rag && director.rag.sources && director.rag.sources.length) {
        // retrieval-augmented: the war-manual pages pulled for your habits and given to the AI with your telemetry
        p(`Consulted the war manual: ${director.rag.sources.map((s) => s.title).join(' · ')}`, 'muted');
      }
    } else p('No plan yet: start a wave.', 'muted');
    h('The storyteller');
    p(story ? `This saga ("${story.realm}") was ${story.source === 'ai' ? 'written by the AI for this run' : 'taken from the hand-written archive'}.` : 'No saga yet.');
    if (story && story.rag && story.rag.sources && story.rag.sources.length) p(`Lore it drew on: ${story.rag.sources.map((s) => s.title).join(' · ')}`, 'muted');
    if (story && story.betrayalRag && story.betrayalRag.sources && story.betrayalRag.sources.length) p(`Precedents it weighed for the betrayal: ${story.betrayalRag.sources.map((s) => s.title).join(' · ')}`, 'muted');
    if (story && story.traitor) p(`The traitor (${story.traitor}) was chosen ${story.betrayalSource === 'ai' ? 'by the AI, weighing whom your choices slighted' : 'by the rules: whoever your choices slighted most'}.`);
  }
}
