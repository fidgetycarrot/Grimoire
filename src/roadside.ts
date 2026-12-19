import { repeated } from './scene';
import type { DecisionAnswer, DecisionQuestion, DecisionResult } from 'lumiverse-spindle-types';
import { NotebookError, type Notebook, type Thread } from './notebook';

/**
 * Happenings: small things that go on near the player in a quiet moment, which they can ignore or follow. Dogs
 * tearing past the tavern, a shout down an alley, a wagon stuck in the mud. Most stay small; a few have teeth and
 * grow into storylines when followed. The idea comes from open-world games' random encounters (GTA, Red Dead), and
 * from tabletop encounter tables that remember.
 *
 * Who does what:
 * - Check-ups keep a small set ready, written for this world: what the player would notice, a trail of finds, what is
 *   really behind it (hidden), and how it comes back if let go.
 * - Code picks the moment: only in a calm or stalled scene, with nothing planned coming in, a while after the last
 *   one, and on a roll. The quick check confirms it fits where the player is.
 * - The narrator gets only what reaches the player: the notice, then one find at a time while the player follows.
 *   It never gets what is behind it, so it can't blurt it out or decide it.
 * - The quick check notes what the player did: walked past, looked, or followed. Something let go fades, or comes
 *   back once, closer. One with teeth that the player follows calls a check-up, which grows it into a storyline.
 */
export type HappeningTone = 'funny' | 'warm' | 'sad' | 'eerie' | 'tense' | 'strange';
/** ready: waiting to be used. out: brought in. following: the player went after it. grown: it became a storyline. */
export type HappeningStatus = 'ready' | 'out' | 'following' | 'grown' | 'done' | 'dropped';
export interface Happening {
  id: string;
  /** What reaches the player at the edge of a scene. Narrator-safe. */ notice: string;
  /** Things to find, each a little further in, given one at a time while the player follows. Narrator-safe. */ trail: string[];
  /** What is really going on, and who is behind it. Hidden. */ behind: string;
  /** How it comes back if the player lets it go: closer, with more at stake. Narrator-safe. */ again: string;
  /** The kinds of places it can happen. */ where: string;
  tone: HappeningTone; size: 'small' | 'teeth';
  /** Rare: it comes right into the scene and can't be ignored. Only used when the story has stalled. */ loud?: true;
  /** Ids of people and storylines it touches. */ ties: string[];
  status: HappeningStatus;
  /** The storyline it grew into. */ thread?: string;
  // Code-owned: a model can't set these.
  /** The reply it was brought in at. */ at?: number;
  /** The reply the narrator showed it. */ shownAt?: number;
  /** How far the player went with it. */ engaged?: 'looked' | 'followed';
  /** How many finds of its trail the player has had. */ found?: number;
  /** The reply of the last find. */ foundAt?: number;
  /** Coming back: not before this reply. */ back?: number;
  /** This is its return; it doesn't come back again. */ returning?: true;
  /** Times it was brought in and the narrator didn't show it. */ missed?: number;
  /** The reply it finished. */ endAt?: number;
}
export const ROADSIDE = Object.freeze({
  /** At most this many kept, ready ones included. */ max: 12,
  minimum: 3,
  /** Ready ones kept at a time; check-ups keep three to five. */ ready: 5,
  /** Finished ones kept, so check-ups don't repeat them. */ finished: 6,
  trail: 4,
  /** Replies from one happening being brought in to the next being considered, and before the first. */ gap: 10,
  /** The roll, on a reply that allows one. With the gap and how often scenes are calm, about one every 15 to 25 replies. */ chance: 0.25,
  /** Replies the narrator has to show one before it is put back. */ wait: 2,
  /** Replies after it is shown in which the player can still take it up. */ window: 3,
  /** Replies before one that was let go can come back. */ returnGap: 15,
  /** Something only walked past comes back this often; something looked at always does. */ ignoredReturn: 1 / 3,
  /** Replies the end of a trail waits for its storyline before the narrator is left to carry it. */ hold: 6,
});
export const TONES: readonly HappeningTone[] = ['funny', 'warm', 'sad', 'eerie', 'tense', 'strange'];
const STATUSES: readonly HappeningStatus[] = ['ready', 'out', 'following', 'grown', 'done', 'dropped'];
const CODE = ['at', 'shownAt', 'engaged', 'found', 'foundAt', 'back', 'returning', 'missed', 'endAt'] as const;
/** On by default; the player can turn it off for a chat. */
export const happeningsOn = (prefs: { happenings?: boolean } | undefined) => prefs?.happenings !== false;

