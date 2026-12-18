# Ember Throne

**Ride a dragon through a war of five realms. One of your own will betray you, and the AI decides who.**

Aerial dragon-rider combat in a Game-of-Thrones-style saga. You fly, breathe fire and hurl fireballs at wyverns, acid
spitters, war-airships, ballista towers and boss dragons. Between battles you make choices about your inner circle; at the
feast before the fourth battle, whoever you slighted most turns on you and becomes that act's boss.

Two AI roles make every war different:
* **The storyteller** writes the saga (realm, houses, your four companions and their secret grievances, act intros, the
  choices between acts) and, after your third choice, decides who betrays you and writes the betrayal scene.
* **The war director** watches how you fight (breath vs fireballs, accuracy, altitude, dodging, what hurts you) and builds each
  next wave and each boss's three-phase battle plan to counter you, taunting you about what you actually did.

The world is a mountain valley rendered with three.js: a heightfield of meadows, spruce forest, scree, cliffs and snowy peaks
around a river (lava in the last act) and a ruined castle on a crag, lit by a real HDR sky photo per act. Terrain, cliff, snow
and castle-stone surfaces use CC0 photo-scanned textures; the dragons, trees, castle, airships, fire and weather are generated in
code. A small Node/Express server serves the game and makes every AI call; keys never reach the browser.

