import { personal, timeNext, peopleAt, MAX_OFFSCREEN, type Next, type Bonds } from './people';
import { readLife, updateLife, type LocalLife } from './sandbox';
import { absoluteHours, type StoryClock } from './clock';
import type { Alone } from './alone';
import { carryMysteryTimes, lockMystery, settleMystery, stampMystery, validateMystery, withoutMysteryTimes, type Mystery } from './mystery';
import { carryHappeningTimes, growHappenings, mergeHappenings, validateHappenings, withoutHappeningTimes, type Happening } from './roadside';

/**
 * The notebook: the story behind the chat. Written by a model, checked here.
 *
 * Model-written text is limited and plain. Timestamps (when a thread began,
 * when a step happened) belong to code, so a model can't rewrite history.
 */
export type Speed = 'urgent' | 'steady' | 'slow';
export type StepStatus = 'waiting' | 'shown' | 'offscreen' | 'skipped';
export type Rhythm = 'calm' | 'rising' | 'peak' | 'aftermath' | 'stalled';
export type Pace = 'auto' | 'quiet' | 'fast';
export interface Step { id: string; text: string; sign: string; afterHours: number; status: StepStatus; at?: number; /** Code-owned: how many replies the chat had when it happened. */ atReply?: number; /** Marked by a quick check; the next check-up confirms or corrects it. */ quick?: true; /** Code-owned: meant to arrive at once (an opening moment, a push), so no minimum gap. */ now?: true; /** The moment it needs, in concrete words (who is there, where, what came first, what kind of moment): it is offered once this is true, not on a clock. */ opening?: string; /** People who must be in the scene for it, by id. Checked in code, for free. */ with?: string[]; /** What it costs or complicates: the catch that comes with it. Shown to the narrator, so no secrets. */ cost?: string }
export interface Thread {
  id: string; title: string; speed: Speed; why: string; hint: string; people: string[];
  status: 'open' | 'paused' | 'closed'; closedReason: string; ifFollowed: string; ifIgnored: string;
  /** How it ended for the player, once closed. */ outcome?: 'won' | 'lost' | 'faded';
  /** A lost storyline leaves a mark: how it still shows, in narrator-safe words. */ scar?: string;
  steps: Step[]; startAt?: number; /** Code-owned: how many replies the chat had when the thread began. */ startReply?: number;
  /** One or two open questions play will answer, mostly through what the player does. The plan may press on them but never answer them in advance. */ stakes?: string[];
  /** How it ends if the player never takes part: three possible endings, and which one came up (code rolls it). */ alone?: Alone;
  /** The player character has taken part in it. Once true it stays true, and its ending is no longer rolled. */ involved?: boolean;
}
export interface Person {
  bonds?: Bonds;
  next?: Next;
  id: string; name: string; aliases: string[]; role: string; wants: string; doing: string; hint: string;
  /** How they talk, so the narrator gives each person a voice of their own. */ voice: string;
  /** What keeps them from being a stock type: a contradiction, a specific detail, a tie to the world. */ depth: string;
  /** For the few who matter most: a fuller character sheet, like a short card. No secrets, no appearance. */ sheet: string;
  /** The player's own description of this person, word for word. Code-owned: a model can't change it. */ own: string;
  /** When the narrator has let them slip (sounding like everyone else, or shrunk to one trait): a short, narrator-safe fix. Empty when they are fine. */ drift?: string;
  /** Code-owned: the reply the current drift fix was written at. It is shown for a while, then left to the next check-up. */ driftAt?: number;
  met: boolean; status: 'active' | 'gone';
}
export interface Beat { id: string; text: string; purpose: string; conditions: string; thread: string; intensity: 'low' | 'high'; status: 'possible' | 'happened' | 'dropped'; quick?: true }
/** A hidden truth the player has since learned. atReply is code-owned: the reply it came out at. */
export interface Revealed { text: string; atReply?: number }
export interface Story { question: string; stakes: string; direction: string; hiddenTruth: string[]; twist: string; /** Truths that came out: established now, no longer secret. */ cameOut: Revealed[] }
/**
 * The shape of the current arc. Conflict: setup, rising action, climax,
 * resolution. Kishōtenketsu: introduction (ki), development (shō), a turn
 * that casts what came before in a new light (ten), and bringing it together
 * (ketsu); no conflict is needed. The model picks the shape per arc.
 */
export type Shape = 'conflict' | 'kishotenketsu';
export const STAGES: Record<Shape, readonly string[]> = { conflict: ['setup', 'rising', 'climax', 'resolution'], kishotenketsu: ['ki', 'sho', 'ten', 'ketsu'] };
export interface Arc {
  shape: Shape; stage: string; /** Kishōtenketsu: what the turn is. Secret; the narrator learns it only at the turn. */ turn: string;
  /** The thread that is this part's main storyline: it carries the story question, and the note keeps it in front. */ main: string;
  /** Code-owned: the reply this part of the story began at. */ startReply?: number;
  /** Code-owned: this part opened the story, or a later chapter. Its opening stretch moves the main storyline briskly. */ opening?: 'story' | 'chapter';
}
/**
 * A breadcrumb: an ordinary-looking detail mentioned in passing now and paid
 * off later. The narrator sees only the detail when planting it; what it
 * means (the payoff) is shown only when it is time to pay it off.
 */
export interface Seed {
  id: string; detail: string; payoff: string; /** A thread id, a beat id, "turn", or empty. */ pays: string;
  /** echo: its story played out offscreen, and the player may hear of it in passing (the detail says how). */
  status: 'waiting' | 'planted' | 'paid' | 'echo' | 'dropped';
  /** Code-owned reply counts. */ plantedAt?: number; paidAt?: number; echoAt?: number;
  quick?: true;
}
/**
 * A lie that matters: an excuse, a cover story, a false name. Lies need upkeep, so they come back.
 * One the player character told is no secret to the narrator; one someone else told is.
 */