type Raw = Record<string, unknown>;
const record = (v: unknown): Raw => v && typeof v === 'object' && !Array.isArray(v) ? v as Raw : {};
const array = (v: unknown): unknown[] => Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v];
const plain = (v: unknown, max: number) => {
  const s = (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '').replace(/<\s*\/?\s*[a-z][a-z0-9:-]*(?:\s[^>]*|\/?)>/gi, ' ').replace(/\{\{|\}\}|<%|%>/g, '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : `${s.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
};
const slug = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 41).replace(/-+$/, '');
const count = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000 ? v : undefined;
const truthy = (v: unknown) => v === true || /^(true|yes|1)$/i.test(String(v ?? ''));
const end = (text: string) => `${text.trim().replace(/[.!?]+$/, '')}.`;
const clip = (text: string, max: number) => { const t = text.trim().replace(/[.!?]+$/, ''); return t.length <= max ? t : `${t.slice(0, max).replace(/\s+\S*$/, '')}…`; };
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

const TONE_WORDS: Record<string, HappeningTone> = { comic: 'funny', comedic: 'funny', silly: 'funny', light: 'funny', sweet: 'warm', kind: 'warm', cozy: 'warm', tender: 'warm', sombre: 'sad', somber: 'sad', melancholy: 'sad', tragic: 'sad', creepy: 'eerie', spooky: 'eerie', uncanny: 'eerie', ominous: 'eerie', dark: 'tense', dangerous: 'tense', violent: 'tense', tense: 'tense', weird: 'strange', odd: 'strange', curious: 'strange', mysterious: 'strange' };
const STATUS_WORDS: Record<string, HappeningStatus> = { waiting: 'ready', planned: 'ready', new: 'ready', active: 'out', shown: 'out', offered: 'out', followed: 'following', pursuing: 'following', storyline: 'grown', thread: 'grown', finished: 'done', over: 'done', closed: 'done', ended: 'done', retired: 'dropped', cancelled: 'dropped', canceled: 'dropped', skipped: 'dropped' };
/** Code-owned fields kept from a saved or quick-checked happening. */
function codeOf(h: Raw): Partial<Happening> {
  const out: Partial<Happening> = {};
  for (const key of ['at', 'shownAt', 'found', 'foundAt', 'back', 'missed', 'endAt'] as const) { const n = count(h[key]); if (n !== undefined) out[key] = n; }
  if (h.engaged === 'looked' || h.engaged === 'followed') out.engaged = h.engaged;
  if (h.returning === true) out.returning = true;
  return out;
}
const without = (h: Happening): Happening => { const out = { ...h } as Raw; for (const key of CODE) delete out[key]; return out as unknown as Happening; };
const codeFields = (h: Happening): Partial<Happening> => { const out: Raw = {}; for (const key of CODE) if (h[key] !== undefined) out[key] = h[key]; return out as Partial<Happening>; };

/** As a model wrote them: small slips repaired the same way every time. */
export function tidyHappenings(value: unknown, who: Map<string, string>, threads: Map<string, string>): Happening[] | undefined {
  if (value === undefined || value === null) return undefined;
  const seen = new Set<string>(), out: Happening[] = [];
  for (const raw of array(value)) {
    const h = record(raw), notice = plain(h.notice ?? h.hook ?? h.text, 300);
    if (!notice) continue;
    let id = slug(h.id) || slug(notice).slice(0, 30) || `happening-${out.length + 1}`, n = 2;
    while (seen.has(id)) id = `${id.slice(0, 37)}-${n++}`;
    seen.add(id);
    const trail = array(h.trail ?? h.finds).map(x => plain(typeof x === 'string' ? x : record(x).text, 300)).filter(Boolean).slice(0, ROADSIDE.trail);
    const toneWord = slug(h.tone), tone = TONES.includes(toneWord as HappeningTone) ? toneWord as HappeningTone : TONE_WORDS[toneWord] ?? 'strange';
    const size = /teeth|big|large|major|serious|danger|dark/i.test(plain(h.size, 30)) ? 'teeth' as const : 'small' as const;
    const ties = [...new Set(array(h.ties).map(x => who.get(slug(x)) ?? threads.get(slug(x))).filter((x): x is string => !!x))].slice(0, 4);
    const statusWord = slug(h.status), status = STATUSES.includes(statusWord as HappeningStatus) ? statusWord as HappeningStatus : STATUS_WORDS[statusWord] ?? 'ready';
    const thread = threads.get(slug(h.thread));
    out.push({ id, notice, trail, behind: plain(h.behind ?? h.truth ?? h.secret, 600), again: plain(h.again ?? h.returns, 300), where: plain(h.where, 160), tone, size, ...(truthy(h.loud) ? { loud: true as const } : {}),
      ties, status, ...(thread ? { thread } : {}), ...codeOf(h) });
  }
  // Too many: the oldest finished ones go first, then the last ready ones. What is in play always stays.
  while (out.length > ROADSIDE.max) {
    const at = out.findIndex(h => h.status === 'done' || h.status === 'dropped');
    const ready = out.map(h => h.status).lastIndexOf('ready');
    const cut = at >= 0 ? at : ready >= 0 ? ready : out.length - 1;
    out.splice(cut, 1);
  }
  return out;
}