**Art credits:**
* **Dragon and rider:** This work is based on "Dragon flying"
  (https://sketchfab.com/3d-models/dragon-flying-78f809b98bbe426e94d4024dc894b206) by NORBERTO-3D
  (https://sketchfab.com/norberto3d) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/). Used for the
  player, the bosses and (tinted, without the rider) the enemy dragons. Compressed to `dragon.glb` with gltf-transform
  (meshopt; geometry, names and animation unchanged); its licence file is in `public/assets/models/dragon_flying/`.
* **Wyverns and acid spitters:** This work is based on "Mega Wyvern"
  (https://sketchfab.com/3d-models/mega-wyvern-f8caf90ad5da4017b0dddfe880cf37cc) by ArachnoBoy
  (https://sketchfab.com/vang807) licensed under CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/).
  Changes: rendered non-metallic, tinted per enemy type, tilted for forward flight; its Idle and Death clips are used.
  Licence file in `public/assets/models/wyvern/`. **Non-commercial, share-alike:** see the licence note below.
* **War airship:** This work is based on "ADD YOUR PART TO THIS SCENE"
  (https://sketchfab.com/3d-models/add-your-part-to-this-scene-1dc02d32af6b4f31911bad413c4909d2) by pinguinoconpulgares
  (https://sketchfab.com/pinguinoconpulgares) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).
  Its baked grey texture is re-encoded as JPEG and painted in house colours by a shader; licence file in
  `public/assets/models/airship/`.
* **Music (CC0, credited with thanks):** "Battle Theme A" by cynicmusic (waves), "JRPG Epic Rock Battle Theme #1" by
  HydroGene (bosses), "Heartfelt Battle (Loopable)" by request, converted to AAC for Safari (menus and story). Sources in
  `public/assets/music/CREDITS.txt`. Sound effects are still synthesised in code.
* **Near-camera pines:** generated at load time with [EZ-Tree](https://github.com/dgreenheck/ez-tree) by Dan Greenheck (MIT).
* **Ambient occlusion:** [N8AO](https://github.com/N8python/n8ao) (ISC).
* **Volumetric clouds:** written for this game (a raymarched cloud deck with sun-marched self-shadowing).
* HDR skies (kloofendal_misty_morning, snow_field, table_mountain_1, kloppenheim_07, wasteland_clouds), textures
(aerial_grass_rock, aerial_rocks_02, snow_field_aerial, rock_face_03, castle_wall_slates) and the rock_moss_set_01 model are
from [Poly Haven](https://polyhaven.com), released under CC0. They live in `public/assets` and load once at start. Phones and the
low/medium quality tiers load half-resolution skies made by `scripts/hdr-half.mjs` and skip the pine generator (~11 MB
download instead of ~38 MB). The dragon is a meshopt-compressed GLB (gltf-transform optimize: 9.5 MB to 3.2 MB), so the
local server's CSP allows `'wasm-unsafe-eval'` (WebAssembly compile only) for the decoder and `blob:` for its embedded textures.

## Run it

```bash
npm install
npm start                 # http://localhost:3000   (offline: hand-written sagas + rule-based director)
```

**With Claude Opus (the intended setup):** put `ANTHROPIC_API_KEY=...` in `.env` (see `.env.example`), then `npm start`.
`claude-opus-5-5` writes the saga and runs the director; the server-side refusal-fallback beta is on by default.

**With a free local model (Ollama):**
```bash
EMBER_BASE_URL=http://localhost:11434/v1 EMBER_MODEL=<model> EMBER_REASONING_EFFORT=none \
EMBER_SAGA_GEN=0 EMBER_DIRECTOR_TIMEOUT_MS=30000 npm start
```
Any OpenAI-compatible endpoint works the same way (Gemini, Groq and OpenRouter free tiers: URLs in `.env.example`). Small models
are slow and can't write whole sagas well, hence `EMBER_SAGA_GEN=0` (use the hand-written sagas) and a longer director deadline.

```bash
npm test                  # 77 tests: rules, telemetry, waves, combat, bosses, AI layer (mock clients), schemas, sagas
```

Requires Node 20+.

## Controls

| | Desktop | Phone | Gamepad |
|---|---|---|---|
| Steer | point the mouse where to fly, or W A S D / arrows | drag on the left half | left stick |
| Breathe fire (hold) | left mouse / J | FIRE | RT / A |
| Fireball (homes on the bracketed target) | right mouse / F | BLAST | X / RB |
| Boost (hold) | Shift | BOOST | LT / LB |
| Barrel-roll (invulnerable while rolling) | Space | ROLL | B |
| Pause / AI panel / sound | Esc / T / M | top-right buttons | Start |

## How it plays

* **Objective:** win the war of the five isles. Each act is two waves then a boss; act 4's boss is the traitor, act 5's the usurper.
* **Lives:** your dragon can fall three times; the third fall loses the war.
* **Score ("glory"):** kills x combo (chain kills within 4 s, up to x5), +1,000 x act number per act, +1,500 if you never fell in
  it, plus a speed bonus. Ranks: Squire, Dragonrider, Wyrmlord, Legend of the Ember Throne. High score kept in the browser.
* **Win / lose:** clear act 5, or fall three times. Both end screens show the saga's epilogue, score, rank, stats and **Ride again**.
* **Replay:** a new saga each run (AI-written, or the next of three hand-written ones), a traitor that depends on your choices,
  waves built against your current habits, and a new valley layout (castle site, forests, river course).
* **Instructions:** How to play (title and pause), plus guided prompts the first time you fly.
* **Settings:** gore (off by default; blood instead of sparks and grimmer story text), sound, invert Y, mouse steering,
  graphics quality (low / medium / high), play offline.

## Flight, physics and set pieces

* **Flight physics** (`game/player.js`): wingbeat thrust against air drag (proportional to speed squared) and gravity along
  the flight path, so climbs cost speed and dives build it; hard turns bleed energy; the body carries momentum through turns.
  Below stall speed the wings lose lift, the nose drops and the dragon sinks until it has speed again; near the ground it
  can always beat its way up (ground effect) and it never drops below a minimum flight speed. Hitting terrain or the castle
  bounces off the surface, with damage scaled to the speed into it (grazes are free). Per-act wind with gusts pushes the
  dragon, smoke, embers and snow. `test/flight.test.js` covers cruise, stalls, recovery, bounces and crash landings.
* **Projectiles** arc under gravity (ballista bolts, acid), and enemies aim with ballistic lead.
* **Deaths**: shot-down wyverns, airships, bosses and your own dragon crash into the ground with dust and debris.
* **Boss entrances**: each boss appears far off over the mountains and flies in, untouchable, while the camera frames it
  and letterbox bars show its name and title; it roars on arrival and the fight begins.
* **Sky**: the HDR photo sky is drawn by a shader that rolls off highlights, so the sun is a bright disc instead of a
  white-out; bloom is reserved for fire, lava and explosions.

## Player data (Milestone 3)

Players enter a name (and optionally an email or phone) once; each run is recorded (start and highest act, score, deaths, kills,
seconds, device, quality, AI or offline) and the end screen asks for a 1-5 rating and a comment. Data lives in a Neon Postgres
database (`server/analytics.js`, tables `players`, `plays`, `feedback`). Set `DATABASE_URL` and `ADMIN_KEY` in `.env` and in
Vercel, then open `/admin?key=YOUR_ADMIN_KEY` for a table of players, sessions and feedback to screenshot as proof.
Without `DATABASE_URL` the game works and simply stores nothing.

## Deploy on Vercel (the hackathon's live link)

The repo is ready for Vercel's zero-config Express support: `server.js` default-exports the Express app (it answers `/api/*`),
and `npm run build` (`scripts/vendor.mjs`) copies three.js and the rendering add-ons into `public/vendor`, because on Vercel
everything static is served from `public/` and `express.static` is ignored. `vercel.json` sets the build command and cache
headers; `.vercelignore` keeps `.env` and `node_modules` out of the upload.

1. Push the repo to GitHub, then import it at vercel.com (New Project), or run `npx vercel` in this folder.
2. In the Vercel project, **Settings > Environment Variables**, add the same variables as your `.env` (for Groq:
   `EMBER_API_KEY`, `EMBER_BASE_URL`, `EMBER_MODEL`, `EMBER_JSON_MODE`, `EMBER_REASONING_EFFORT`, `EMBER_DIRECTOR_TIMEOUT_MS`,
   `EMBER_AI_TIMEOUT_MS`; or `ANTHROPIC_API_KEY` for Claude). Paste them yourself; never commit them.
3. Deploy, open the link on your phone. The title screen says whether the AI is awake.

Without the variables the live game still works, offline (rule director and hand-written sagas).

## Where RAG is used

`server/rag.js` is a BM25 retriever over a small knowledge base, `server/lore.js` (34 entries in four collections):
* **War director:** code detects the player's habits from telemetry (`readHabits`), turns them into a query, and retrieves the
  3 best pages of the usurper's *war manual* plus 2 bestiary entries. They are pasted into the director prompt as "WAR MANUAL
  PAGES retrieved for these habits", and the model is told to build the counter from them and name the page it followed.
* **Storyteller, saga:** the realm and political seeds are the query; the 3 best *realm lore* entries go into the prompt, and the
  model must weave at least two customs into the saga.
* **Storyteller, betrayal:** the player's choices (what they chose, whom it slighted and that companion's grievance) are the
  query; the 3 best *betrayal precedents* go into the prompt to ground the traitor's motive.
* Every response returns the retrieved ids (`rag.sources`), and the in-game AI panel lists what was consulted.

Why BM25 rather than embeddings: the corpus is small and written in the game's own vocabulary, the queries are generated from
that vocabulary, it needs no extra API call or vector store, runs in microseconds inside the serverless function, and its
ranking can be explained line by line. `test/rag.test.js` checks that every habit retrieves its own war-manual page first.

## How the AI works (and the panel for judges)

Press **AI** in the top bar (or T). It shows the director's last reading of your play, the tactic and exactly what it sent, its
latency and whether the AI or the fallback produced it, and whether the saga and the traitor came from the AI or the rules.

* Server-only calls (`server/`), structured JSON output, schema validation and clamping (`server/schema.js`), one bounded retry,
  refusal fallback, and a deadline on every call. The director is asked for the next plan **while you are still fighting the
  current wave**, so its latency is hidden; the storyteller runs behind loading screens and the betrayal is requested the moment
  you make your third choice.
* Fallbacks for every AI path, shared by server and browser: `public/js/game/director-rules.js` (a rule director that reads the
  same telemetry) and `public/js/game/story-rules.js` + `data/sagas/*.json` (three hand-written sagas with a betrayal written for
  every companion). Responses always carry `source` (`ai`, `rules`, `bundled`, `offline`).
* Contracts between client and AI: `docs/contracts.md`.

## 60-second demo script

| Time | Do | Say |
|---|---|---|
| 0:00 | Title screen; point at the status line. Take to the skies. | "Claude Opus is writing this saga right now: the realm, my companions, their secrets." |
| 0:10 | Read the act intro, Begin. Fly at the scouting wyverns; hold fire, right-click a fireball, Space to roll. | "Arcade flight, procedural world, everything you see is generated code." |
| 0:25 | After the first wave, press **AI** (T). | "The war director just read how I fight and built the next wave to counter it. Here's its reasoning." |
| 0:35 | Fight the next wave; point out the taunt subtitle. | "The usurper is taunting me about what I actually did." |
| 0:45 | (Pre-recorded or `?act=4`) the feast scene. | "My choices between acts slighted the mentor, so the storyteller made him the traitor. He's the boss now." |
| 0:55 | Settings: gore off by default; Play offline. | "No key, no network? Hand-written sagas and a rule director keep it fully playable." |

## Hackathon checklist (Mesa AI Hackathon, Term 3 brief)

| # | Requirement | Where | Verified by |
|---|---|---|---|
| 1 | Concept and theme | Dragon-rider war + Game-of-Thrones-style betrayal saga | Played in the browser |
| 2 | Objective | Welcome-screen rules card, act intros, How to play | Seen in the browser |
| 3 | Player mode | Human vs AI: an AI war director builds every wave and boss against you | Live AI call + tests |
| 4 | Levels, each harder | 5 acts with rising enemy budgets, elites, airships and bosses (`director-rules.js`) | `test/game.test.js` |
| 5 | Lives | 3 falls (`rules.js`); extra-life power-ups up to 5 | Tests |
| 6 | Scoring | Kills x combo, act / flawless / speed bonuses, power-ups, ranks, best score | Tests + end screens |
| 7 | Win and lose | Clear act 5 / third fall | Both end screens reached |
| 8 | Replay or restart | **Ride again**, **Replay an act** (any act you have reached), best score kept | Act picker used at 375x812 |
| 9 | Mobile-friendly | Touch stick + FIRE/BLAST/BOOST/ROLL buttons, phone quality tier, scrollable welcome screen | 375x812 emulated (not a real phone) |
| 10 | AI integration | Adaptive director with RAG, AI-written saga and betrayal, AI panel | Live Groq call returned an AI plan using retrieved pages |
| 11 | Instructions | Welcome screen with rules and controls (touch controls on phones), How to play | Seen in the browser |
| 12 | Timer (optional) | Act clock under the score with the speed bonus counting down from 7:00 | Seen in the browser; `test/powerups.test.js` |
| 13 | Rewards and power-ups (optional) | Healing ember, Dragonfire (endless flame), Wardstone (shield), Phoenix feather (+1 life) | `test/powerups.test.js` + pickup in the browser |

**Licence note on the wyvern model.** "Mega Wyvern" is CC BY-NC-SA 4.0: it may not be used commercially, and the adapted
model (the copy shipped in `public/assets/models/wyvern/`) is shared under the same licence. Ember Throne is a
non-commercial student project. Inside the file, the mesh and rig are named "Dragon_Boss_05.fbx" / "Bip001", which suggests
the model may come from another game or asset pack; its provenance was not verified. If the game is ever used commercially or
the licence is in doubt, delete that folder: wyverns and spitters then fall back to the tinted dragon model automatically.

## Limitations and what was not verified

1. **Claude Opus was never actually called**: there is no Anthropic key in the environment this was built in. Request shapes
   follow the SDK's types (structured output, effort, refusal-fallback beta) and are covered by tests with a fake client, but
   real saga quality, betrayal writing, latency, and whether the long saga schema is accepted as-is are unobserved. **Run one game
   with a key before demoing.** Any failure falls back to the hand-written content rather than breaking the game.
2. **A small local model is too slow for the director at default settings.** With Ollama's `nemotron-3-nano:4b`, director calls
   took 9-15 s; at the 7 s default the rule director takes over. Plans it produced were valid but weakly written. Saga generation
   on a small model was not attempted.
3. **Playtesting was done by an autopilot bot, not a person.** It played acts 1-3 to a loss and acts 4-5 (the betrayal, the
   traitor boss, and the victory screen), with invulnerability or direct damage used to reach the later acts quickly. Difficulty
   balance from act 3 on has not been tuned by hand.
4. **Frame rate was only measured in the development browser.** There, on high quality (480x480 terrain, up to 15,000 trees,
   realistic pines within ~230 units of the camera, ambient occlusion and volumetric clouds), one frame rendered in about 13 ms;
   without the near pines, about 9 ms. That browser pane was hidden, so treat these as rough. Real phones were not tested, only
   emulated viewports; medium quality drops the pines and uses cheaper AO and clouds, low drops AO, clouds, shadows and bloom.
   The dragon's wingbeat is a baked animation, so it cannot open its jaw or bend its neck; it leans into turns instead.
5. **The game is still playable without any AI.** That is deliberate (offline mode), but it means the AI makes the game different
   every run rather than making it possible at all.
6. **Gore** swaps sparks for blood particles and asks the storyteller for grimmer text; the visual difference was not
   screenshot-checked.
7. `?act=N` is a development shortcut that starts at act N with the first option taken at every earlier choice.
