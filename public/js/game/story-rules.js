// Ember Throne: offline story rules. Pure ES module (no DOM, no Node imports), shared by the browser and the server.
// Decides who betrays the player at the act-4 feast from the interlude choices, and produces the betrayal scene
// without any AI: from a bundled saga's hand-written `betrayals`, or from a template built on the member's own
// grievance and foreshadowing when the saga has none (AI-written sagas).
import { cleanText } from './director-rules.js';

export const CIRCLE_IDS = ['mentor', 'sibling', 'heir', 'spymaster'];
/** Final tie-break when two members are equally wronged: the most dramatic betrayal first. */
export const TIE_ORDER = ['sibling', 'mentor', 'spymaster', 'heir'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isId = (v) => CIRCLE_IDS.includes(v);

/**
 * The player's choices, trusted only as far as the saga allows: favors/slights are re-read from the saga's
 * interlude options when possible, otherwise taken from the choice if they are valid, different circle ids.
 * One choice per interlude (the last one wins), sorted by interlude.
 */
export function normalizeChoices(saga, choices) {
  const byAfter = new Map();
  for (const c of Array.isArray(choices) ? choices.slice(0, 12) : []) {
    if (!isObj(c)) continue;
    const after = Number(c.after);
    if (![1, 2, 3].includes(after)) continue;
    const option = Number(c.option);
    const inter = saga && Array.isArray(saga.interludes) ? saga.interludes.find((i) => i && i.after === after) : null;
    const opt = inter && inter.choice && Array.isArray(inter.choice.options) ? inter.choice.options[option] : null;
    if (opt && isId(opt.favors) && isId(opt.slights)) {
      byAfter.set(after, { after, option, favors: opt.favors, slights: opt.slights });
    } else if (isId(c.favors) && isId(c.slights) && c.favors !== c.slights) {
      byAfter.set(after, { after, option: Number.isInteger(option) ? option : 0, favors: c.favors, slights: c.slights });
    }
  }
  return [...byAfter.values()].sort((a, b) => a.after - b.after);
}

/** Per member: how often slighted / favoured, and the latest interlude in which they were slighted (0 = never). */
export function tallyChoices(saga, choices) {
  const tally = Object.fromEntries(CIRCLE_IDS.map((id) => [id, { slights: 0, favors: 0, lastSlight: 0 }]));
  for (const c of normalizeChoices(saga, choices)) {
    tally[c.slights].slights += 1;
    tally[c.slights].lastSlight = Math.max(tally[c.slights].lastSlight, c.after);
    tally[c.favors].favors += 1;
  }
  return tally;
}

/**
 * Who betrays you: the most slighted member. Ties go to whoever was favoured least, then to the freshest wound
 * (slighted most recently), then to TIE_ORDER. Deterministic.
 */
export function chooseTraitor(saga, choices) {
  const t = tallyChoices(saga, choices);
  return [...CIRCLE_IDS].sort((a, b) => (
    t[b].slights - t[a].slights
    || t[a].favors - t[b].favors
    || t[b].lastSlight - t[a].lastSlight
    || TIE_ORDER.indexOf(a) - TIE_ORDER.indexOf(b)
  ))[0];
}

function member(saga, id) {
  return (saga && Array.isArray(saga.circle) ? saga.circle.find((m) => m && m.id === id) : null) || null;
}

const defaultTitle = (m) => (m && m.dragon && m.dragon.name ? `Oathbreaker, Rider of ${m.dragon.name}` : 'the Oathbreaker');

/** A betrayal for a given traitor, from the saga's hand-written entry if it has one, else from the template. */
export function betrayalFor(saga, traitorId) {
  const id = isId(traitorId) ? traitorId : 'sibling';
  const m = member(saga, id) || { id, name: 'Your oath-kin', grievance: '', dragon: { name: '' } };
  const written = saga && isObj(saga.betrayals) ? saga.betrayals[id] : null;
  if (isObj(written) && Array.isArray(written.lines) && written.lines.length && Array.isArray(written.taunts)) {
    return {
      traitor: id,
      motive: written.motive || m.grievance || '',
      scene: { lines: written.lines.map((l) => ({ speaker: l.speaker, text: l.text })) },
      bossName: m.name,
      bossTitle: written.bossTitle || defaultTitle(m),
      taunts: written.taunts.slice(0, 3),
    };
  }
  return templateBetrayal(saga, m);
}

function templateBetrayal(saga, m) {
  const usurper = saga && saga.usurper ? saga.usurper : {};
  const act4 = saga && Array.isArray(saga.acts) ? saga.acts.find((a) => a && a.act === 4) : null;
  const hall = act4 && act4.island ? act4.island : 'the last loyal hall';
  const dragon = m.dragon && m.dragon.name ? m.dragon.name : 'their dragon';
  const hint = Array.isArray(m.foreshadow) && m.foreshadow.length ? m.foreshadow[m.foreshadow.length - 1] : '';
  const lines = [
    { speaker: 'narrator', text: `The feast at ${hall}: lanterns, wine, and every banner still loyal to the dead queen. Before the last toast, ${m.name} stands with the cup untouched, and the hall goes quiet.` },
    { speaker: m.id, text: 'I told you. In every way but words, I told you, and you were always looking somewhere else.' },
    { speaker: 'narrator', text: cleanText(`Every warning comes back at once.${hint ? ` ${hint}` : ''} ${m.grievance || ''}`, 400) },
    { speaker: m.id, text: `${usurper.name ? `${usurper.name} offered` : 'They offered'} me what this cause never would. I took it. I would take it again.` },
    { speaker: 'narrator', text: `Outside, ${dragon} screams from the eyrie. Enemy banners rise over the walls, and ${m.name} is already running for the sky.` },
    { speaker: m.id, text: 'Follow me up, then. It ends in the air, the way it began.' },
  ];
  return {
    traitor: m.id,
    motive: cleanText(m.grievance || 'A wound the cause never healed.', 400),
    scene: { lines },
    bossName: m.name,
    bossTitle: defaultTitle(m),
    taunts: [
      'You trusted me with your back. That was your first mistake.',
      'Every oath I swore you, I meant. Every one. Remember that when you fall.',
      `${usurper.name || 'The new crown'} keeps promises. Your queen never did.`,
    ],
  };
}

/** Offline betrayal for the player's choices: { traitor, motive, scene: { lines }, bossName, bossTitle, taunts }. */
export function offlineBetrayal(saga, choices) {
  return betrayalFor(saga, chooseTraitor(saga, choices));
}