/** The strict check, for anything saved or about to be. */
export function validateHappenings(value: unknown, personIds: Set<string>, threadIds: Set<string>): Happening[] {
  if (!Array.isArray(value)) throw new NotebookError('happenings must be a list.');
  if (value.length > ROADSIDE.max) throw new NotebookError(`happenings has more than ${ROADSIDE.max} items. Drop some that are done.`);
  const ids = new Set<string>();
  return value.map((raw, i) => {
    const h = record(raw), path = `happenings[${i}]`;
    if (typeof h.id !== 'string' || !ID.test(h.id)) throw new NotebookError(`${path}.id must be a short id of lowercase letters, numbers, and hyphens.`);
    if (ids.has(h.id)) throw new NotebookError('happenings has repeated ids.');
    ids.add(h.id);
    const text = (v: unknown, key: string, max: number, required = false) => {
      if (v !== undefined && v !== null && typeof v !== 'string') throw new NotebookError(`${path}.${key} must be text.`);
      const s = plain(v, max + 1);
      if (s.length > max) throw new NotebookError(`${path}.${key} is longer than ${max} characters. Keep it shorter.`);
      if (required && !s) throw new NotebookError(`${path}.${key} is required.`);
      return s;
    };
    const trail = array(h.trail);
    if (trail.length > ROADSIDE.trail) throw new NotebookError(`${path}.trail has more than ${ROADSIDE.trail} finds.`);
    const status = STATUSES.includes(h.status as HappeningStatus) ? h.status as HappeningStatus : h.status === undefined ? 'ready' : (() => { throw new NotebookError(`${path}.status must be one of: ${STATUSES.join(', ')}.`); })();
    return {
      id: h.id, notice: text(h.notice, 'notice', 300, true), trail: trail.map((x, j) => text(x, `trail[${j}]`, 300, true)), behind: text(h.behind, 'behind', 600), again: text(h.again, 'again', 300), where: text(h.where, 'where', 160),
      tone: TONES.includes(h.tone as HappeningTone) ? h.tone as HappeningTone : 'strange', size: h.size === 'teeth' ? 'teeth' : 'small', ...(h.loud === true ? { loud: true as const } : {}),
      ties: [...new Set(array(h.ties).filter((x): x is string => typeof x === 'string' && (personIds.has(x) || threadIds.has(x))))].slice(0, 4),
      status, ...(typeof h.thread === 'string' && threadIds.has(h.thread) ? { thread: h.thread } : {}), ...codeOf(h),
    };
  });
}

const finished = (h: Happening, threads: Thread[]) => h.status === 'done' || h.status === 'dropped' || (h.status === 'grown' && !threads.some(t => t.id === h.thread && t.status !== 'closed'));
/** Keep the list short: the first few ready ones, the latest few finished ones, and everything in play. */
function trim(list: Happening[], threads: Thread[]): Happening[] {
  const ready = list.filter(h => h.status === 'ready').sort((a, b) => Number(usable(b)) - Number(usable(a)));
  const done = list.filter(h => finished(h, threads));
  const drop = new Set([...ready.slice(ROADSIDE.ready), ...done.slice(0, Math.max(0, done.length - ROADSIDE.finished))]);
  return list.filter(h => !drop.has(h)).slice(-ROADSIDE.max);
}
/**
 * A check-up's happenings, laid onto what came before. The model writes and drops ready ones, grows one the player
 * is following into a storyline, and may adjust what is behind one in play (the chat wins). It can't reset one in play,
 * bring a finished one back, change what the narrator was already given, or touch the code-owned fields.
 */