export interface Cover {
  id: string; /** "player", or the id of the person who told it. */ by: string;
  /** Ids of the people who were told it. */ told: string[];
  said: string; /** What it hides. */ hides: string;
  /** strained: someone has started to doubt it. exposed: it came apart, and can't be put back. */ status: 'holding' | 'strained' | 'exposed';
}
/**
 * Where things are in a building the story spends time in: its floors, their rooms, and what is next to what.
 * Plain words, no coordinates: enough that a kitchen doesn't turn up next to an upstairs bedroom.
 */
export interface Room { name: string; /** Other names the chat uses for it. */ aliases: string[]; /** Rooms beside it or reached straight from it. */ near: string[] }
export interface Floor { name: string; rooms: Room[] }
export interface Building { id: string; name: string; aliases: string[]; floors: Floor[] }
export interface Notebook {
  /** Local routines, kept separate from the main story. */ life?: LocalLife[];
  version: 1; story: Story; arc: Arc; people: Person[]; threads: Thread[]; beats: Beat[]; seeds: Seed[];
  covers: Cover[];
  buildings: Building[];
  events: string[]; clock: StoryClock; rhythm: Rhythm; summary: string;
  /** What this player seems to enjoy, read from how they play: what they chase, linger on, and skip. */ taste: string[];
  /** Where the story stands, in a few plain sentences for the player. No secrets, no plans. */ recap: string;
  /** A mystery the player can solve. Its answer is locked once written, and kept from the narrator while it is open. */ mystery?: Mystery;
  /** Small things that can happen near the player in a quiet moment, to ignore or follow. Older notebooks have none. */ happenings?: Happening[];
}
export type ShapeChoice = Shape | 'auto';
/** How big the story's world gets: close keeps it to a few places and people; wide keeps adding both; auto lets the card decide. */
export type StorySize = 'auto' | 'close' | 'wide';
export interface Preferences { tone: 'light' | 'balanced' | 'dark'; twist: boolean; /** The shape the story starts with; auto lets the model choose. */ shape: ShapeChoice; /** Keep that shape for every part of the story. */ lockShape: boolean; size: StorySize; /** What the player says they enjoy, in their own words. Comes before anything Grimoire works out. */ likes?: string; /** Write the story as a mystery the player can solve. */ mystery?: boolean; /** Story is the default. Sandbox keeps the world moving. My preset keeps the record. */ planner?: 'grimoire' | 'preset' | 'sandbox'; /** Independent focus on adult attraction and intimacy. */ goon?: boolean; /** Happenings around the player: on unless turned off. */ happenings?: boolean }
export const LIMITS = Object.freeze({ sheets: 6, sheet: 2000, own: 3000, people: 24, threads: 12, steps: 6, beats: 16, seeds: 12, events: 40, truths: 12, covers: 10, buildings: 8, floors: 6, rooms: 14, text: 600, short: 160 });

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const count = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000 ? v : undefined;

/**
 * When something happens is measured two ways: story hours, and replies.
 * Story time says what is plausible (a search party can't arrive in five
 * minutes). Replies say when the story should move: in a roleplay one story
 * day can be a hundred replies, and a thread must not sit silent that long.
 * A step is due when either has passed. `waits` is the most replies a step
 * waits, by the thread's speed.
 */
export type Waits = Record<Speed, number>;
export interface Moment { hours: number; reply?: number; waits?: Waits }
const moment = (now: number | Moment): Moment => typeof now === 'number' ? { hours: now } : now;
export type WaitSetting = 'short' | 'medium' | 'long';
export const WAITS: Record<WaitSetting, Waits> = {
  short: { urgent: 2, steady: 8, slow: 20 },
  medium: { urgent: 4, steady: 15, slow: 40 },
  long: { urgent: 6, steady: 30, slow: 80 },
};
/** Fast pace halves the waits. Quiet keeps them; it holds slower developments back in the note instead. */
export function waitsFor(setting: WaitSetting, pace: Pace): Waits {
  const base = WAITS[setting] ?? WAITS.medium, f = pace === 'fast' ? 0.5 : 1;
  return { urgent: Math.max(1, Math.ceil(base.urgent * f)), steady: Math.max(1, Math.ceil(base.steady * f)), slow: Math.max(1, Math.ceil(base.slow * f)) };
}
const record = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
/**
 * A notebook that failed the checks. `message` goes back to the model so it can
 * fix its reply; `safe` is shown in the panel and never names people or threads.
 */
export class NotebookError extends Error {
  readonly safe: string;
  constructor(message: string, safe?: string) { super(message); this.name = 'NotebookError'; this.safe = safe ?? message; }
}
// Validation messages name only field paths and limits, so they are safe to show.
const fail = (message: string): never => { throw new NotebookError(message); };
const failMerge = (message: string): never => { throw new NotebookError(message, 'A check-up tried to remove or undo part of the notebook.'); };

