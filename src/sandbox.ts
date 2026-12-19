import type { DecisionQuestion, DecisionResult } from 'lumiverse-spindle-types';
import type { Notebook, Preferences } from './notebook';

/** Story is the default for old notebooks. Both other choices leave the main arc asleep. */
export const storyMode = (p: Preferences) => p.planner !== 'preset' && p.planner !== 'sandbox';

/** One small change per place. Only "now" is available to the narrator, and only locally.
 * No permanent schedule or background timer. Story time and the chat branch are authoritative. */
export interface LocalLife {
  id: string;
  place: string;
  aliases: string[];
  people: string[];
  now: string;
  later: string;
  afterHours: number;
  since?: number;
}
export const MAX_PLACES = 12;
const clean = (v: unknown, limit: number) => typeof v === 'string' ? v.replace(/<[^>]*>|\{\{[^}]*\}\}|[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
const slug = (v: unknown) => clean(v, 80).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 41).replace(/^-|-$/g, '');
const words = (v: unknown) => Array.isArray(v) ? v : [];

/** Optional, soft validation. A bad place must never cost a second request or break a chat. */
export function readLife(raw: unknown, people: Set<string>): LocalLife[] {
  const places = new Map<string, LocalLife>();
  for (const v of words(raw)) {
    if (!v || typeof v !== 'object') continue;
    const place = clean(v.place, 90), id = slug(v.id) || slug(place), now = clean(v.now, 260);
    if (!id || !place || !now) continue;
    const later = clean(v.later, 260), hours = Number(v.afterHours);
    const timed = later && later !== now && Number.isFinite(hours) && hours > 0;
    places.set(id, { id, place, now, aliases: [...new Set(words(v.aliases).map(s => clean(s, 60)).filter(Boolean))].slice(0, 4),
      people: [...new Set(words(v.people).map(slug).filter(id => people.has(id)))].slice(0, 3),
      later: timed ? later : '', afterHours: timed ? Math.min(8760, Math.max(1, hours)) : 0,
      ...(Number.isFinite(v.since) && v.since >= 0 ? { since: v.since } : {}) });
  }
  return [...places.values()].slice(-MAX_PLACES);
}

/** A projected copy, never an edit to the notebook before a swipe. No reply-count shortcut. */
export function lifeAt(life: LocalLife[], hours: number): LocalLife[] {
  return life.map(p => p.later && p.since !== undefined && hours >= p.since + p.afterHours
    ? { ...p, now: p.later, later: '', afterHours: 0, since: p.since + p.afterHours } : p);
}

/** Merge by id. Old facts survive omission, a new decision supersedes the old one,
 * and echoing an unchanged entry cannot restart its clock or backdate a new plan. */
export function updateLife(previous: LocalLife[] = [], changes: LocalLife[] = [], hours: number): LocalLife[] {
  const map = new Map(lifeAt(previous, hours).map(p => [p.id, p]));
  for (const p of changes) {
    const old = previous.find(o => o.id === p.id);
    const matches = (a?: LocalLife) => a && p.now === a.now && p.later === a.later && p.afterHours === a.afterHours;
    const same = matches(old) || matches(map.get(p.id));
    if (same) {
      map.set(p.id, { ...map.get(p.id)!, aliases: p.aliases, people: p.people, place: p.place });
      continue;
    }
    map.delete(p.id);
    map.set(p.id, { ...p, since: hours });
  }
  return [...map.values()].slice(-MAX_PLACES);
}

const normalize = (s: string) => s.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Match whole names, prefer the most specific, and never guess between tied places. */
export function nearby(life: LocalLife[], location?: string): LocalLife | undefined {
  if (!location?.trim()) return;
  const here = ' ' + normalize(location) + ' ';
  const matches = life.map(p => ({ p, score: Math.max(0, ...[p.place, ...p.aliases].map(normalize)
    .map(name => name && here.includes(' ' + name + ' ') ? name.length : 0)) })).sort((a, b) => b.score - a.score);
  if (matches[0]?.score && matches[0].score !== matches[1]?.score) return matches[0].p;
}

/** Attached to the version of the chat the quick check actually read. */
export interface Visit {
  focus: 'free' | 'engaged' | 'following' | 'unsure';
  here: string;
  /** Only an affirmative reading of the reply counts as seen. */
  noticed?: string;
  pending?: string;
  retryAt?: number;
  retried?: boolean;
  cue?: number;
  /** A change from absorbed to exploring, even in a place the notebook has not met yet. */
  exploring?: number;
}