export function mergeHappenings(previous: Happening[] | undefined, revised: Happening[] | undefined, threads: Thread[]): Happening[] | undefined {
  if (!previous && !revised) return undefined;
  const before = previous ?? [], given = revised ?? [], threadIds = new Set(threads.map(t => t.id));
  const out: Happening[] = before.map(old => {
    const next = given.find(h => h.id === old.id);
    if (!next) return old;
    if (old.status === 'ready') {
      const { thread: _t, ...fresh } = without(next);
      return { ...fresh, status: next.status === 'dropped' ? 'dropped' : 'ready', ...codeFields(old) };
    }
    // What the narrator has already been given stays as it was: the notice, and the finds up to the next one.
    const shown = old.status === 'following' ? (old.found ?? 0) + 1 : old.status === 'out' && old.shownAt !== undefined ? 1 : 0;
    const lock = Math.min(old.trail.length, shown);
    const rest = next.trail.length > lock ? next.trail.slice(lock) : old.trail.slice(lock);
    const trail = [...old.trail.slice(0, lock), ...rest].slice(0, ROADSIDE.trail);
    let status = old.status, thread = old.thread;
    // Growing it is the one move a check-up makes on one in play: a storyline that exists, named in "thread".
    if (old.status === 'following' && next.thread && threadIds.has(next.thread)) { status = 'grown'; thread = next.thread; }
    else if (old.status === 'following' && next.status === 'done') status = 'done';
    return { ...old, trail, behind: next.behind || old.behind, again: next.again || old.again, status, ...(thread ? { thread } : {}) };
  });
  for (const h of given) if (!before.some(o => o.id === h.id) && h.status !== 'dropped') { const { thread: _t, ...rest } = without(h); out.push({ ...rest, status: 'ready' }); }
  return trim(out, threads);
}

/** Happenings that just grew into a storyline: the player is in it, and its first step picks up at once. */
export function growHappenings(previous: Notebook, merged: Notebook): Notebook {
  const grown = (merged.happenings ?? []).filter(h => h.status === 'grown' && h.thread && !(previous.happenings ?? []).some(o => o.id === h.id && o.status === 'grown'));
  if (!grown.length) return merged;
  const ids = new Set(grown.map(h => h.thread!));
  return { ...merged, threads: merged.threads.map(t => {
    if (!ids.has(t.id)) return t;
    const first = t.steps.findIndex(s => s.status === 'waiting');
    return { ...t, involved: true, steps: t.steps.map((s, i) => i === first ? { ...s, afterHours: 0, now: true as const } : s) };
  }) };
}
/** A model's happenings, without the fields only code may set. */
export const withoutHappeningTimes = (list: Happening[] | undefined) => list?.map(without);
/** A player's edit: anything may change, but the recorded replies stay with their ids. */
export function carryHappeningTimes(previous: Happening[] | undefined, edited: Happening[] | undefined): Happening[] | undefined {
  return edited?.map(h => { const old = previous?.find(o => o.id === h.id); return old ? { ...without(h), ...codeFields(old) } : without(h); });
}
/**
 * A check-up that ran while the chat went on was written from an older version. Happenings the quick check moved on
 * meanwhile (brought one in, the player followed, another find) keep that progress, unless the check-up finished them.
 */
export function carryProgress(result: Notebook, newer: Notebook | undefined): Notebook {
  if (!result.happenings || !newer?.happenings) return result;
  const rank: Record<HappeningStatus, number> = { ready: 0, out: 1, following: 2, grown: 3, done: 3, dropped: 3 };
  const ahead = (a: Happening, b: Happening) => rank[a.status] > rank[b.status] || (a.status === b.status && ((a.found ?? 0) > (b.found ?? 0) || (a.shownAt !== undefined && b.shownAt === undefined) || (a.at ?? -1) > (b.at ?? -1) || (!!a.engaged && !b.engaged)));
  let changed = false;
  const happenings = result.happenings.map(h => {
    const later = newer.happenings!.find(o => o.id === h.id);
    if (!later || rank[h.status] === 3 || !ahead(later, h)) return h;
    changed = true;
    return { ...h, status: later.status, ...codeFields(later), ...(later.thread ? { thread: later.thread } : {}) };
  });
  return changed ? { ...result, happenings } : result;
}