/** Plain text only: no prompt templates, no markup, no control characters. */
export function text(value: unknown, path: string, max: number = LIMITS.text, allowEmpty = true): string {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') fail(`${path} must be text.`);
  const result = (value as string).replace(/\s+/g, ' ').trim();
  if (!allowEmpty && !result) fail(`${path} is required.`);
  if (result.length > max) fail(`${path} is longer than ${max} characters. Keep it shorter.`);
  if (/\{\{|\}\}|<%|%>/.test(result)) fail(`${path} contains template markers. Use plain words.`);
  if (/<\s*\/?\s*[a-z][a-z0-9:-]*(?:\s[^>]*|\/?)>/i.test(result)) fail(`${path} contains HTML. Use plain words.`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result)) fail(`${path} contains control characters.`);
  return result;
}
function id(value: unknown, path: string): string {
  if (typeof value !== 'string' || !ID.test(value)) fail(`${path} must be a short id of lowercase letters, numbers, and hyphens.`);
  return value as string;
}
function list(value: unknown, path: string, max: number): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(`${path} must be a list.`);
  if ((value as unknown[]).length > max) fail(`${path} has more than ${max} items. Merge or close some.`);
  return value as unknown[];
}
function choice<T extends string>(value: unknown, options: readonly T[], path: string, fallback?: T): T {
  if (value === undefined && fallback) return fallback;
  if (!options.includes(value as T)) fail(`${path} must be one of: ${options.join(', ')}.`);
  return value as T;
}
function unique<T extends { id: string }>(items: T[], path: string): T[] {
  if (new Set(items.map(item => item.id)).size !== items.length) fail(`${path} has repeated ids.`);
  return items;
}
export function clock(value: unknown, path = 'clock'): StoryClock {
  const input = record(value);
  const day = input.day;
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 10_000_000) fail(`${path}.day must be a whole number.`);
  const hour = input.hour === null || input.hour === undefined ? null : input.hour;
  if (hour !== null && (typeof hour !== 'number' || hour < 0 || hour >= 24)) fail(`${path}.hour must be from 0 to 23, or null when unknown.`);
  return { day: day as number, hour: hour as number | null, label: text(input.label, `${path}.label`, LIMITS.short) };
}

