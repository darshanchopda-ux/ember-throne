# Ember Throne: client <-> AI contracts

The 3D client (public/js) and the AI layer (server/) only talk through these shapes. Every AI output is validated
server-side and has an offline equivalent, so the game is always playable. Shared pure logic lives in
`public/js/game/*.js` (importable by both the browser and Node).

## Game structure (fixed)
* 5 acts. Each act = 2 waves, then a boss. Act 4's boss is the traitor (on their own dragon); act 5's boss is the usurper.
* Story beats: act intro before each act; an interlude with ONE choice after acts 1, 2, 3; the betrayal scene is act 4's intro;
  an epilogue on win or loss.
* Speakers of in-battle taunts: `usurper` (acts 1-3 and 5) and `traitor` (act 4).

## Shared vocabulary
* Enemy types (cost in wave budget): `wyvern` 1 (fast melee biter), `spitter` 1.5 (ranged wyvern, acid bolts), `elite` 3
  (armoured wyvern lieutenant), `airship` 5 (slow gunship, ballista volleys, high HP), `tower` 3 (static ballista on an island top).
* Formations: `swarm` `vee` `ring` `line` `scatter`.
* Approaches: `front` `behind` `left` `right` `above` `below` `clouds` (rise out of the forest and valley mist below).
* Behaviours: `aggressive` (chase and bite) `kite` (hold range and shoot) `flank` (circle to the player's side/back)
  `ambush` (wait hidden, then strike) `guard` (stay near an airship/boss).
* Wave budget by act: 1: 6, 2: 9, 3: 12, 4: 14, 5: 16 points. 1-4 groups per wave, count 1-12 per group, towers max 3 per wave.
* Boss moves: `breath_sweep` `fireball_volley` `dive_charge` `tail_lash` `summon_adds` `cloud_ambush` `wing_gust` `enrage`.

## Telemetry (client -> director), all numbers, computed over the act so far
```json
{ "accuracyBreath": 0.42, "accuracyFireball": 0.31, "breathShare": 0.7, "avgDistance": 38, "altitude": "high|low|level",
  "dodgesPerMin": 4.2, "boostShare": 0.25, "damageTaken": { "bite": 30, "bolt": 12, "spit": 5, "breath": 0, "collision": 8 },
  "killsBy": { "breath": 9, "fireball": 4 }, "secondsInAct": 140, "hpLostPct": 0.45, "turnBias": "left|right|none",
  "deaths": 0, "favouriteTarget": "wyvern" }
```

## Endpoints
`GET /api/status` -> `{ ai, provider, model, timeoutMs, directorTimeoutMs }`

`GET /api/sagas/bundled` -> `[Saga, ...]` (hand-written, for client-side offline fallback)

`POST /api/saga` `{ gore: bool }` -> `{ source: "ai"|"bundled", saga: Saga }`
```json
Saga = {
  "id": "slug", "realm": { "name": "", "description": "" },
  "usurper": { "name": "", "title": "", "house": "", "dragon": { "name": "", "color": "#rrggbb" }, "voice": "" },
  "houses": [ { "id": "", "name": "", "sigil": "", "colors": ["#rrggbb", "#rrggbb"], "seat": "" } ],   // 4-5
  "circle": [ {                                                                                    // exactly 4
      "id": "mentor|sibling|heir|spymaster", "name": "", "role": "", "house": "", "personality": "", "voice": "",
      "dragon": { "name": "", "color": "#rrggbb" },
      "grievance": "private reason they COULD betray you",
      "foreshadow": ["3 short lines that hint at the grievance"],
      "barks": ["3 short in-battle radio lines"] } ],
  "acts": [ { "act": 1, "title": "", "island": "", "intro": "2-4 sentences", "bossName": "", "bossTitle": "" } ],   // 5; act 4 boss filled by betrayal
  "interludes": [ { "after": 1, "lines": [ { "speaker": "circle id|narrator", "text": "" } ],
      "choice": { "prompt": "", "options": [ { "label": "", "favors": "circle id", "slights": "circle id" } ] } } ], // after 1,2,3; 2 options
  "epilogues": { "win": "", "lose": "" },
  "betrayals": { "<circle id>": { "motive": "", "lines": [ { "speaker": "", "text": "" } ], "taunts": ["", "", ""] } } // bundled sagas only: offline betrayal
}
```

`POST /api/betrayal` `{ sagaId, saga?, choices: [ { "after": 1, "option": 0, "favors": "id", "slights": "id" } ], gore }`
-> `{ source, traitor: "circle id", motive, scene: { "lines": [ { "speaker": "", "text": "" } ] }, bossName, bossTitle, taunts: ["", "", ""] }`
The traitor should usually be whoever the player slighted most (ties: the dramatic choice), and the scene should pay off that
member's earlier foreshadowing.

`POST /api/director` `{ act, wave, kind: "wave"|"boss", telemetry, speaker: "usurper"|"traitor", sagaId }`
-> `{ source, plan }` with
```json
WavePlan = { "analysis": "1-2 sentences reading the player's habits", "tactic": "short name", "taunt": "one line in the speaker's voice",
  "groups": [ { "type": "wyvern", "count": 5, "formation": "vee", "approach": "above", "behavior": "flank" } ] }
BossPlan = { "analysis": "", "taunt": "", "phases": [ { "hpBelow": 1.0, "moves": ["breath_sweep", "dive_charge"], "aggression": 0.6,
  "adds": { "type": "wyvern", "count": 3 } }, { "hpBelow": 0.66, ... }, { "hpBelow": 0.33, ... } ] }   // exactly 3 phases, 2-4 moves each
```
Plans are clamped to the act's budget and the vocabulary above. The director is asked for the next plan while the current wave
is still being fought, so a few seconds of model latency are hidden.