/** An empty trail can never be offered. Don't let a partial answer fill the set forever. */
function usable(h: Happening) { return h.status === 'ready' && (h.trail.length > 0 || !!h.returning); }
export function readyCount(list?: Happening[], sandbox = false): number {
  return (list ?? []).filter(h => usable(h) && (!sandbox || !h.loud)).length;
}
export function happeningsNeeded(list?: Happening[], sandbox = false): number {
  return Math.max(0, ROADSIDE.minimum - readyCount(list, sandbox));
}

/** The one in play, if any: brought in, or being followed and not yet a storyline. */
export function activeHappening(notebook: Notebook): Happening | undefined {
  return (notebook.happenings ?? []).find(h => h.status === 'out' || h.status === 'following');
}
/**
 * Whether to try one after this reply, and which. Code decides when, the quick check confirms it fits: nothing in
 * play, a while since the last, not in the opening stretch, and a roll. A loud one only when the story has stalled.
 * Tones rotate, and something coming back goes first.
 */
export function chooseHappening(notebook: Notebook, reply: number, random: () => number, sandbox = false, recent: string[] = []): Happening | null {
  const list = notebook.happenings ?? [];
  if (!list.length || activeHappening(notebook) || reply < ROADSIDE.gap) return null;
  const last = Math.max(-Infinity, ...list.map(h => h.at ?? -Infinity));
  if (reply - last < ROADSIDE.gap) return null;
  const stalled = notebook.rhythm === 'stalled';
  const ready = list.filter(h => usable(h) && (h.back === undefined || h.back <= reply) && (!h.loud || (!sandbox && stalled)));
  if (!ready.length || random() >= ROADSIDE.chance) return null;
  const lastTone = [...list].filter(h => h.at !== undefined).sort((a, b) => b.at! - a.at!)[0]?.tone;
  // Compare what actually appeared, including the narrator's own devices. A deliberate return can still pay off.
  const seen = list.filter(h => h.shownAt !== undefined && reply - h.shownAt <= 40).map(h => h.notice);
  const different = ready.filter(h => !repeated(h.notice, [...seen, ...recent]));
  const choices = different.length ? different : ready;
  const returning = ready.filter(h => h.returning), fresh = choices.filter(h => h.tone !== lastTone);
  const pool = returning.length ? returning : fresh.length ? fresh : choices;
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}
/** Bring one in with the next reply. */
export function offerHappening(notebook: Notebook, id: string, reply: number): Notebook {
  return { ...notebook, happenings: (notebook.happenings ?? []).map(h => {
    if (h.id !== id) return h;
    const { shownAt: _s, engaged: _e, found: _f, foundAt: _fa, back: _b, ...rest } = h;
    return { ...rest, status: 'out' as const, at: reply };
  }) };
}