/** Check a notebook as a model wrote it, or as saved. Code-owned times are kept only if they are numbers. */
export function validateNotebook(value: unknown): Notebook {
  const input = record(value), story = record(input.story);
  const people = unique(list(input.people, 'people', LIMITS.people).map((item, i): Person => {
    const p = record(item), path = `people[${i}]`;
    return {
      ...personal(p),
      id: id(p.id, `${path}.id`), name: text(p.name, `${path}.name`, 80, false),
      aliases: list(p.aliases, `${path}.aliases`, 8).map((a, j) => text(a, `${path}.aliases[${j}]`, 80, false)),
      role: text(p.role, `${path}.role`, LIMITS.short), wants: text(p.wants, `${path}.wants`), doing: text(p.doing, `${path}.doing`),
      hint: text(p.hint, `${path}.hint`), voice: text(p.voice, `${path}.voice`, 300), depth: text(p.depth, `${path}.depth`, 400), sheet: text(p.sheet, `${path}.sheet`, LIMITS.sheet), own: text(p.own, `${path}.own`, LIMITS.own), ...(typeof p.drift === 'string' && p.drift.trim() ? { drift: text(p.drift, `${path}.drift`, 300) } : {}), ...(Number.isInteger(p.driftAt) && (p.driftAt as number) >= 0 ? { driftAt: p.driftAt as number } : {}), met: p.met === true, status: choice(p.status, ['active', 'gone'] as const, `${path}.status`, 'active'),
    };
  }), 'people');
  let scheduled = 0;
  for (const person of people) if (person.next && ++scheduled > MAX_OFFSCREEN) delete person.next;
  if (people.filter(p => p.sheet).length > LIMITS.sheets) fail(`Write a sheet for at most ${LIMITS.sheets} people: the ones who matter most.`);
  const personIds = new Set(people.map(p => p.id));
  const threads = unique(list(input.threads, 'threads', LIMITS.threads).map((item, i): Thread => {
    const t = record(item), path = `threads[${i}]`;
    const steps = unique(list(t.steps, `${path}.steps`, LIMITS.steps).map((raw, j): Step => {
      const s = record(raw), at = s.at, after = s.afterHours, p = `${path}.steps[${j}]`;
      if (typeof after !== 'number' || !Number.isFinite(after) || after < 0 || after > 24 * 365) fail(`${p}.afterHours must be a number of story hours.`);
      return { id: id(s.id, `${p}.id`), text: text(s.text, `${p}.text`, LIMITS.text, false), sign: text(s.sign, `${p}.sign`), afterHours: after as number,
        status: choice(s.status, ['waiting', 'shown', 'offscreen', 'skipped'] as const, `${p}.status`, 'waiting'), ...(typeof at === 'number' && Number.isFinite(at) ? { at } : {}), ...(count(s.atReply) !== undefined ? { atReply: count(s.atReply) } : {}), ...(s.quick === true ? { quick: true as const } : {}), ...(s.now === true ? { now: true as const } : {}),
        ...(typeof s.opening === 'string' && s.opening.trim() ? { opening: s.opening.replace(/\s+/g, ' ').trim().slice(0, 240) } : {}),
        ...(typeof s.cost === 'string' && s.cost.trim() ? { cost: s.cost.replace(/\s+/g, ' ').trim().slice(0, 300) } : {}),
        ...(Array.isArray(s.with) && s.with.some(x => typeof x === 'string' && personIds.has(x)) ? { with: s.with.filter((x): x is string => typeof x === 'string' && personIds.has(x)).slice(0, 4) } : {}) };
    }), `${path}.steps`);
    const peopleIds = list(t.people, `${path}.people`, 8).map((x, j) => id(x, `${path}.people[${j}]`)).filter(x => personIds.has(x));
    return {
      id: id(t.id, `${path}.id`), title: text(t.title, `${path}.title`, LIMITS.short, false), speed: choice(t.speed, ['urgent', 'steady', 'slow'] as const, `${path}.speed`),
      why: text(t.why, `${path}.why`), hint: text(t.hint, `${path}.hint`), people: [...new Set(peopleIds)],
      status: choice(t.status, ['open', 'paused', 'closed'] as const, `${path}.status`, 'open'), closedReason: text(t.closedReason, `${path}.closedReason`, LIMITS.short),
      ifFollowed: text(t.ifFollowed, `${path}.ifFollowed`), ifIgnored: text(t.ifIgnored, `${path}.ifIgnored`), steps,
      ...(t.outcome === 'won' || t.outcome === 'lost' || t.outcome === 'faded' ? { outcome: t.outcome } : {}), ...(t.scar ? { scar: text(t.scar, `${path}.scar`, LIMITS.short) } : {}),
      ...(typeof t.startAt === 'number' && Number.isFinite(t.startAt) ? { startAt: t.startAt } : {}),
      ...(count(t.startReply) !== undefined ? { startReply: count(t.startReply) } : {}),
      ...(Array.isArray(t.stakes) && t.stakes.length ? { stakes: t.stakes.filter((q): q is string => typeof q === 'string' && !!q.trim()).slice(0, 2).map((q, j) => text(q, `${path}.stakes[${j}]`, 300)) } : {}),
      ...(t.alone && typeof t.alone === 'object' && !Array.isArray(t.alone) ? { alone: aloneOf(record(t.alone), `${path}.alone`) } : {}),
      ...(t.involved === true ? { involved: true } : {}),
    };
  }), 'threads');
  const threadIds = new Set(threads.map(t => t.id));
  const beats = unique(list(input.beats, 'beats', LIMITS.beats).map((item, i): Beat => {
    const b = record(item), path = `beats[${i}]`, thread = typeof b.thread === 'string' && threadIds.has(b.thread) ? b.thread : '';
    return { id: id(b.id, `${path}.id`), text: text(b.text, `${path}.text`, LIMITS.text, false), purpose: text(b.purpose, `${path}.purpose`), conditions: text(b.conditions, `${path}.conditions`),
      thread, intensity: choice(b.intensity, ['low', 'high'] as const, `${path}.intensity`, 'low'), status: choice(b.status, ['possible', 'happened', 'dropped'] as const, `${path}.status`, 'possible'), ...(b.quick === true ? { quick: true as const } : {}) };
  }), 'beats');
  const arcInput = record(input.arc), shape = choice(arcInput.shape, ['conflict', 'kishotenketsu'] as const, 'arc.shape', 'conflict');
  const stage = arcInput.stage === undefined ? STAGES[shape][0] : arcInput.stage;
  if (!STAGES[shape].includes(stage as string)) fail(`arc.stage must be one of: ${STAGES[shape].join(', ')}.`);
  const linkable = new Set([...threadIds, ...beats.map(b => b.id), 'turn']);
  const seeds = unique(list(input.seeds, 'seeds', LIMITS.seeds).map((item, i): Seed => {
    const s = record(item), path = `seeds[${i}]`, pays = typeof s.pays === 'string' && linkable.has(s.pays) ? s.pays : '';
    return { id: id(s.id, `${path}.id`), detail: text(s.detail, `${path}.detail`, LIMITS.short, false), payoff: text(s.payoff, `${path}.payoff`), pays,
      status: choice(s.status, ['waiting', 'planted', 'paid', 'echo', 'dropped'] as const, `${path}.status`, 'waiting'),
      ...(count(s.plantedAt) !== undefined ? { plantedAt: count(s.plantedAt) } : {}), ...(count(s.paidAt) !== undefined ? { paidAt: count(s.paidAt) } : {}), ...(count(s.echoAt) !== undefined ? { echoAt: count(s.echoAt) } : {}), ...(s.quick === true ? { quick: true as const } : {}) };
  }), 'seeds');
  const covers = unique((input.covers === undefined ? [] : list(input.covers, 'covers', LIMITS.covers)).map((item, i): Cover => {
    const c = record(item), path = `covers[${i}]`;
    const by = c.by === 'player' ? 'player' : typeof c.by === 'string' && personIds.has(c.by) ? c.by : fail(`${path}.by must be "player" or the id of someone in people.`);
    return { id: id(c.id, `${path}.id`), by, told: [...new Set(list(c.told, `${path}.told`, 8).filter((x): x is string => typeof x === 'string' && personIds.has(x)))],
      said: text(c.said, `${path}.said`, LIMITS.short, false), hides: text(c.hides, `${path}.hides`, LIMITS.short), status: choice(c.status, ['holding', 'strained', 'exposed'] as const, `${path}.status`, 'holding') };
  }), 'covers');
  const names = (v: unknown, path: string, max: number) => [...new Set(list(v ?? [], path, max).filter((x): x is string => typeof x === 'string').map(x => x.replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean))];
  const buildings = unique((input.buildings === undefined ? [] : list(input.buildings, 'buildings', LIMITS.buildings)).map((item, i): Building => {
    const b = record(item), path = `buildings[${i}]`;
    return { id: id(b.id, `${path}.id`), name: text(b.name, `${path}.name`, 80, false), aliases: names(b.aliases, `${path}.aliases`, 6),
      floors: list(b.floors, `${path}.floors`, LIMITS.floors).map((f, j) => { const fl = record(f), fp = `${path}.floors[${j}]`;
        return { name: text(fl.name, `${fp}.name`, 40, false), rooms: list(fl.rooms, `${fp}.rooms`, LIMITS.rooms).map((r, k) => { const rm = record(r), rp = `${fp}.rooms[${k}]`;
          return { name: text(rm.name, `${rp}.name`, 60, false), aliases: names(rm.aliases, `${rp}.aliases`, 6), near: names(rm.near, `${rp}.near`, 6) }; }) }; }) };
  }), 'buildings');
  return {
    version: 1,
    covers, buildings,
    arc: { shape, stage: stage as string, turn: text(arcInput.turn, 'arc.turn'), main: typeof arcInput.main === 'string' && threadIds.has(arcInput.main) ? arcInput.main : '',
      ...(count(arcInput.startReply) !== undefined ? { startReply: count(arcInput.startReply) } : {}), ...(arcInput.opening === 'story' || arcInput.opening === 'chapter' ? { opening: arcInput.opening } : {}) },
    seeds,
    story: { question: text(story.question, 'story.question', LIMITS.text, false), stakes: text(story.stakes, 'story.stakes'), direction: text(story.direction, 'story.direction'),
      hiddenTruth: list(story.hiddenTruth, 'story.hiddenTruth', LIMITS.truths).map((x, i) => text(x, `story.hiddenTruth[${i}]`, LIMITS.text, false)), twist: text(story.twist, 'story.twist'),
      // Older notebooks have none.
      cameOut: (story.cameOut === undefined ? [] : list(story.cameOut, 'story.cameOut', LIMITS.truths)).map((x, i): Revealed => {
        const r = typeof x === 'string' ? { text: x } : record(x);
        return { text: text(r.text, `story.cameOut[${i}].text`, LIMITS.text, false), ...(count(r.atReply) !== undefined ? { atReply: count(r.atReply) } : {}) };
      }) },
    people, threads, beats,
    events: list(input.events, 'events', LIMITS.events).map((x, i) => text(typeof x === 'string' ? x : record(x).text, `events[${i}]`, LIMITS.text, false)),
    clock: clock(input.clock), rhythm: choice(input.rhythm, ['calm', 'rising', 'peak', 'aftermath', 'stalled'] as const, 'rhythm', 'calm'),
    summary: text(input.summary, 'summary', LIMITS.short),
    taste: input.taste === undefined ? [] : [...new Set(list(input.taste, 'taste', 6).filter((x): x is string => typeof x === 'string').map(x => x.replace(/\s+/g, ' ').trim().slice(0, LIMITS.short)).filter(Boolean))],
    recap: input.recap === undefined ? '' : text(input.recap, 'recap', LIMITS.text),
    ...(input.mystery ? { mystery: validateMystery(input.mystery, personIds, threadIds) } : {}),
    ...(Array.isArray(input.life) ? { life: readLife(input.life, personIds) } : {}),
    ...(input.happenings !== undefined ? { happenings: validateHappenings(input.happenings, personIds, threadIds) } : {}),
  };
}