export function sandboxQuestions(book: Notebook, location?: string): Record<string, DecisionQuestion> {
  const q: Record<string, DecisionQuestion> = {
    focus: { type: 'choice', instructions: 'At the end of the exchange, what has the player chosen to spend time on? A short reply alone says nothing about boredom.',
      criteria: {
        engaged: 'Enjoying or occupied with the current activity, conversation, shopping, driving, affection, intimacy or quiet company. Let it breathe.',
        following: 'Actively pursuing an opportunity or lead they chose. Stay with it.',
        free: 'Arriving, exploring, looking around, waiting for something to react to, or genuinely out of things to do.',
      } },
  };
  if (!location && book.life?.length) q.local_place = { type: 'choice', instructions: 'Where is the player physically present at the end? A place only mentioned or planned does not count.',
    criteria: { elsewhere: 'Elsewhere or unclear', ...Object.fromEntries(book.life.map((p, i) => ['place_' + i, p.place])) } };
  return q;
}

export function visitAfter(book: Notebook, previous: Visit | undefined, result: DecisionResult | null, location: string | undefined, hours: number, reply: number, allow: boolean, checkCue = true): Visit {
  const focus = result?.answers.focus, place = result?.answers.local_place;
  const choice = focus?.type === 'choice' && focus.confidence >= .65 ? focus.choice : '';
  const life = lifeAt(book.life ?? [], hours);
  const local = location ? nearby(life, location) : place?.type === 'choice' && place.confidence >= .7
    ? life.find((_, i) => place.choice === 'place_' + i) : undefined;
  const here = local?.id ?? '';
  const visit: Visit = { focus: !result ? 'free' : choice === 'engaged' || choice === 'following' || choice === 'free' ? choice : 'unsure', here };
  if (!local) {
    if (allow && result && visit.focus === 'free' && (previous?.focus !== 'free' || previous.here)) visit.exploring = reply;
    return visit;
  }
  if (previous?.here === here) {
    if (previous.noticed === local.now) visit.noticed = local.now;
    if (previous.pending === local.now) {
      visit.pending = previous.pending;
      if (previous.retried) visit.retried = true;
      if (previous.retryAt !== undefined) visit.retryAt = previous.retryAt;
      const shown = result?.answers.local_shown;
      if (checkCue && previous.cue !== undefined && shown?.type === 'noul') {
        if (shown.noul >= .7) {
          visit.noticed = local.now;
          delete visit.pending;
        } else if (shown.noul <= .3 && !previous.retried) visit.retryAt = reply + 3;
      }
    }
  }
  if (allow && visit.focus === 'free' && !visit.noticed) {
    if (!visit.pending) { visit.pending = local.now; visit.cue = reply; }
    else if (visit.retryAt !== undefined && reply >= visit.retryAt) {
      visit.cue = reply;
      visit.retried = true;
      delete visit.retryAt;
    }
  }
  return visit;
}

export function localNow(book: Notebook, hours: number, location?: string, visit?: Visit) {
  const life = lifeAt(book.life ?? [], hours);
  return location ? nearby(life, location) : life.find(p => p.id === visit?.here);
}

/** Safe for the narrator and the optional deep look. No hidden reason, other location or future change. */
export function localDetail(book: Notebook, local: LocalLife) {
  const voice = book.people.find(p => p.status === 'active' && local.people.includes(p.id) && p.voice && normalize(local.now).includes(normalize(p.name)));
  return `Only if still at ${local.place}, let this be visible in passing unless the chat changed it: ${local.now}` +
    (voice ? ` If ${voice.name} speaks, their voice is ${voice.voice.slice(0, 120)}.` : '') +
    ' Leave it there if ignored. Never move it elsewhere or play it twice.';
}

/** Use the same local context for lore, recall and chat corrections. Otherwise dormant
 * Story goals still win retrieval and put the old plot back into the record keeper's input. */
export function sandboxContext(book: Notebook, location?: string, visit?: Visit): Notebook {
  const local = location ? nearby(book.life ?? [], location) : book.life?.find(p => p.id === visit?.here);
  const chosen = new Set(book.happenings?.filter(h => h.status === 'grown').map(h => h.thread));
  const question = [location || local?.place, local?.now].filter(Boolean).join(' ') || 'Life around the player';
  return { ...book, arc: { shape: 'conflict', stage: 'setup', main: '', turn: '' },
    story: { question, stakes: '', direction: '', hiddenTruth: [], twist: '', cameOut: book.story.cameOut },
    threads: book.threads.filter(t => chosen.has(t.id)), seeds: [], beats: [], life: undefined, happenings: undefined };
}