export type HappeningMark = { kind: 'happening'; id: string; what: 'shown' | 'engage' | 'found' | 'still' | 'fits' };
const ENGAGE: Record<'ignored' | 'looked' | 'followed', string> = {
  ignored: 'They paid it no attention, or carried on with what they were doing.',
  looked: 'They noticed it, asked about it, or looked closer, but did not go after it.',
  followed: 'They went after it: followed it, went to see, or set off toward it.',
};
/** What the quick check asks about the one in play, and about one that might come in next. */
export function happeningQuestions(notebook: Notebook, reply: number, pick?: Happening | null): { questions: Record<string, DecisionQuestion>; marks: Record<string, HappeningMark> } {
  const questions: Record<string, DecisionQuestion> = {}, marks: Record<string, HappeningMark> = {};
  const h = activeHappening(notebook);
  const said = (x: Happening) => x.returning && x.again ? x.again : x.notice;
  if (h?.status === 'out' && h.shownAt === undefined) {
    questions.roadside_shown = { type: 'noul', instructions: `Does the latest reply show this happening, even briefly or at the edge of the scene? ${said(h)}`,
      criteria: { true: 'It happens in the latest reply, in this form or close to it.', false: 'It does not appear.' } };
    marks.roadside_shown = { kind: 'happening', id: h.id, what: 'shown' };
  } else if (h?.status === 'out' && h.shownAt !== undefined && reply > h.shownAt) {
    questions.roadside_engage = { type: 'choice', instructions: `Earlier this came up near the player: ${said(h)} In their latest message, what did the player's character do about it?`, criteria: ENGAGE };
    marks.roadside_engage = { kind: 'happening', id: h.id, what: 'engage' };
    if (h.trail[0]) { questions.roadside_found = { type: 'noul', instructions: `Does the latest reply show this to the player? ${h.trail[0]}`, criteria: { true: 'Yes, they find it or see it in the latest reply.', false: 'No.' } }; marks.roadside_found = { kind: 'happening', id: h.id, what: 'found' }; }
  } else if (h?.status === 'following') {
    const next = h.trail[h.found ?? 0];
    if (next) { questions.roadside_found = { type: 'noul', instructions: `Does the latest reply show this to the player? ${next}`, criteria: { true: 'Yes, they find it or see it in the latest reply.', false: 'No.' } }; marks.roadside_found = { kind: 'happening', id: h.id, what: 'found' }; }
    questions.roadside_still = { type: 'noul', instructions: `The player's character has been going after this: ${said(h)} After the latest exchange, are they still going after it?`,
      criteria: { true: 'Yes, they are still on it, or have only paused.', false: 'No, they turned away from it or gave it up.' } };
    marks.roadside_still = { kind: 'happening', id: h.id, what: 'still' };
  }
  if (pick && !h) {
    questions.roadside_fits = { type: 'noul', instructions: `Where the player is now and what is going on there, could this believably happen nearby in the next reply, ${pick.loud ? 'coming right into the scene' : 'at the edge of the scene'}, without interrupting anything important? ${said(pick)}${pick.where ? ` It suits: ${pick.where}.` : ''}`,
      criteria: { true: 'Yes, it fits here and now.', false: 'No: it would not fit this place, or the moment is wrong for it.' } };
    marks.roadside_fits = { kind: 'happening', id: pick.id, what: 'fits' };
  }
  return { questions, marks };
}

const yes = (a: DecisionAnswer | undefined) => a?.type === 'noul' && a.noul >= 0.7;
const no = (a: DecisionAnswer | undefined) => a?.type === 'noul' && a.noul <= 0.3;
export interface HappeningOutcome { notebook: Notebook; changed: boolean; /** One with teeth the player just went after: a check-up grows it. */ followed?: string; /** The one that might come in next fits the scene. */ fits?: string }
/** The quick check's answers about happenings, applied. Only ever moves them forward. */
export function applyHappenings(notebook: Notebook, marks: Record<string, { kind: string }>, result: DecisionResult, reply: number, random: () => number, movedOn = false): HappeningOutcome {
  const answers = result.answers as Record<string, DecisionAnswer>;
  const mine = Object.entries(marks).filter((e): e is [string, HappeningMark] => e[1].kind === 'happening');
  const out: HappeningOutcome = { notebook, changed: false };
  const fits = mine.find(([, m]) => m.what === 'fits');
  if (fits && yes(answers[fits[0]])) out.fits = fits[1].id;
  const id = mine.find(([, m]) => m.what !== 'fits')?.[1].id, h0 = id ? notebook.happenings?.find(x => x.id === id) : activeHappening(notebook);
  if (!h0 || (h0.status !== 'out' && h0.status !== 'following')) return out;
  let h: Happening = structuredClone(h0);
  const key = (what: HappeningMark['what']) => mine.find(([, m]) => m.what === what)?.[0];
  const answer = (what: HappeningMark['what']) => { const k = key(what); return k ? answers[k] : undefined; };
  const finish = () => { h.status = 'done'; h.endAt = reply; };
  if (h.status === 'out' && h.shownAt === undefined) {
    if (yes(answer('shown'))) h.shownAt = reply;
    else if (movedOn) {
      // Its fit was judged for the old scene. Put it back without charging the narrator a miss.
      h.status = 'ready';
      h.back = reply + ROADSIDE.gap;
    } else if (reply - (h.at ?? reply) >= ROADSIDE.wait) {
      // The narrator didn't take it. It goes back for another time, once; after that it is let go.
      h.missed = (h.missed ?? 0) + 1;
      if (h.missed >= 2) { h.status = 'dropped'; h.endAt = reply; } else { h.status = 'ready'; h.back = reply + Math.ceil(ROADSIDE.gap / 2); }
    } else return out;
  } else if (h.status === 'out' && h.shownAt !== undefined) {
    if (reply <= h.shownAt) return out;
    const a = answer('engage'), choice = a?.type === 'choice' && a.confidence >= 0.6 ? a.choice : '';
    if (choice === 'followed') {
      h.status = 'following'; h.engaged = 'followed'; h.found = yes(answer('found')) ? 1 : 0; if (h.found) h.foundAt = reply;
      if (h.size === 'small' && h.found >= h.trail.length) finish();
      else if (h.size === 'teeth') out.followed = h.id;
    } else {
      if (choice === 'looked') h.engaged = 'looked';
      if (movedOn && choice === 'ignored') finish();
      else if (reply - h.shownAt >= ROADSIDE.window) {
        // Let go: something looked at comes back, something walked past now and then. Each comes back once.
        if (h.again && !h.returning && (h.engaged === 'looked' || random() < ROADSIDE.ignoredReturn)) {
          const { shownAt: _s, engaged: _e, found: _f, foundAt: _fa, ...rest } = h;
          h = { ...rest, status: 'ready', returning: true, back: reply + ROADSIDE.returnGap };
        } else finish();
      } else if (choice !== 'looked') return out;
    }
  } else if (h.status === 'following') {
    if (yes(answer('found')) && (h.found ?? 0) < h.trail.length) { h.found = (h.found ?? 0) + 1; h.foundAt = reply; }
    if (no(answer('still'))) finish();
    else if (h.size === 'small' && (h.found ?? 0) >= h.trail.length) finish();
    // The end of a trail waits for its storyline, but not forever: then the narrator carries it.
    else if (h.size === 'teeth' && (h.found ?? 0) >= h.trail.length && !h.thread && reply - (h.foundAt ?? reply) >= ROADSIDE.hold) finish();
  }
  if (JSON.stringify(h) === JSON.stringify(h0)) return out;
  return { ...out, changed: true, notebook: { ...notebook, happenings: (notebook.happenings ?? []).map(x => x.id === h.id ? h : x) } };
}