/**
 * Apply a model's revised notebook on top of the previous one.
 *
 * Nothing disappears quietly: every person and thread must still be there
 * (they can be marked gone or closed, with a reason), and something that
 * already happened can't un-happen. Code keeps the times it recorded.
 */
export function mergeRevision(previous: Notebook, revised: Notebook, now: number | Moment, options: { /** The player asked for a mystery: one may be added. */ newMystery?: boolean; /** Time at the end of a Sandbox check-up. */ worldAt?: number } = {}): Notebook {
  for (const person of previous.people) if (!revised.people.some(p => p.id === person.id)) failMerge(`Keep ${person.name} in the notebook (mark them gone if they have left the story).`);
  for (const thread of previous.threads) {
    const next = revised.threads.find(t => t.id === thread.id);
    if (!next) failMerge(`Keep the thread "${thread.title}" (close it with a reason if it is finished).`);
    if (next!.status === 'closed' && !next!.closedReason) failMerge(`Say why the thread "${thread.title}" closed.`);
    for (const step of thread.steps) {
      const after = next!.steps.find(s => s.id === step.id);
      if (!after) failMerge(`Keep step "${step.id}" of "${thread.title}".`);
      if ((step.status === 'shown' || step.status === 'offscreen') && after!.status === 'waiting' && !step.quick) failMerge(`Step "${step.id}" of "${thread.title}" already happened and can't go back to waiting.`);
    }
  }
  for (const cover of previous.covers) {
    const next = revised.covers.find(c => c.id === cover.id);
    if (!next) failMerge(`Keep the lie "${cover.id}" (mark it exposed if it came apart).`);
    if (cover.status === 'exposed' && next!.status !== 'exposed') failMerge(`The lie "${cover.id}" already came apart. Keep it exposed.`);
  }
  for (const beat of previous.beats) if (beat.status === 'happened' && !beat.quick && revised.beats.some(b => b.id === beat.id && b.status !== 'happened')) failMerge(`Beat "${beat.id}" already happened. Keep it marked as happened.`);
  for (const seed of previous.seeds) {
    const next = revised.seeds.find(s => s.id === seed.id);
    // A breadcrumb that was paid off or dropped is history, and old history is retired to make room.
    if (!next) { if (seed.status === 'paid' || seed.status === 'dropped') continue; failMerge(`Keep seed "${seed.id}" (mark it dropped if it no longer fits).`); }
    if (seed.status !== 'waiting' && next!.status === 'waiting' && !seed.quick) failMerge(`Seed "${seed.id}" was already planted and can't go back to waiting.`);
  }
  const fresh = withoutTimes(holdStage(previous, holdTurn(previous, revised), moment(now)));
  if (options.worldAt !== undefined) fresh.life = updateLife(previous.life, fresh.life, options.worldAt);
  else if (previous.life) fresh.life = previous.life;
  else delete fresh.life;
  // The player's own words about a person stay exactly as they wrote them.
  // A drift fix keeps the reply it was written at while it stays the same; a new one is stamped afresh.
  fresh.people = fresh.people.map(p => { const old = previous.people.find(x => x.id === p.id), { driftAt: _d, ...rest } = p;
    return { ...timeNext(rest, old, options.worldAt), own: old?.own ?? '', ...(p.drift && old?.drift === p.drift && old.driftAt !== undefined ? { driftAt: old.driftAt } : {}) }; });
  if (options.worldAt !== undefined) fresh.people = peopleAt(fresh, options.worldAt).people;
  // Something that came out can't go back to being secret.
  const lost = previous.story.cameOut.filter(r => !fresh.story.cameOut.some(x => sameText(x.text, r.text)));
  const story = { ...fresh.story, cameOut: carryRevealed(previous, [...fresh.story.cameOut, ...lost.map(({ text }) => ({ text }))]) };
  // The mystery's answer is locked: an update can find clues and judge guesses, never change what is true.
  const { mystery: _given, happenings: _h, ...rest } = fresh, mystery = lockMystery(previous.mystery, revised.mystery, options.newMystery === true);
  // Happenings: code owns what has happened with them; a check-up writes new ones and grows a followed one.
  const happenings = mergeHappenings(previous.happenings, fresh.happenings, fresh.threads);
  return growHappenings(previous, settleMystery(stamp({ ...rest, ...(mystery ? { mystery } : {}), ...(happenings ? { happenings } : {}), story, arc: carryArc(previous, fresh.arc), seeds: carrySeedTimes(previous, fresh.seeds), threads: fresh.threads.map(thread => {
    const old = previous.threads.find(t => t.id === thread.id);
    return { ...thread, ...carryAlone(old, thread), ...(old?.startAt !== undefined ? { startAt: old.startAt } : {}), ...(old?.startReply !== undefined ? { startReply: old.startReply } : {}), steps: thread.steps.map(step => {
      const before = old?.steps.find(s => s.id === step.id);
      // The rolled ending's words are code's: a model can't rewrite which way it went.
      if (step.id === ALONE_STEP_ID && before) step = { ...step, text: before.text, sign: before.sign };
      if (step.status === 'waiting') return before?.now && before.status === 'waiting' && step.afterHours === 0 ? { ...step, now: true as const } : step;
      return { ...step, ...(before?.at !== undefined ? { at: before.at } : {}), ...(before?.atReply !== undefined ? { atReply: before.atReply } : {}) };
    }) };
  }) }, now)));
}
const ALONE_STEP_ID = 'left-alone';
function aloneOf(a: Record<string, unknown>, path: string): Alone {
  const words = (v: unknown, p: string) => typeof v === 'string' ? v.trim().slice(0, 400) : (v === undefined || v === null ? '' : (() => { throw new NotebookError(`${p} must be text.`); })());
  const landed = a.landed === 'good' || a.landed === 'mixed' || a.landed === 'bad' ? a.landed : undefined;
  return { lean: a.lean === 'threat' ? 'threat' : 'ordinary', good: words(a.good, `${path}.good`), mixed: words(a.mixed, `${path}.mixed`), bad: words(a.bad, `${path}.bad`),
    ...(landed ? { landed } : {}), ...(typeof a.landedAt === 'number' && Number.isInteger(a.landedAt) && a.landedAt >= 0 ? { landedAt: a.landedAt } : {}) };
}
/**
 * Code owns which ending came up: a model's say is ignored, and once one has landed the endings are locked. Taking
 * part is for good: a later update can't make a storyline untouched again.
 */
