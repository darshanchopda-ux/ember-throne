# Ember Throne: AI Logic Document

**Game:** a dragon-rider war game in five acts with a betrayal story. **Live link:** YOUR-LINK.vercel.app · **Code:** github.com/darshanchopda-ux/ember-throne

## 1. Models chosen and prompts

The game calls an LLM from the server only (browser never sees a key), through one adapter (`server/llm.js`) that supports two providers.

| Use | Model | Why |
|---|---|---|
| **Live deployment** | `openai/gpt-oss-120b` on **Groq** (OpenAI-compatible API) | Free tier and very fast (director calls return in about 1.2 s), which matters because the war director runs mid-fight. |
| **Intended quality setting** | `claude-opus-5-5` (Anthropic API) with structured output and refusal-fallback | Best writing quality for the saga. Supported by the code and unit-tested with a mock client; **it was not run live in this build**. |
| **Offline fallback** | No model: hand-written sagas + a rule-based director | The game never breaks if the AI is slow, refuses, or returns invalid output. |

**Two AI roles, each with its own prompt (`server/director.js`, `server/storyteller.js`):**

1. **War director** (every wave and boss). System prompt: "You are the WAR DIRECTOR… design the next fight to counter the player's habits; the fight must be beatable." It is given a fixed vocabulary (enemy types and costs, formations, approaches, behaviours, boss moves), a points budget per act, and a strict JSON output schema (plan, a spectator-facing `analysis`, and a taunt in the speaker's voice). The user prompt carries the player's **telemetry** (breath vs fireball share, accuracy, altitude habit, dodges per minute, boost use, damage by source, deaths, turn bias) plus **habits detected by code** (`closeBreath`, `highFlyer`, `dodger`…).
2. **Storyteller** (once per run). Writes a whole saga as JSON (realm, houses, four companions with secret grievances, act intros, choices) and, after the player's third choice, **decides who betrays them** and writes the feast scene, boss name and three in-battle taunts. Rule given to the model: usually the companion the player slighted most; the scene must pay off that character's foreshadowing.

All output is validated against a schema and clamped server-side (`server/schema.js`); invalid output triggers one retry with the errors fed back, then the fallback. All text is inserted into the page as plain text (no HTML injection).

## 2. What changed after adding the AI

- **Before:** waves were fixed lists and the story was three hand-written sagas.
- **After:** each wave and each boss is built from how *you* fly. Example from a live call: a player who flies high, dodges a lot and breathes at close range got a wave called "Ring Acid Guard" (ring formation to block rolls plus acid spitters set to kite), and the taunt quoted the player's real numbers. The saga, the traitor and the betrayal scene differ per run.
- **Latency design:** the next wave's plan is requested when half the current wave is dead, so the 1–2 s call is hidden. The storyteller runs behind a loading screen; the betrayal is requested the moment the third choice is made.
- **A rule-based director** (`director-rules.js`) mirrors the same telemetry, so the game is fully playable without AI and the AI panel shows which source answered (`ai` / `rules` / `bundled` / `offline`).

## 3. How I tested the build

- **91 automated tests** (`npm test`): schema validation and clamping, API behaviour with a mock AI client (valid plans, invalid output → retry → fallback, timeouts, refusals, key redaction), director rules for every habit, spawn budgets for all five acts, scoring and lives, power-ups, flight physics (cruise speed, stalls, bounces, crash landings) and the retrieval ranking.
- **Autopilot playthroughs:** a script flew acts 1–5 end to end (including the act-4 betrayal and every boss entrance) to the victory screen with no errors. It also found real bugs (enemies leading the fight out of the arena, a stall that pinned the dragon), which I fixed.
- **Independent bug review** by a separate agent: it reproduced 10 bugs (e.g. airships flying through hills), all fixed.
- **Live AI smoke tests** against Groq: director plans returned in about 1.2 s; saga generation in about 10 s with one retry; the betrayal fell back to offline once on a rate limit (429) and worked on retry.
- **Browser checks** on desktop and a 375×812 phone viewport (layout, touch controls, loading size). **Not tested:** a real phone's frame rate and a live Claude Opus run.
- **Real-player testing:** (fill in: number of players, what they said, what you changed).

## 4. Where and how RAG is used

A small knowledge base (`server/lore.js`, 34 entries) is searched with **BM25 keyword ranking** (`server/rag.js`) and the top results are pasted into the prompt. Four collections:

| Collection | Query is built from | Retrieved into |
|---|---|---|
| **War manual** (counter-tactics) + **bestiary** | the habits code detected in the player's telemetry | the war director's prompt: 3 manual pages + 2 enemy entries; the model must build the counter from them and name the page it followed |
| **Realm lore** | the saga's realm and political seeds | the storyteller's saga prompt (must weave in at least two customs) |
| **Betrayal precedents** | the player's choices: what they picked, whom it slighted and that companion's grievance | the betrayal prompt, to ground the traitor's motive |

**Why BM25 rather than embeddings:** the corpus is small and written in the game's own vocabulary, the queries are generated from the same vocabulary, it needs no extra API call or vector store (it runs in microseconds inside a serverless function), and its ranking is explainable line by line. A test (`test/rag.test.js`) checks that every habit retrieves its own war-manual page first. Retrieved sources are returned to the browser and shown in the in-game **AI panel**, so a viewer can see what the AI consulted.