/**
 * What the narrator is told about the one in play. Only ever what reaches the player: the notice, then one find at a
 * time. Never what is behind it. `offer` is false when this reply has other business (a guided swipe, a codeword):
 * then nothing new comes in, but a trail the player is on still gets its next find.
 */
export function happeningLines(notebook: Notebook, reply: number, options: { offer: boolean; mystery: boolean; sandbox?: boolean }): string[] {
  const h = activeHappening(notebook);
  if (!h) return [];
  const short = clip(h.returning && h.again ? h.again : h.notice, 120), notMystery = options.mystery ? ' It has nothing to do with the mystery.' : '';
  if (h.status === 'out' && h.shownAt === undefined) {
    if (!options.offer || (notebook.rhythm !== 'calm' && notebook.rhythm !== 'stalled') || reply - (h.at ?? reply) >= ROADSIDE.wait) return [];
    const loud = !options.sandbox && (h.loud || h.returning) && notebook.rhythm === 'stalled';
    if (loud) return [`Something bursts into the scene now: ${end(h.returning && h.again ? h.again : h.notice)} It can't be ignored, but what the player does about it is theirs. I don't explain it or settle it in this reply.${notMystery}`];
    if (h.returning && h.again) return [`Something from earlier comes back, closer this time, if it fits now: ${end(h.again)} I show only this much; what the player does about it is theirs.${notMystery}`];
    return [`Something at the edge of the scene: ${end(h.notice)} Unless the player has moved on or the moment has changed, I show just that in passing: I don't explain it, nobody goes after it, and the scene carries on. Someone with the player may notice it too, but whether to follow it is the player's choice.${notMystery}`];
  }
  if (h.status === 'out') {
    if (reply - (h.shownAt ?? reply) >= ROADSIDE.window || !h.trail[0]) return [];
    return [`If the player goes after what came up earlier (${short}), this is the first thing they find: ${end(h.trail[0])} I show only that, without explaining what it means. If they don't go after it, I leave it alone.`];
  }
  const found = h.found ?? 0;
  if (found < h.trail.length) return [`The player is following up on what came up earlier (${short}). What they find next, if they keep at it: ${end(h.trail[found])} I show only that: I don't explain what it means, skip ahead, or decide what is behind it. They can stop whenever they like.`];
  if (h.size === 'teeth' && !h.thread) return [`The player has followed what came up earlier (${short}) as far as it goes for now. I let the scene rest here: a threshold, something to take in, a choice about whether to go further. What lies beyond comes next; I don't invent it yet.`];
  return [];
}