function carryAlone(old: Thread | undefined, thread: Thread): Partial<Thread> {
  const out: Partial<Thread> = {};
  if (old?.alone?.landed) out.alone = old.alone;
  else if (thread.alone) { const { landed: _l, landedAt: _a, ...rest } = thread.alone; out.alone = rest; }
  else if (old?.alone) out.alone = old.alone;
  if (old?.involved || thread.involved) out.involved = true;
  return out;
}
/** For edits made by the player: anything may change, but recorded times stay with their ids. */
export function keepTimes(previous: Notebook, edited: Notebook, now: number | Moment): Notebook {
  const { mystery: _m, happenings: _h, ...fresh } = withoutTimes(edited), mystery = carryMysteryTimes(previous.mystery, edited.mystery), happenings = carryHappeningTimes(previous.happenings, edited.happenings);
  fresh.people = fresh.people.map(p => timeNext(p, previous.people.find(x => x.id === p.id), moment(now).hours));
  if (edited.life) fresh.life = updateLife(previous.life?.filter(p => edited.life!.some(l => l.id === p.id)), edited.life, moment(now).hours);
  return stamp({ ...fresh, ...(mystery ? { mystery } : {}), ...(happenings ? { happenings } : {}), story: { ...fresh.story, cameOut: carryRevealed(previous, fresh.story.cameOut) }, arc: carryArc(previous, fresh.arc), seeds: carrySeedTimes(previous, fresh.seeds), threads: fresh.threads.map(thread => {
    const old = previous.threads.find(t => t.id === thread.id);
    return { ...thread, ...(old?.alone?.landed && thread.alone ? { alone: { ...thread.alone, landed: old.alone.landed, ...(old.alone.landedAt !== undefined ? { landedAt: old.alone.landedAt } : {}) } } : {}), ...(old?.startAt !== undefined ? { startAt: old.startAt } : {}), ...(old?.startReply !== undefined ? { startReply: old.startReply } : {}), steps: thread.steps.map(step => {
      const before = old?.steps.find(s => s.id === step.id);
      return step.status === 'waiting' ? step : { ...step, ...(before?.at !== undefined ? { at: before.at } : {}), ...(before?.atReply !== undefined ? { atReply: before.atReply } : {}) };
    }) };
  }) }, now);
}
/** Drop any times a model wrote. Only code records when things began or happened. */
export function withoutTimes(notebook: Notebook): Notebook {
  // Quick-check flags go too: a check-up or an edit has the final say.
  const { startReply: _arcStart, opening: _opening, ...arc } = notebook.arc;
  const people = notebook.people.map(p => p.next ? { ...p, next: { doing: p.next.doing, afterHours: p.next.afterHours } } : p);
  return { ...notebook, people, ...(notebook.life ? { life: notebook.life.map(({ since, ...p }) => p) } : {}), ...(notebook.mystery ? { mystery: withoutMysteryTimes(notebook.mystery) } : {}), ...(notebook.happenings ? { happenings: withoutHappeningTimes(notebook.happenings) } : {}), arc, story: { ...notebook.story, cameOut: notebook.story.cameOut.map(({ text }) => ({ text })) }, seeds: notebook.seeds.map(({ plantedAt: _p, paidAt: _q, echoAt: _e, quick: _k, ...seed }) => seed), beats: notebook.beats.map(({ quick: _k, ...beat }) => beat),
    threads: notebook.threads.map(({ startAt: _start, startReply: _reply, ...thread }) => ({ ...thread, steps: thread.steps.map(({ at: _at, atReply: _atReply, quick: _k, ...step }) => step) })) };
}
/** Fill in code-owned times: when a thread began, when a step happened. */
export function stamp(notebook: Notebook, now: number | Moment): Notebook {
  const m = moment(now), reply = m.reply;
  if (notebook.people.some(p => p.next && p.next.since === undefined)) notebook = { ...notebook,
    people: notebook.people.map(p => p.next && p.next.since === undefined ? timeNext(p, undefined, m.hours) : p) };
  if (notebook.life?.some(p => p.since === undefined)) notebook = { ...notebook, life: notebook.life.map(p => ({ ...p, since: p.since ?? m.hours })) };
  if (reply !== undefined && notebook.people.some(p => p.drift && p.driftAt === undefined)) notebook = { ...notebook, people: notebook.people.map(p => p.drift && p.driftAt === undefined ? { ...p, driftAt: reply } : p) };
  const seeds = reply === undefined ? notebook.seeds : notebook.seeds.map(seed => ({ ...seed,
    ...((seed.status === 'planted' || seed.status === 'paid') && seed.plantedAt === undefined ? { plantedAt: reply } : {}), ...(seed.status === 'paid' && seed.paidAt === undefined ? { paidAt: reply } : {}),
    ...(seed.status === 'echo' && seed.echoAt === undefined ? { echoAt: reply } : {}) }));
  const story = reply === undefined ? notebook.story : { ...notebook.story, cameOut: notebook.story.cameOut.map(r => r.atReply === undefined ? { ...r, atReply: reply } : r) };
  return { ...notebook, ...(notebook.mystery ? { mystery: stampMystery(notebook.mystery, m) } : {}), story, ...(reply !== undefined && notebook.arc.startReply === undefined ? { arc: { ...notebook.arc, startReply: reply } } : {}), seeds, threads: notebook.threads.map(thread => ({ ...thread, startAt: thread.startAt ?? m.hours,
    ...(thread.startReply === undefined && reply !== undefined ? { startReply: reply } : {}),
    steps: thread.steps.map(step => step.status === 'waiting' ? step : { ...step, at: step.at ?? m.hours, ...(step.atReply === undefined && reply !== undefined ? { atReply: reply } : {}) }) })) };
}
/** Older notebooks have no reply counts: count from the reply the version was made at. */
export function fillReplies(notebook: Notebook, reply: number): Notebook {
  // Older notebooks: this part of the story began when its earliest storyline did.
  const starts = notebook.threads.map(t => t.startReply).filter((r): r is number => r !== undefined);
  const arc = notebook.arc.startReply !== undefined ? notebook.arc : { ...notebook.arc, startReply: starts.length ? Math.min(...starts) : reply };
  return { ...notebook, arc, story: { ...notebook.story, cameOut: notebook.story.cameOut.map(r => r.atReply === undefined ? { ...r, atReply: reply } : r) }, seeds: notebook.seeds.map(seed => (seed.status === 'planted' || seed.status === 'paid') && seed.plantedAt === undefined ? { ...seed, plantedAt: reply } : seed.status === 'echo' && seed.echoAt === undefined ? { ...seed, echoAt: reply } : seed), threads: notebook.threads.map(thread => ({ ...thread, startReply: thread.startReply ?? reply,
    steps: thread.steps.map(step => step.status === 'waiting' || step.atReply !== undefined ? step : { ...step, atReply: reply }) })) };
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** A truth that came out keeps the reply it came out at. */
function carryRevealed(previous: Notebook, list: Revealed[]): Revealed[] {
  return list.map(r => { const old = previous.story.cameOut.find(x => sameText(x.text, r.text)); return old?.atReply !== undefined ? { ...r, atReply: old.atReply } : r; });
}
/** Seeds keep the reply counts code recorded for them. */
function carrySeedTimes(previous: Notebook, seeds: Seed[]): Seed[] {
  return seeds.map(seed => {
    const old = previous.seeds.find(s => s.id === seed.id);
    // A corrected quick mark drops the time it recorded.
    if (old?.quick && seed.status === 'waiting') return seed;
    return { ...seed, ...(old?.plantedAt !== undefined && seed.status !== 'waiting' ? { plantedAt: old.plantedAt } : {}), ...(old?.paidAt !== undefined && seed.status === 'paid' ? { paidAt: old.paidAt } : {}), ...(old?.echoAt !== undefined && seed.status !== 'waiting' ? { echoAt: old.echoAt } : {}) };
  });
}
/**
 * The turn waits for its breadcrumbs: a kishōtenketsu arc can't move to its
 * turn until the seeds that prepare it have been planted (two, or all of
 * them if there are fewer). Otherwise it stays where it was.
 */
export function holdTurn(previous: Notebook, revised: Notebook): Notebook {
  if (revised.arc.shape !== 'kishotenketsu' || revised.arc.stage !== 'ten' || (previous.arc.shape === 'kishotenketsu' && previous.arc.stage === 'ten')) return revised;
  const prepared = revised.seeds.filter(s => s.pays === 'turn' && s.status !== 'dropped');
  const planted = prepared.filter(s => s.status === 'planted' || s.status === 'paid').length;
  if (planted >= Math.min(2, prepared.length)) return revised;
  return { ...revised, arc: { ...revised.arc, stage: previous.arc.shape === 'kishotenketsu' ? previous.arc.stage : 'sho' } };
}

/**
 * Each part of the story has a rough length in replies, set by how long
 * storylines wait (so Fast pace makes parts shorter). Never chosen by the
 * player; it keeps the climax from arriving at reply 40.
 */
export const PART_PER_STEADY = 4;
export const STAGE_AT: Record<Shape, readonly number[]> = { conflict: [0, 0.1, 0.6, 0.8], kishotenketsu: [0, 0.15, 0.6, 0.8] };
export function partLength(m: Moment): number | null { return m.waits ? m.waits.steady * PART_PER_STEADY : null; }
/** How far into this part of the story we are, in replies. */
export function partProgress(notebook: Notebook, m: Moment): { elapsed: number; length: number } | null {
  const length = partLength(m);
  if (length === null || m.reply === undefined || notebook.arc.startReply === undefined) return null;
  return { elapsed: Math.max(0, m.reply - notebook.arc.startReply), length };
}
/** A new part of the story: a different shape, or back to the first stage. */
export function isNewArc(previous: Notebook, revised: Notebook): boolean {
  if (previous.arc.shape !== revised.arc.shape) return true;
  const stages = STAGES[revised.arc.shape];
  return stages.indexOf(revised.arc.stage) === 0 && stages.indexOf(previous.arc.stage) > 0;
}
/** The stage only moves on as far as the part's schedule allows. It never moves back, except into a new part. */
export function holdStage(previous: Notebook, revised: Notebook, m: Moment): Notebook {
  if (isNewArc(previous, revised)) return revised;
  const progress = partProgress(previous, m);
  if (!progress) return revised;
  const stages = STAGES[revised.arc.shape], marks = STAGE_AT[revised.arc.shape];
  const allowed = marks.reduce((best, mark, i) => progress.elapsed >= mark * progress.length ? i : best, 0);
  const was = stages.indexOf(previous.arc.stage), wants = stages.indexOf(revised.arc.stage);
  // Going back to an earlier stage only happens by starting a new part; otherwise the stage stays where it was.
  const stage = wants < was ? stages[was] : stages[Math.min(wants, Math.max(allowed, was))];
  return stage === revised.arc.stage ? revised : { ...revised, arc: { ...revised.arc, stage } };
}
/** The part keeps the reply it began at, unless a new part began. */
function carryArc(previous: Notebook, arc: Arc): Arc {
  const { startReply: _s, opening: _o, ...rest } = arc;
  if (previous.arc.shape !== arc.shape || (STAGES[arc.shape].indexOf(arc.stage) === 0 && STAGES[arc.shape].indexOf(previous.arc.stage) > 0)) return rest;
  return { ...rest, ...(previous.arc.startReply !== undefined ? { startReply: previous.arc.startReply } : {}), ...(previous.arc.opening ? { opening: previous.arc.opening } : {}) };
}

/**
 * The opening stretch: the first replies of the story (two steady waits,
 * about 30 at the default), or of a later chapter (one steady wait). The
 * main storyline moves briskly through it so the player has a story to step
 * into, not one to go looking for.
 */
export function openingLength(notebook: Notebook, m: Moment): number | null {
  if (!notebook.arc.opening || !m.waits) return null;
  return m.waits.steady * (notebook.arc.opening === 'story' ? 2 : 1);
}
export function inOpening(notebook: Notebook, m: Moment): boolean {
  const length = openingLength(notebook, m);
  return length !== null && m.reply !== undefined && notebook.arc.startReply !== undefined && m.reply - notebook.arc.startReply < length;
}
/** The main storyline during the opening stretch waits half as long between steps. */
export function threadMoment(notebook: Notebook, thread: Thread, now: number | Moment): Moment {
  const m = moment(now);
  if (thread.id !== notebook.arc.main || !m.waits || !inOpening(notebook, m)) return m;
  return { ...m, waits: { urgent: m.waits.urgent, steady: Math.max(m.waits.urgent, Math.ceil(m.waits.steady / 2)), slow: Math.max(m.waits.urgent, Math.ceil(m.waits.slow / 2)) } };
}
/** How many replies a due step has waited past its turn (by replies; 0 when only story time made it due). */
export function overdue(notebook: Notebook, thread: Thread, now: number | Moment): number {
  const m = threadMoment(notebook, thread, now), index = thread.steps.findIndex(s => s.status === 'waiting');
  if (index < 0 || m.reply === undefined || !m.waits) return 0;
  const from = thread.steps.slice(0, index).reverse().find(s => s.atReply !== undefined)?.atReply ?? thread.startReply;
  if (from === undefined) return 0;
  // A step made due at once (an opening moment) counts from when it began.
  const wait = thread.steps[index].afterHours === 0 ? 0 : m.waits[thread.speed];
  return Math.max(0, m.reply - from - wait);
}

/** The fewest replies between two steps of a storyline: a third of its usual wait. */
export function minGap(waits: Waits, speed: Speed): number { return Math.max(1, Math.ceil(waits[speed] / 3)); }
/** The next step of a thread, and whether enough story time, or enough replies, have passed for it. */
export function nextStep(thread: Thread, now: number | Moment): { step: Step; due: boolean } | null {
  if (thread.status !== 'open') return null;
  const index = thread.steps.findIndex(step => step.status === 'waiting');
  if (index < 0) return null;
  const m = moment(now), earlier = thread.steps.slice(0, index).reverse();
  // Nothing starts in the future. A clock that turned out earlier than first guessed
  // (the notebook assumed noon, then the tracker said 11:20) counts from now.
  const base = Math.min(earlier.find(step => step.at !== undefined)?.at ?? thread.startAt ?? m.hours, m.hours);
  const step = thread.steps[index];
  const fromReply = earlier.find(step => step.atReply !== undefined)?.atReply ?? thread.startReply;
  const since = m.reply !== undefined && fromReply !== undefined ? m.reply - fromReply : undefined;
  // Story time alone isn't enough: a roleplay can spend a hundred replies in one story day, so steps planned
  // an hour apart would all arrive at once. A step also waits a minimum number of replies after the last one,
  // a third of its usual wait. An opening moment or a push arrives at once.
  const gap = step.now || since === undefined || !m.waits ? true : since >= minGap(m.waits, thread.speed);
  const byTime = m.hours >= base + step.afterHours && gap;
  const byReplies = since !== undefined && m.waits !== undefined && since >= m.waits[thread.speed];
  return { step, due: byTime || byReplies };
}
export function dueThreads(notebook: Notebook, now: number | Moment): Array<{ thread: Thread; step: Step }> {
  return notebook.threads.flatMap(thread => { const next = nextStep(thread, threadMoment(notebook, thread, now)); return next?.due ? [{ thread, step: next.step }] : []; });
}
export const nowOf = (notebook: Notebook) => absoluteHours(notebook.clock);