/** Counts for Behind the scenes, from the quick check's recent answers. */
export function happeningRate(log: Array<{ ok: boolean; answers: Record<string, number | { choice: string; confidence: number }> }>, notebook: Notebook | undefined | null): { shown: number; looked: number; followed: number; grown: number } | null {
  let shown = 0, looked = 0, followed = 0;
  for (const r of log) {
    if (!r.ok) continue;
    const s = r.answers.roadside_shown, e = r.answers.roadside_engage;
    if (typeof s === 'number' && s >= 0.7) shown++;
    if (e && typeof e === 'object' && e.confidence >= 0.6) { if (e.choice === 'looked') looked++; if (e.choice === 'followed') followed++; }
  }
  const grown = (notebook?.happenings ?? []).filter(h => h.status === 'grown').length;
  return shown || looked || followed || grown ? { shown, looked, followed, grown } : null;
}

export const ROADSIDE_SHAPE = `"happenings": [{"id": "dogs-mill-road", "notice": "what reaches the player at the edge of a scene, as it reaches them: a sound, someone passing, a call for help, something out of place (narrator-safe, never an explanation)", "trail": ["what they find first if they go after it", "what they find next", "the last find: for a small one, its payoff; for one with teeth, a threshold where it becomes a storyline"], "behind": "what is really going on, who is behind it, and why (hidden)", "again": "how it comes back later if the player lets it go: closer, with more at stake (narrator-safe)", "where": "the kinds of places it can happen", "tone": "funny|warm|sad|eerie|tense|strange", "size": "small|teeth", "loud": false, "ties": ["ids of people or storylines it touches"], "status": "ready|dropped", "thread": "once one with teeth the player follows grows into a storyline: that thread's id"}]`;
export const ROADSIDE_WRITE = `- Happenings ("happenings"): small things that go on near the player in a quiet moment, which they can walk past or follow. Grimoire picks the moment and gives the narrator only the notice, then one find at a time if the player follows; you keep the set. Keep three to five with status "ready" that fit where the story is now and where it can go next; when fewer are ready, write new ones, and mark a ready one "dropped" once it no longer fits. Leave alone any that are not "ready", except as said below.
  - Each is a small story of its own, with someone behind it for reasons of their own. "notice" is only what reaches the player. "trail" is two to four things to find, each a little further in; finds are things discovered, never actions the player takes. For a small one the last find is its payoff (a laugh, a tip, a favor owed, a bit of gossip, a sad little truth); for one with teeth it is a threshold (a door, a name, a body) where it becomes a storyline.
  - Mix them: about two small for every one with teeth, and tones that vary. Finished ones stay in the list for a while: never repeat one of those, or the same kind of thing. At least one in three touches someone or something already in the story ("ties"); the rest bring in new people and places that make the world bigger, and some lead somewhere else, so following them takes the player out into the world.
  - Never something that solves the player's problems, hands them an answer, or turns up by convenient coincidence; never a clue to a mystery; never a stock opener (a hooded stranger, a mysterious letter, a dying man with a map). Prefer ordinary life with something off about it.
  - "loud" is rare, at most one in the set: it comes right into the scene and can't be ignored (a fire, a brawl spilling in, someone bursting through the door). It is only used when the story has stalled.
`;
export const ROADSIDE_GROW = `  - One with teeth that the player is following (status "following"): they chose to go after it, so grow it into a side storyline now. Add a thread built from its "behind", whose first step picks up at the very next unseen find (the player has seen "found" finds, zero if absent). Carry the remaining trail into the steps in order, without replaying or skipping ahead. If they reached the end, pick up there. Give it a cost, an "alone", and "involved": true. Then set the happening's "thread" to that thread's id and its status to "grown". Keep what the narrator has already shown; if the chat contradicts "behind", change "behind" to fit the chat.
`;
export const ROADSIDE_KEEP = ROADSIDE_WRITE + ROADSIDE_GROW + `  - When the player goes after something the narrator brought in on its own and it matters, treat it the same way: grow it into a side storyline with a hidden truth that fits everything shown so far.
  - One the player let go partway ("done" with finds given): what is behind it goes on without them. Consider an echo seed for how they hear of it.
`;
