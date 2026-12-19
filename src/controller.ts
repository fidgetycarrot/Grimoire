import { peopleAt } from './people';
import { leaveBehind } from './detour';
import { device, headsFor, ordinaryActivity, playerChange, roomMove, sceneFacts } from './scene';
import { storyMode, lifeAt, localNow, localDetail, sandboxContext, visitAfter, type Visit } from './sandbox';
import type { SpindleAPI, LlmMessageDTO, InterceptorContextDTO, InterceptorResultDTO } from 'lumiverse-spindle-types';
import { absoluteHours, advanceClock, describeClock, describeDuration, durationHours, type StoryClock } from './clock';
import { conversation, fingerprints, newestMatching, covers, planHistory, readable, spaces, storyReplies, told, failedReply, type Piece, type Turn } from './history';
import { splitOoc } from './ooc';
import { askJson, askModel, ModelError, withBackup, type Ask } from './model';
import { buildNote, leadComing, leadOf, liveClock, paceLine, presentPeople, presetSide, type ClockSources } from './note';
import { awayPeople, castProblems, followRate, noteSeen, stagedRate, stockProblems, voiceRate } from './cast';
import { layoutLine, whereabouts } from './layout';
import { dueThreads, fillReplies, isNewArc, keepTimes, mergeRevision, NotebookError, partProgress, stamp, validateNotebook, waitsFor, withoutTimes, type Moment, type Notebook, type Pace, type Preferences } from './notebook';
import { checkupMessages, creationMessages, digestMessages, firstMysteryMessages, talkMessages, type Material } from './prompts';
import { applyChanges, describeChanges, openExchange } from './talk';
import { checkPush, launchMystery, launchPush, PUSH_KINDS, secretsLeft, type PushKind } from './push';
import { leakProblems, lockMystery, scrubLeaks, mysteryPlayable, mysteryProblems, mysteryView, settleMystery } from './mystery';
import { earlySteps, fixPace, paceProblems, type PaceRules } from './pacing';
import { fixLead, fixSpecific, leadProblems, openArc, specificProblems, spentProblems, storyLeft } from './lead';
import { LORE_ROOM, NO_LORE, pickLore, toEntry, type Lore, type LoreEntry, type LoreRoom } from './lore';
import { MeaningIndex, type Query } from './meaning';
import { alreadyInPrompt, NO_RECALL, RECALL_ROOM, recallNote, toRecall, type Recall } from './memory';
import type { CortexResultDTO } from 'lumiverse-spindle-types';
import { plain, plainBlock, tidyNotebook } from './tidy';
import { applyQuick, quickError, quickQuestions, quickState, QUICK, SLIPPING } from './quick';
import { glance, skipOffer } from './skip';
import { buildTome } from './tome';
import { settleAlone } from './alone';
import { Trace, TRACES_KEPT, type JobTrace } from './trace';
import { checkRoom, ROOM_TOKENS, roomMessages, type RoomReading } from './room';
import { checkLook, LOOK_TOKENS, lookMessages, stageMessages, type Look } from './look';
import { CARRY_ON, hasCodeword, stripCodeword } from './codeword';
import type { DecisionResult } from 'lumiverse-spindle-types';
import { checkRecipe, guessRecipe, readField, readTracker, trackerText, validateRecipe, type FieldType, type Recipe } from './tracker';
import { ROAD_STATUS, type RoadStatus, CHAPTER_DONE, CHAPTER_WORKING, NO_MYSTERY, DEFAULT_PREFERENCES, DEFAULT_SETTINGS, MAX_VERSIONS, QUICK_LOG, TALK_LIMITS, type QuickRecord, VERSION, type ChatState, type PlayerNote, type TalkLine, type ChatView, type MemoryView, type Job, type Settings, type Snapshot, type StoryListing, type Version } from './types';
import { uuid } from './safe-id';
import { activeHappening, carryProgress, selectHappening, ROADSIDE, happeningRate, happeningsOn, mergeHappenings, happeningsNeeded, offerHappening, readyCount } from './roadside';

const record = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const PACES: Pace[] = ['auto', 'quiet', 'fast'];
const TALK_REASON = 'Changed after you talked to Grimoire';
const PUSH_REASON = 'You asked to get things moving';
const CHAPTER_REASON = 'You started a new chapter';
const MYSTERY_REASON = 'You added a mystery';
const MYSTERY_THIN = 'The model could not write a solid enough mystery, so nothing was added. Try again, or pick a stronger model for Grimoire.';
const PUSH_LABELS: Record<PushKind, string> = { person: 'Get things moving: someone makes a move', secret: 'Get things moving: a secret starts to surface', consequence: 'Get things moving: something catches up with me', surprise: 'Get things moving: surprise me', chapter: 'Start a new chapter', mystery: 'Add a mystery' };
/** Fixed words, never the model's: a push must not give away what it is. */
function pushReply(kind: PushKind, skip: number): string {
  if (kind === 'chapter') return `A new chapter is set. It starts with the next reply${skip ? `, about ${describeDuration(skip)} later` : ''}.`;
  if (kind === 'mystery') return 'A mystery has been added. Its first sign turns up when the scene has room for it. From here on, the answer is fixed.';
  return 'Something is in motion. Watch for it over the next few replies.';
}
function talkLines(value: unknown): TalkLine[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-TALK_LIMITS.lines).flatMap((v): TalkLine[] => {
    const x = record(v);
    if ((x.from !== 'you' && x.from !== 'grimoire') || typeof x.text !== 'string') return [];
    return [{ from: x.from, text: x.text.slice(0, 2000), at: Number(x.at) || 0,
      ...(x.keep === true ? { keep: true as const } : {}), ...(x.asked === true ? { asked: true as const } : {}), ...(x.undone === true ? { undone: true as const } : {}),
      ...(Array.isArray(x.changes) ? { changes: x.changes.filter((c): c is string => typeof c === 'string').slice(0, 20) } : {}),
      ...(Number(x.versionAt) > 0 ? { versionAt: Number(x.versionAt) } : {}), ...(Number(x.skipHours) > 0 ? { skipHours: Number(x.skipHours) } : {}), ...(typeof x.noteId === 'string' ? { noteId: x.noteId } : {}) }];
  });
}
const ids = (x: Record<string, unknown>, key: 'steps' | 'open' | 'selves') => Array.isArray(x[key]) ? { [key]: (x[key] as unknown[]).filter((v): v is string => typeof v === 'string').slice(0, 12) } : {};
function quickLog(value: unknown): QuickRecord[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-QUICK_LOG).flatMap((v): QuickRecord[] => {
    const x = record(v), answers: QuickRecord['answers'] = {};
    for (const [key, a] of Object.entries(record(x.answers)).slice(0, 40)) {
      if (!/^[a-z_0-9]{1,30}$/.test(key)) continue;
      if (typeof a === 'number' && Number.isFinite(a)) answers[key] = a;
      else { const c = record(a); if (typeof c.choice === 'string' && Number.isFinite(Number(c.confidence))) answers[key] = { choice: c.choice.slice(0, 20), confidence: Number(c.confidence) }; }
    }
    return Number.isInteger(x.reply) ? [{ reply: Number(x.reply), at: Number(x.at) || 0, ok: x.ok === true,
      ...(typeof x.road === 'string' && Object.hasOwn(ROAD_STATUS, x.road) ? { road: x.road as RoadStatus } : {}),
      ...(typeof x.sentNotice === 'boolean' ? { sentNotice: x.sentNotice } : {}), ...(typeof x.error === 'string' && x.error ? { error: x.error.slice(0, 200) } : {}), answers, marked: Number(x.marked) || 0, checkup: x.checkup === true, shifted: x.shifted === true, held: Number(x.held) || 0, ...(x.quiet === true ? { quiet: true as const } : {}), ...ids(x, 'steps'), ...ids(x, 'open'), ...ids(x, 'selves'), ...(typeof x.staged === 'string' ? { staged: x.staged.slice(0, 80) } : {}) }] : [];
  });
}
/** Numbers only: what the decision model answered, never the questions' story text. */
export function quickRecord(reply: number, result: DecisionResult | null, outcome: { marked: number; needsCheckup: boolean; shifted: boolean; held: string[]; open?: string[] } | null, plan?: { marks: Record<string, { kind: string; step?: string; person?: string }> }): QuickRecord {
  const answers: QuickRecord['answers'] = {};
  for (const [key, a] of Object.entries((result?.answers ?? {}) as Record<string, { type: string; noul?: number; choice?: string; confidence?: number }>)) {
    // Whether a guess at the mystery was right is the story's to tell, not the log's.
    if (key === 'theory_right' || key === 'mystery_out') continue;
    if (a?.type === 'noul' && typeof a.noul === 'number') answers[key] = Math.round(a.noul * 100) / 100;
    else if (a?.type === 'choice' && typeof a.choice === 'string') answers[key] = { choice: a.choice, confidence: Math.round((a.confidence ?? 0) * 100) / 100 };
  }
  const steps = plan ? Object.entries(plan.marks).filter(([k, m]) => k.startsWith('due_') && m.step).map(([, m]) => m.step!) : [];
  const selves = plan ? Object.entries(plan.marks).filter(([k, m]) => k.startsWith('self_') && m.person).map(([, m]) => m.person!) : [];
  return { reply, at: Date.now(), ok: !!result, answers, marked: outcome?.marked ?? 0, checkup: !!outcome && (outcome.needsCheckup || outcome.shifted), shifted: !!outcome?.shifted, held: outcome?.held.length ?? 0,
    ...(plan ? { steps } : {}), ...(selves.length ? { selves } : {}), ...(outcome?.open?.length ? { open: outcome.open } : {}) };
}
function playerNotes(value: unknown): PlayerNote[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, TALK_LIMITS.notes).flatMap((v): PlayerNote[] => { const x = record(v); return typeof x.id === 'string' && typeof x.text === 'string' && x.text ? [{ id: x.id, text: x.text.slice(0, TALK_LIMITS.note), at: Number(x.at) || 0 }] : []; });
}
type Messages = Awaited<ReturnType<SpindleAPI['chat']['getMessages']>>;
interface Live { state: ChatState; turns: Turn[]; prints: string[]; index: number; /** False when no saved version fits the chat, so the oldest one stands in. */ matched: boolean; version: Version; replies: string[]; values: Record<string, string>; types: Record<string, FieldType>; clock: StoryClock; sources: ClockSources; now: number; /** Story hours, replies so far, and how long steps may wait. */ moment: Moment; text: string }

export function validPreferences(value: unknown): Preferences {
  const v = record(value);
  const shape = v.shape === 'conflict' || v.shape === 'kishotenketsu' ? v.shape : 'auto';
  return { tone: ['light', 'balanced', 'dark'].includes(v.tone as string) ? v.tone as Preferences['tone'] : 'balanced', twist: v.twist !== false, shape, lockShape: shape !== 'auto' && v.lockShape === true,
    size: v.size === 'close' || v.size === 'wide' ? v.size : 'auto', ...(v.mystery === true && v.planner !== 'preset' && v.planner !== 'sandbox' ? { mystery: true } : {}), ...(v.planner === 'preset' || v.planner === 'sandbox' ? { planner: v.planner } : {}), ...(v.goon === true ? { goon: true } : {}), ...(v.happenings === false ? { happenings: false } : {}),
    ...(typeof v.likes === 'string' && v.likes.trim() ? { likes: v.likes.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, 600) } : {}) };
}
/**
 * People the player described in their ideas keep the player's words, exactly.
 * Only text that really is in the ideas is kept, so a model can't put words in their mouth.
 */
function withOwnWords(notebook: Notebook, value: unknown, ideas: string): Notebook {
  const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
  const source = squash(ideas).toLowerCase(), own = new Map<string, string>();
  for (const item of Array.isArray(value) ? value : []) {
    const r = record(item), from = typeof r.from === 'string' ? squash(r.from).slice(0, 3000) : '';
    if (typeof r.person === 'string' && from.length >= 10 && source.includes(from.toLowerCase())) own.set(r.person, from);
  }
  return own.size ? { ...notebook, people: notebook.people.map(p => own.has(p.id) ? { ...p, own: own.get(p.id)! } : p) } : notebook;
}
/**
 * The story rules an update must keep: pacing, and a main storyline in the
 * chosen shape at the start of each part. A first answer that breaks one is
 * sent back; a second gets the plainest fix from code.
 */
/**
 * Whether two tracker readings name the same place. Trackers reword freely ("Outer hold, heavy gunship" after
 * "Heavy gunship, outer hold"), and naming a part of the same place ("Crew quarters" in "Crew quarters, heavy
 * gunship") isn't a new scene either.
 */
export function samePlace(a: string, b: string): boolean {
  const words = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w && !['the', 'a', 'an', 'of', 'in', 'on', 'at'].includes(w)));
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  return [...small].every(w => big.has(w));
}

/** Where recent scenes took place, oldest first, from the tracker's place at each update. */
export function recentPlaces(versions: Array<{ location?: string; covered: unknown[] }>, now: string | undefined): string[] {
  const out: string[] = [];
  for (const place of [...versions.slice(-24).map(v => v.location), now]) {
    if (!place) continue;
    if (out.length && samePlace(out[out.length - 1], place)) continue;
    out.push(place.slice(0, 80));
  }
  return out.slice(-10);
}

/** A ready-made plan stays good for this many replies after the one it was written after; then the scene has moved on. */
const STAGE_FRESH = 2;
/** Check-ups the quick check asks for, other than urgent ones, wait until this many replies have passed since the last. */
const CALM = 3;
/** With a cheaper check-up connection, every this many check-ups is a full review on the main connection. */
export const REVIEW_EVERY = 5;
/** Check-ups where a sloppy update would hurt: always the main connection. */
const BIG_MOMENTS = ['A secret came out', 'The story changed direction', 'The mystery was answered', 'The story ran ahead of its plan', 'Caught up after the chat changed', 'The chat changed before the notebook was written', 'A plan no longer fits the story', 'Time skip of'];
/** With the quick check on, the most replies a quiet stretch goes without a check-up. */
export const QUIET_EVERY = 15;
/** Strongest first. */
const SOFT_RANK = ['A problem was solved too easily', 'A new problem came up', 'A plan no longer fits the story', 'Something new happened in the story'];
/** The vaguest thing the quick check notices. A cheap narrator brings in something new nearly every reply. */
const SOMETHING_NEW = 'Something new happened in the story';
/** The player went after a happening with teeth: a check-up grows it into a storyline. */
const FOLLOWED = 'You followed something that came up';

function storyRules(previous: Notebook | null, revised: Notebook, round: number, pace: PaceRules, prefs: Preferences, checkup = false): Notebook {
  // A first notebook is a mystery only when the player asked for one; then it has to be a sound one.
  if (!previous) revised = firstMystery(revised, prefs, round);
  // A record without a main storyline is valid from the first reply.
  if (!storyMode(prefs)) return revised;
  if (round === 1) {
    // A check-up that leaves nothing to happen is asked once to open the next part; if it still doesn't, the panel offers a new chapter.
    const problems = [...paceProblems(previous, revised, pace), ...leadProblems(previous, revised, prefs), ...specificProblems(previous, revised), ...(checkup && previous ? spentProblems(previous, revised) : []), ...(checkup || !previous ? castProblems(previous, revised, prefs) : []), ...(checkup && previous ? stockProblems(previous, revised, prefs) : []),
      ...(!previous && prefs.mystery ? mysteryProblems(revised) : []),
      // An open mystery: the answer must not have drifted into anything the narrator sees.
      ...(previous?.mystery?.status === 'open' ? leakProblems({ ...revised, mystery: previous.mystery }) : [])];
    if (problems.length) throw new NotebookError(problems.join(' '), 'The update broke a story rule, so it was sent back once.');
  }
  const fixed = fixSpecific(fixLead(previous, round === 1 ? revised : fixPace(previous, revised, pace), prefs));
  // Asked once already: what still reads as the mystery's answer is taken out by hand, so it never reaches the narrator.
  const guard = previous?.mystery?.status === 'open' ? previous.mystery : !previous ? fixed.mystery : undefined;
  return guard && round > 1 ? (({ mystery: _m, ...rest }) => ({ ...rest, ...(fixed.mystery ? { mystery: fixed.mystery } : {}) }))(scrubLeaks({ ...fixed, mystery: guard }, previous)) : fixed;
}
/** The mystery in a first notebook: none unless asked for; asked for, it starts clean, rides the main storyline if it names no thread, and must be playable. */
function firstMystery(revised: Notebook, prefs: Preferences, round: number): Notebook {
  const { mystery: given, ...rest } = revised;
  if (!prefs.mystery) return rest;
  const fresh = lockMystery(undefined, given, true);
  const out: Notebook = fresh ? settleMystery({ ...rest, mystery: { ...fresh, thread: fresh.thread || rest.arc.main } }) : rest;
  if (round > 1 && !mysteryPlayable(out)) throw new NotebookError('The mystery is still not complete.', MYSTERY_THIN);
  return out;
}
/** The mystery written onto a new mystery story's notebook: it must be sound, or it is sent back once. */
function mysteryOnto(revised: Notebook, round: number, prefs: Preferences): Notebook {
  const out = firstMystery(revised, prefs, round);
  if (round === 1) {
    const problems = mysteryProblems(out);
    if (problems.length) throw new NotebookError(problems.join(' '), 'The mystery was not solid enough yet, so it was sent back once.');
  }
  // Asked once already: what still reads as the answer is taken out by hand, so it never reaches the narrator.
  return fixSpecific(fixLead(null, round > 1 ? scrubLeaks(out, null) : out, prefs));
}
/**
 * Keep the base version, the newest full update, and the most recent ones.
 * Quick checks add versions often; they must not push out the last check-up.
 */
export function prune(versions: Version[]): Version[] {
  if (versions.length <= MAX_VERSIONS) return versions;
  let lastFull = 0;
  versions.forEach((v, i) => { if (!v.quick) lastFull = i; });
  const keep = new Set([0, lastFull]);
  for (let i = versions.length - 1; i >= 0 && keep.size < MAX_VERSIONS; i--) keep.add(i);
  return versions.filter((_, i) => keep.has(i));
}
const plainSetting = (v: unknown, max: number) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
export function validSettings(value: unknown): Settings {
  const v = record(value), every = Number(v.every), tokens = Number(v.maxOutputTokens), quick = record(v.quick);
  return {
    connectionId: typeof v.connectionId === 'string' ? v.connectionId : '',
    backupId: typeof v.backupId === 'string' && v.backupId !== v.connectionId ? v.backupId.slice(0, 120) : '',
    maxOutputTokens: [8000, 16000, 32000, 64000].includes(tokens) ? tokens : DEFAULT_SETTINGS.maxOutputTokens,
    reasoningMode: ['inherit', 'off', 'low'].includes(v.reasoningMode as string) ? v.reasoningMode as Settings['reasoningMode'] : 'inherit',
    checkupReasoning: ['inherit', 'off', 'low'].includes(v.checkupReasoning as string) ? v.checkupReasoning as Settings['reasoningMode'] : DEFAULT_SETTINGS.checkupReasoning,
    checkupConnectionId: typeof v.checkupConnectionId === 'string' ? v.checkupConnectionId : '',
    checkupModel: typeof v.checkupModel === 'string' ? v.checkupModel.trim().slice(0, 200) : '',
    lookWait: Number.isInteger(v.lookWait) && (v.lookWait as number) >= 5 && (v.lookWait as number) <= 280 ? v.lookWait as number : DEFAULT_SETTINGS.lookWait,
    every: Number.isInteger(every) && every >= 2 && every <= 50 ? every : DEFAULT_SETTINGS.every,
    quick: { enabled: quick.enabled === true, connectionId: plainSetting(quick.connectionId, 120), model: plainSetting(quick.model, 200) },
    wait: v.wait === 'short' || v.wait === 'long' ? v.wait : 'medium',
    homeList: v.homeList !== false,
    intimate: v.intimate === 'allow' ? 'allow' : 'protect',
    memories: v.memories !== false,
    replyCard: v.replyCard !== false,
    roomConnectionId: plainSetting(v.roomConnectionId, 120),
    roomModel: plainSetting(v.roomModel, 200),
  };
}

/**
 * One user's notebooks. Work on a chat is queued so writes never interleave.
 * Model calls (writing a notebook, check-ups) run in the background and only
 * apply if the chat they read is still the chat's history.
 */
export class NotebookController {
  private queues = new Map<string, Promise<unknown>>();
  private running = new Map<string, AbortController>();
  private quickRunning = new Set<string>();
  private tasks = new Set<Promise<void>>();
  constructor(private api: SpindleAPI, private userId?: string, private changed: () => void = () => {}, private ask?: Ask) {}

  private serial<T>(key: string, task: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(key) ?? Promise.resolve()).catch(() => {}).then(task);
    this.queues.set(key, next);
    void next.finally(() => { if (this.queues.get(key) === next) this.queues.delete(key); }).catch(() => {});
    return next;
  }
  private path(chatId: string) { if (!/^[\w-]{1,120}$/.test(chatId)) throw new Error('Unknown chat.'); return `chats/${chatId}.json`; }
  async settings(): Promise<Settings> { return validSettings(await this.api.userStorage.getJson('settings.json', { fallback: DEFAULT_SETTINGS, userId: this.userId })); }
  private async load(chatId: string): Promise<ChatState | null> {
    const saved = record(await this.api.userStorage.getJson(this.path(chatId), { fallback: null, userId: this.userId }));
    if (saved.version !== 1 || saved.chatId !== chatId) return null;
    try {
      const versions = (Array.isArray(saved.versions) ? saved.versions : []).map((v): Version => {
        const item = record(v);
        if (!Array.isArray(item.covered) || !item.covered.every(x => typeof x === 'string')) throw new Error('Bad version');
        return { ...(item.visit && typeof item.visit === 'object' ? { visit: item.visit as Visit } : {}), notebook: validateNotebook(item.notebook), covered: item.covered as string[], at: Number(item.at) || 0, reason: String(item.reason ?? ''), ...(typeof item.location === 'string' ? { location: item.location } : {}), ...(item.quick === true ? { quick: true as const } : {}) };
      });
      const job = saved.job ? record(saved.job) as unknown as Job : null;
      return {
        version: 1, chatId, enabled: saved.enabled === true, pace: PACES.includes(saved.pace as Pace) ? saved.pace as Pace : 'auto', preferences: validPreferences(saved.preferences),
        versions, recipe: validateRecipe(saved.recipe).recipe, checks: Array.isArray(saved.checks) ? saved.checks as ChatState['checks'] : [],
        skipHours: Number(saved.skipHours) > 0 ? Number(saved.skipHours) : 0, skipTurn: Number(saved.skipTurn) > 0 ? Number(saved.skipTurn) : 0, needsCheck: typeof saved.needsCheck === 'string' ? saved.needsCheck : '', queued: typeof saved.queued === 'string' ? saved.queued.slice(0, 200) : '', newFaceAt: Number.isInteger(saved.newFaceAt) ? saved.newFaceAt as number : 0, building: typeof saved.building === 'string' ? saved.building.slice(0, 80) : '', seen: Object.fromEntries(Object.entries(record(saved.seen)).filter(([k, v]) => typeof k === 'string' && Number.isInteger(v)).slice(0, 200)) as Record<string, number>, trackerTried: saved.trackerTried === true, skipDismissedAt: Number(saved.skipDismissedAt) > 0 ? Number(saved.skipDismissedAt) : 0,
        held: Array.isArray(saved.held) ? saved.held.filter((x): x is string => typeof x === 'string').slice(0, 12) : [], blocked: Array.isArray(saved.blocked) ? saved.blocked.filter((x): x is string => typeof x === 'string').slice(0, 6) : [], checkups: Number.isInteger(saved.checkups) ? saved.checkups as number : 0, ...(typeof saved.growing === 'string' && saved.growing ? { growing: saved.growing.slice(0, 41) } : {}), slipChecked: Object.fromEntries(Object.entries(record(saved.slipChecked)).filter(([, v]) => Number.isInteger(v)).slice(0, 100)) as Record<string, number>, codewords: Array.isArray(saved.codewords) ? (saved.codewords as Array<{ at: number; what: string }>).filter(x => x && typeof x.what === 'string').slice(-8) : [], ...(saved.pushed && typeof saved.pushed === 'object' && typeof (saved.pushed as { player?: unknown }).player === 'string' ? { pushed: saved.pushed as ChatState['pushed'] } : {}), ...(saved.staged && typeof saved.staged === 'object' && typeof (saved.staged as { step?: unknown }).step === 'string' && record((saved.staged as { look?: unknown }).look).move ? { staged: saved.staged as ChatState['staged'] } : {}), ...(saved.look && typeof saved.look === 'object' && typeof (saved.look as { key?: unknown }).key === 'string' ? { look: saved.look as ChatState['look'] } : {}), open: Array.isArray(saved.open) ? saved.open.filter((x): x is string => typeof x === 'string').slice(0, 6) : [], missed: Array.isArray(saved.missed) ? saved.missed.filter((x): x is string => typeof x === 'string').slice(0, 6) : [], traces: Array.isArray(saved.traces) ? (saved.traces as JobTrace[]).filter(t => t && typeof t === 'object' && Array.isArray(t.requests)).slice(-TRACES_KEPT) : [], resync: Number.isInteger(saved.resync) ? Number(saved.resync) : null,
        talk: talkLines(saved.talk), notes: playerNotes(saved.notes), quickLog: quickLog(saved.quickLog),
        intimate: Array.isArray(saved.intimate) ? saved.intimate.filter((x): x is string => typeof x === 'string').slice(-300) : [], intimateNow: saved.intimateNow === true, intimateSource: typeof saved.intimateSource === 'string' ? saved.intimateSource : undefined,
        paceSignals: Array.isArray(saved.paceSignals) ? saved.paceSignals.filter((x): x is number => Number.isInteger(x)).slice(-12) : [], replan: saved.replan === true, replannedAt: Number(saved.replannedAt) || 0,
        quick: saved.quick && typeof saved.quick === 'object' ? { at: Number(record(saved.quick).at) || 0, ok: record(saved.quick).ok === true, error: String(record(saved.quick).error ?? '').slice(0, 200) } : null,
        // A job cannot survive a restart; its request may or may not have finished.
        job: job && job.status === 'running' && !this.running.has(chatId) ? { ...job, status: 'failed', label: 'Stopped when Lumiverse restarted', error: 'Run it again when ready.' } : job,
        updatedAt: Number(saved.updatedAt) || 0,
      };
    } catch {
      await this.api.userStorage.setJson(`recovery/${chatId}-${Date.now()}.json`, saved, { userId: this.userId });
      return null;
    }
  }
  private async save(state: ChatState) {
    state.updatedAt = Date.now();
    await this.api.userStorage.setJson(this.path(state.chatId), state, { userId: this.userId });
  }
  private blank(chatId: string): ChatState {
    return { version: 1, chatId, enabled: false, pace: 'auto', preferences: { ...DEFAULT_PREFERENCES }, versions: [], recipe: { fields: [], note: '' }, checks: [], skipHours: 0, skipTurn: 0, needsCheck: '', queued: '', seen: {}, newFaceAt: 0, building: '', trackerTried: false, quick: null, skipDismissedAt: 0, held: [], resync: null, talk: [], notes: [], quickLog: [], paceSignals: [], replan: false, replannedAt: 0, intimate: [], intimateNow: false, job: null, updatedAt: 0 };
  }
  private async chatInfo(chatId: string): Promise<{ name: string; supported: boolean; reason: string; characterId: string }> {
    const chat = await this.api.chats.get(chatId, this.userId);
    if (!chat) return { name: '', supported: false, reason: 'This chat is not available.', characterId: '' };
    const meta = record(chat.metadata);
    if (!chat.character_id || meta.group === true || meta.is_group === true || meta.group_id || (Array.isArray(meta.character_ids) && meta.character_ids.length > 1)) return { name: chat.name, supported: false, reason: 'Group chats are not supported yet. Use a chat with one character.', characterId: '' };
    return { name: chat.name, supported: true, reason: '', characterId: chat.character_id };
  }

  /** The chat's turns. A reply to out-of-character talk that carries the preset's tracker is a story reply after all. */
  private turns(recipe: Recipe, messages: Messages, exclude?: string): Turn[] {
    const fields = recipe.fields.filter(f => f.source.kind !== 'variable');
    return conversation(messages, exclude, fields.length ? reply => fields.some(f => readField(f, reply, {}) !== undefined) : undefined);
  }
  /** Everything the note and the panel need, read fresh from the chat. */
  private async live(state: ChatState, messages: Messages, exclude?: string): Promise<Live | null> {
    if (!state.versions.length) return null;
    const turns = this.turns(state.recipe, messages, exclude), prints = await fingerprints(turns);
    let index = newestMatching(state.versions, prints);
    // The first version describes the chat as it was when the notebook began;
    // an edit before that point still leaves it as the base, with a check due.
    const matched = index >= 0;
    if (index < 0) index = 0;
    const version = state.versions[index];
    // Older notebooks have no reply counts: count from the reply the version was made at.
    version.notebook = fillReplies(version.notebook, storyReplies(turns.slice(0, version.covered.length)).length);
    const replies = storyReplies(turns).map(t => t.content).reverse();
    let variables: Record<string, string> = {};
    if (state.recipe.fields.some(f => f.source.kind === 'variable')) { try { variables = await this.api.variables.chat.list(state.chatId); } catch { /* unavailable */ } }
    const checks = checkRecipe(state.recipe, replies, variables);
    const values = readTracker(state.recipe, checks, replies, variables);
    const types = Object.fromEntries(state.recipe.fields.map(f => [f.name, f.type])) as Record<string, FieldType>;
    const { clock, sources } = liveClock(version.notebook.clock, values, types);
    state.checks = checks;
    const now = absoluteHours(clock), settings = await this.settings();
    // Replies inside intimate scenes don't move storylines along, so nothing piles up while one plays out.
    const skipped = new Set(state.intimate);
    const counted = turns.filter((t, i) => t.role === 'assistant' && !t.ooc && !skipped.has(prints[i])).length;
    const moment: Moment = { hours: now, reply: counted, waits: waitsFor(settings.wait, state.pace) };
    return { state, turns, prints, index, matched, version, replies, values, types, clock, sources, now, moment, text: replies[0] ? trackerText(state.recipe, replies[0]) : '' };
  }
  /** The newest full update at or before the version in use. Quick checks keep the notebook current, but don't count as a check-up. */
  private fullVersion(live: Live): Version {
    // Only versions that still fit the chat: a check-up on a deleted branch doesn't count.
    for (let i = live.index; i >= 0; i--) { const v = live.state.versions[i]; if (!v.quick && covers(v.covered, live.prints)) return v; }
    return live.state.versions[0];
  }
  /** Replies to learn a tracker from, newest first. An opening message seldom has one, so it doesn't count. */
  /** Replies to learn the tracker from. The card's greeting is left out (presets seldom add a tracker to it), but an opening the narrator wrote counts. */
  private trackerSamples(turns: Turn[], chatId: string): string[] {
    // A card with a greeting opens with it. A card without one (a blank or narrator card) opens with a reply the narrator wrote,
    // which carries the preset's tracker like any other. Unknown (the card couldn't be read): as if it had a greeting.
    const greetings = this.greetingsOf.get(chatId);
    const greeting = (_t: Turn, i: number) => i === 0 && (!greetings || greetings.length > 0);
    return turns.filter((t, i) => t.role === 'assistant' && !t.ooc && !greeting(t, i)).map(t => t.content).reverse();
  }
  /** The card's greetings, so an opening the narrator wrote (a blank or narrator card) isn't mistaken for one. */
  private greetingsOf = new Map<string, string[]>();
  private async loadGreetings(chatId: string) {
    if (this.greetingsOf.has(chatId)) return;
    try {
      const info = await this.chatInfo(chatId);
      if (!info.characterId) return;
      const card = await this.character(info.characterId);
      this.greetingsOf.set(chatId, [card.first_mes, ...(card.alternate_greetings ?? [])].map(g => (g ?? '').trim()).filter(Boolean));
    } catch { /* unknown */ }
  }
  /** Try to find the tracker in code, for free. Returns true if one was found. */
  private learnTracker(state: ChatState, turns: Turn[]): boolean {
    const found = guessRecipe(this.trackerSamples(turns, state.chatId));
    // A field that stopped reading (a new preset, a changed format) may be replaced; one that still reads stays as it is.
    const broken = new Set(state.checks.filter(c => c.status === 'unavailable').map(c => c.name));
    const covers = (name: string) => found.fields.some(g => g.name === name || (name === 'datetime' && (g.name === 'date' || g.name === 'time')));
    const kept = state.recipe.fields.filter(f => !broken.has(f.name) || !covers(f.name));
    const have = new Set(kept.map(f => f.name)), time = have.has('datetime');
    const extra = found.fields.filter(f => !have.has(f.name) && !(time && (f.name === 'date' || f.name === 'time')));
    if (!extra.length) return false;
    state.recipe = { fields: [...kept, ...extra], note: state.recipe.note || found.note };
    return true;
  }
  /** Who is in the scene now: listed by the tracker, or named in the narrator's latest writing. */
  private narrated(live: Live) { return live.turns.slice(-2).filter(t => t.role === 'assistant').map(t => t.content).join('\n'); }
  /** The tracker's list of who is present, only when the newest reply carries it: an older list may be out of date. */
  private listed(live: Live) {
    const value = live.values.present?.trim(), newest = spaces(live.replies[0] ?? '');
    // A list read from separate tags is joined with commas: each name has to be in the newest reply.
    return value && (newest.includes(value) || value.split(/\s*,\s*/).filter(Boolean).every(name => newest.includes(name))) ? value : undefined;
  }
  private presentNow(live: Live) { return presentPeople(live.version.notebook, this.narrated(live), this.listed(live)); }
  private repliesSince(live: Live) { const from = this.fullVersion(live).covered.length, skipped = new Set(live.state.intimate); return live.turns.filter((t, i) => i >= from && t.role === 'assistant' && !t.ooc && !skipped.has(live.prints[i])).length; }

  async view(chatId: string | null, phases: Record<string, number> = {}): Promise<ChatView | null> {
    if (!chatId) return null;
    let mark = Date.now();
    const lap = (name: string) => { const now = Date.now(); phases[name] = (phases[name] ?? 0) + now - mark; mark = now; };
    return this.serial(chatId, async () => {
      lap('waiting for the chat');
      const info = await this.chatInfo(chatId);
      lap('chat info');
      const state = await this.load(chatId) ?? this.blank(chatId);
      lap('loading the notebook');
      const readable = info.supported && this.api.permissions.has('chats') && this.api.permissions.has('chat_mutation');
      const messages = readable ? await this.api.chat.getMessages(chatId) : null;
      lap('reading messages');
      const live = messages && state.versions.length ? await this.live(state, messages) : null;
      lap('reading the story');
      // Before a notebook exists, say how much of a long chat has to be read first (one request per part).
      const earlierParts = messages && !live ? planHistory(conversation(messages)).earlier.length : 0;
      const notebook = live?.version.notebook ?? null;
      const settings = await this.settings();
      const mem = state.enabled ? this.memoryView(chatId) : null;
      const offer = live && storyMode(state.preferences) && state.enabled && state.job?.status !== 'running' && !state.skipHours && !state.intimateNow && !this.reworking(state, live) ? skipOffer(live.version.notebook, live.moment, live.clock, state.skipDismissedAt) : null;
      const lastTurn = live ? [...live.turns].reverse().find(t => t.role === 'assistant' && !t.ooc) : undefined;
      // Built even with the chronicle off: the drawer's At a glance reads it too.
      const tome = live && notebook && state.enabled && lastTurn ? buildTome({
        sandbox: state.preferences.planner === 'sandbox', messageId: lastTurn.id,
        reply: live.moment.reply ?? 0,
        latestReply: lastTurn.content,
        recentChat: live.turns.slice(-4).map(t => t.content).join('\n'),
        narrated: this.narrated(live),
        trackerPresent: this.listed(live),
        location: live.values.location,
        notebook,
        pace: state.pace,
        clock: live.clock,
        sources: live.sources,
        moment: live.moment,
        intimate: state.intimateNow && settings.intimate === 'protect',
        seen: state.seen,
        buildingId: state.building,
        quick: state.quick,
        memory: mem,
        skipOffer: offer,
      }) : null;
      lap('building the view');
      return {
        chatId, name: info.name, supported: info.supported, reason: info.reason, enabled: state.enabled, pace: state.pace, preferences: state.preferences,
        // Only code-made words reach the panel outside the spoiler fold; a model-written line could give something away.
        hasNotebook: !!notebook, summary: live ? `Last update: ${this.fullVersion(live).reason}` : '', clock: live?.clock ?? null, clockText: live ? describeClock(live.clock) : '', sources: live?.sources ?? null,
        checks: live ? state.checks : [], needsCheck: state.needsCheck || (live && !live.matched ? 'The chat changed before the notebook was written.' : ''),
        job: state.job, updatedAt: state.updatedAt, repliesSinceCheck: live ? this.repliesSince(live) : 0, skipHours: state.skipHours, notebook, behind: !!live && live.index !== state.versions.length - 1, earlierParts, quick: state.quick, dueIds: live ? dueThreads(live.version.notebook, live.moment).map(d => d.thread.id) : [],
        glance: live ? glance(live.version.notebook, live.moment, state.preferences.planner === 'sandbox') : null, reworking: !!live && this.reworking(state, live),
        talk: state.talk, notes: state.notes, quickLog: state.quickLog, traces: this.tracesOf(state), follow: followRate(state.quickLog), staged: stagedRate(state.quickLog), happenings: happeningRate(state.quickLog, notebook), voices: voiceRate(state.quickLog), codewords: state.codewords ?? [], recap: notebook?.recap ?? '', mystery: mysteryView(notebook?.mystery), canUndo: this.undoable(state) !== null, spent: storyMode(state.preferences) && !!notebook && !storyLeft(notebook), memory: mem,
        skipOffer: offer, tome: tome && state.pushed && live && state.pushed.player === [...live.turns].reverse().find(t => t.role === 'user')?.id ? { ...tome, push: { look: state.pushed.look, ...(state.pushed.landed !== undefined ? { landed: state.pushed.landed } : {}), ...(state.pushed.ready ? { ready: true } : {}), ...(state.pushed.failed ? { failed: true } : {}) } } : tome,
      };
    });
  }
  /** Chats that have a notebook, most recently played first. Chats that were deleted are left out. */
  async stories(limit = 12): Promise<StoryListing[]> {
    let paths: string[] = [];
    try { paths = await this.api.userStorage.list('chats/', this.userId); } catch { return []; }
    const ids = [...new Set(paths.map(p => /([\w-]{1,120})\.json$/.exec(p)?.[1]).filter((x): x is string => !!x))];
    const found = await Promise.all(ids.slice(0, 200).map(async (chatId): Promise<StoryListing | null> => {
      try {
        const state = await this.load(chatId);
        if (!state?.versions.length) return null;
        const chat = await this.api.chats.get(chatId, this.userId);
        if (!chat) return null;
        const character = chat.character_id ? await this.api.characters.get(chat.character_id, this.userId).catch(() => null) : null;
        const played = Number((chat as { updated_at?: number }).updated_at) || 0;
        return { chatId, character: character?.name ?? '', chatName: chat.name ?? '', playedAt: played > 1e11 ? played : played * 1000, enabled: state.enabled };
      } catch { return null; }
    }));
    return found.filter((x): x is StoryListing => !!x).sort((a, b) => b.playedAt - a.playedAt).slice(0, limit);
  }
  async snapshot(chatId: string | null, phases: Record<string, number> = {}): Promise<Snapshot> {
    let mark = Date.now();
    const lap = (name: string) => { const now = Date.now(); phases[name] = (phases[name] ?? 0) + now - mark; mark = now; };
    const permissions = await this.api.permissions.getGranted();
    lap('permissions');
    let connections: Snapshot['connections'] = [];
    if (permissions.includes('generation')) { try { connections = (await this.api.connections.list(this.userId)).map(c => ({ id: c.id, name: c.name, model: c.model })); } catch { /* unavailable */ } }
    lap('connections');
    let chat: ChatView | null = null, notice = '';
    for (const need of ['chats', 'chat_mutation', 'characters', 'interceptor', 'generation']) if (!permissions.includes(need)) notice = `Grant ${need} in Lumiverse’s Extensions panel so Grimoire can work.`;
    try { chat = permissions.includes('chats') ? await this.view(chatId, phases) : null; } catch (error) { notice = error instanceof Error ? error.message : 'This chat could not be read.'; }
    mark = Date.now();
    const decisions: Snapshot['decisions'] = { available: this.decisionsReady(), reason: this.decisionsReason(), connections: [] };
    if (decisions.available) { try { decisions.connections = (await this.api.decisions.listConnections(this.userId ? { userId: this.userId } : undefined)).map(c => ({ id: c.id, name: c.name, provider: c.provider, model: c.model, isDefault: c.is_default })); } catch { /* unavailable */ } }
    lap('decision connections');
    const settings = await this.settings();
    lap('settings');
    return { version: VERSION, permissions, connections, settings, chat, notice, decisions };
  }
  /** A small timing log of slow panel requests, kept so a "Grimoire is busy" can be traced to its cause. */
  private timingWrites: Promise<void> = Promise.resolve();
  noteTiming(entry: Record<string, unknown>): Promise<void> {
    this.timingWrites = this.timingWrites.then(async () => {
      try {
        const saved = await this.api.userStorage.getJson('timing.json', { fallback: [], userId: this.userId });
        const list = Array.isArray(saved) ? saved : [];
        await this.api.userStorage.setJson('timing.json', [...list, { ...entry, version: VERSION }].slice(-60), { userId: this.userId });
      } catch { /* timing is best effort */ }
    });
    return this.timingWrites;
  }

  // ----- Writing the notebook -------------------------------------------------
  /** `model` picks another model on the main connection; the backup connection always uses its own. */
  private asker(settings: Settings, trace?: Trace, model = ''): Ask {
    if (this.ask) return trace ? trace.wrap(this.ask) : this.ask;
    if (!settings.connectionId) throw new Error('Choose a connection in Grimoire settings first.');
    const on = (connectionId: string, chosen = ''): Ask => {
      const ask: Ask = (messages, signal) => askModel(this.api, this.userId, { ...settings, connectionId, model: chosen, ...(trace ? { meter: trace.meter } : {}) }, messages, signal);
      return trace ? trace.wrap(ask) : ask;
    };
    return withBackup(on(settings.connectionId, model), settings.backupId ? on(settings.backupId) : null, trace?.backup);
  }
  /** Timing records of running jobs, by job id. */
  private traces = new Map<string, Trace>();
  /** Saved timing records, plus the running job's so far. */
  private tracesOf(state: ChatState): JobTrace[] {
    const saved = state.traces ?? [];
    const running = state.job?.status === 'running' ? this.traces.get(state.job.id) : undefined;
    return running ? [...saved, running.live()] : saved;
  }
  /** Keep a finished job's timing record with the chat, newest last. */
  private async keepTrace(chatId: string, job: Job) {
    const trace = this.traces.get(job.id);
    this.traces.delete(job.id);
    if (!trace?.requests.length) return;
    await this.serial(chatId, async () => {
      const current = await this.load(chatId);
      if (!current) return;
      const status = current.job?.id === job.id ? current.job.status : 'complete';
      current.traces = [...(current.traces ?? []), trace.done(status)].slice(-TRACES_KEPT);
      await this.save(current);
    });
  }
  private async character(characterId: string) {
    const character = await this.api.characters.get(characterId, this.userId);
    if (!character) throw new Error('This chat’s character could not be read.');
    return character;
  }
  /** Read the Room retellings already written, by chat and reply text, so reopening costs nothing. */
  private rooms = new Map<string, { key: string; reading: RoomReading }>();
  /** The die for storylines left alone. Replaceable in tests. */
  random: () => number = Math.random;
  /**
   * The latest reply retold in plain words, with things the player's character could do next. Runs only when the
   * player opens Read the Room, outside the chat's queue so a long check-up doesn't hold it up. It is given only
   * what the player can already see, never the notebook, so it cannot give anything away.
   */
  async readRoom(chatId: string, messageId: string): Promise<RoomReading> {
    const state = await this.load(chatId);
    if (!state?.versions.length) throw new Error('Write a notebook for this chat first.');
    const messages = await this.api.chat.getMessages(chatId);
    const live = await this.live(state, messages);
    const reply = live && [...live.turns].reverse().find(t => t.role === 'assistant' && !t.ooc);
    if (!live || !reply) throw new Error('There is no reply to read yet.');
    if (messageId && reply.id !== messageId) throw new Error('The chat has moved on. Open Read the Room on the newest reply.');
    const key = `${reply.id}:${(await fingerprints([reply]))[0]}`, kept = this.rooms.get(chatId);
    if (kept?.key === key) return kept.reading;
    const settings = await this.settings(), persona = await this.persona();
    const player = [...live.turns].reverse().find(t => t.role === 'user' && !t.ooc);
    const people = presentPeople(live.version.notebook, this.narrated(live), this.listed(live)).slice(0, 6).map(p => ({ name: p.name, role: p.role }));
    const on = (connectionId: string, model = ''): Ask => (m, signal) => askModel(this.api, this.userId, { connectionId, model, maxOutputTokens: ROOM_TOKENS, reasoningMode: settings.reasoningMode }, m, signal);
    const ask: Ask = this.ask ?? withBackup(on(settings.roomConnectionId || settings.connectionId, settings.roomModel ?? ''), settings.backupId ? on(settings.backupId) : null);
    if (!this.ask && !settings.roomConnectionId && !settings.connectionId) throw new Error('Choose a connection in Grimoire settings first.');
    const reading = await askJson(ask, roomMessages({
      reply: readable(reply.content, 12_000), said: readable(splitOoc(player?.content ?? '').story, 2000),
      persona: persona ? { name: persona.name, description: persona.description.slice(0, 1500) } : null, people, place: live.values.location ?? '',
    }), checkRoom, AbortSignal.timeout(120_000));
    this.rooms.set(chatId, { key, reading });
    return reading;
  }
  private async persona(): Promise<Material['persona']> {
    if (!this.api.permissions.has('personas')) return null;
    try { const p = await this.api.personas.getActive(this.userId); return p ? { name: p.name, description: p.description.slice(0, 6000) } : null; } catch { return null; }
  }
  /** Every entry in the card's and the chat's lorebooks, in book order. */
  private async loreEntries(chatId: string, characterId: string): Promise<LoreEntry[]> {
    if (!this.api.permissions.has('world_books')) return [];
    const books: string[] = [];
    try { books.push(...(await this.character(characterId)).world_book_ids); } catch { /* none */ }
    try { const meta = record((await this.api.chats.get(chatId, this.userId))?.metadata); if (Array.isArray(meta.chat_world_book_ids)) books.push(...meta.chat_world_book_ids.filter((id): id is string => typeof id === 'string')); } catch { /* none */ }
    const out: LoreEntry[] = [];
    for (const bookId of [...new Set(books)].slice(0, 8)) {
      try {
        // Big setting books run past one page.
        for (let offset = 0; offset < 1000; offset += 100) {
          const page = await this.api.world_books.entries.list(bookId, { limit: 100, offset, userId: this.userId });
          page.data.forEach((raw, i) => { const entry = toEntry(raw, `${bookId}:${offset + i}`); if (entry) out.push(entry); });
          if (page.data.length < 100 || offset + page.data.length >= page.total) break;
        }
      } catch { /* optional */ }
    }
    return out;
  }
  // ----- Lumiverse's memory (Memory Cortex), read only ----------------------------
  private memoriesReady(): boolean {
    return this.api.permissions.has('memories') && !!(this.api as unknown as { memories?: { cortex?: unknown } }).memories?.cortex;
  }
  /** One cortex search, or null if it fails or takes too long. */
  private async cortex(chatId: string, queryText: string, topK: number, exclude?: string, ms = 8000): Promise<CortexResultDTO | null> {
    const text = queryText.replace(/\s+/g, ' ').trim().slice(-2000);
    if (!text || !this.memoriesReady()) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.api.memories.cortex.query({ chatId, queryText: text, topK, includeConsolidations: true, includeRelationships: true, ...(exclude ? { excludeMessageIds: [exclude] } : {}), ...(this.userId ? { userId: this.userId } : {}) }),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms); }),
      ]);
    } catch { return null; } finally { if (timer) clearTimeout(timer); }
  }
  /** What Lumiverse remembers that bears on these questions, merged and kept within room. */
  private async recall(chatId: string, queries: string[], room: number, exclude?: string, ms?: number): Promise<Recall> {
    if (!this.memoriesReady()) return NO_RECALL;
    const results = await Promise.all(queries.filter(q => q.trim()).slice(0, 4).map(q => this.cortex(chatId, q, 8, exclude, ms)));
    return toRecall(results, room);
  }
  /** For check-ups and talk: memories near the scene, and near each open storyline. */
  private async recallFor(chatId: string, chat: Array<{ content: string }>, notebook: Notebook): Promise<Recall> {
    const open = notebook.threads.filter(t => t.status === 'open');
    const main = open.find(t => t.id === notebook.arc.main);
    return this.recall(chatId, [chat.slice(-4).map(t => t.content).join('\n'), ...[main, ...open.filter(t => t !== main)].filter(Boolean).slice(0, 3).map(t => `${t!.title}. ${t!.why}`)], RECALL_ROOM.plan, undefined, 20_000);
  }
  /** Counts for the panel, so you can see how well the memory is keeping up. Looked up at most once a minute. */
  private memoryCounts = new Map<string, { at: number; people: number; ties: number; summaries: number }>();
  private lastRecall = new Map<string, NonNullable<MemoryView['last']>>();
  /**
   * What the Memory Cortex holds for this chat. Counting can be slow on a big chat, so the panel never waits for
   * it: it shows the last counts and refreshes them in the background (at most once a minute).
   */
  private memoryRefreshing = new Set<string>();
  private memoryView(chatId: string): MemoryView | null {
    if (!this.memoriesReady()) return null;
    const counts = this.memoryCounts.get(chatId);
    if ((!counts || Date.now() - counts.at > 60_000) && !this.memoryRefreshing.has(chatId)) {
      this.memoryRefreshing.add(chatId);
      const m = this.api.memories, opts = this.userId ? { userId: this.userId } : undefined;
      void Promise.all([
        m.entities.list(chatId, opts).then(x => x.length).catch(() => 0),
        m.relations.list(chatId, this.userId).then(x => x.length).catch(() => 0),
        m.consolidations.list(chatId, opts).then(x => x.length).catch(() => 0),
      ]).then(([people, ties, summaries]) => {
        const first = !this.memoryCounts.has(chatId);
        this.memoryCounts.set(chatId, { at: Date.now(), people, ties, summaries });
        if (first) this.changed();
      }).finally(() => this.memoryRefreshing.delete(chatId));
    }
    if (!counts) return null;
    return { people: counts.people, ties: counts.ties, summaries: counts.summaries, last: this.lastRecall.get(chatId) ?? null };
  }

  /** Search by meaning with the player's embedding connection, when Lumiverse offers it and the permission is granted. */
  private meaningIndex: MeaningIndex | null = null;
  private meaning(): MeaningIndex | null {
    const caps = record(record(this.api.host).capabilities);
    if (!this.api.permissions.has('embeddings') || !caps['embeddings-v1'] || !this.api.embeddings) return null;
    return this.meaningIndex ??= new MeaningIndex(async (texts, kind, signal) => {
      const result = await this.api.embeddings.embed({ texts, input_type: kind, ...(this.userId ? { userId: this.userId } : {}) }, { signal });
      return { vectors: result.embeddings, model: `${result.connection_id}:${result.model}:${result.dimensions}` };
    });
  }
  /** The lore that matters now: `focus` texts first to last by importance, and `queries` to search by meaning. */
  private async lore(chatId: string, characterId: string, focus: string[], room: LoreRoom, queries: Query[] = []): Promise<Lore> {
    const entries = await this.loreEntries(chatId, characterId);
    if (!entries.length) return NO_LORE;
    let active = new Set<string>();
    try { active = new Set((await this.api.world_books.getActivated(chatId, this.userId)).map(e => e.id)); } catch { /* not available */ }
    let meaning: Map<string, number> | undefined;
    const index = this.meaning();
    // A search that fails or takes too long falls back to keywords and chapter names.
    if (index && queries.length) try { meaning = await index.scores(entries, queries, AbortSignal.timeout(90_000)); } catch { meaning = undefined; }
    return pickLore(entries, focus, active, room, meaning?.size ? meaning : undefined);
  }
  /** For check-ups and talk: lore touched by the recent chat, then by the notebook's own plans. */
  private async loreFor(chatId: string, chat: Array<{ content: string }>, notebook: Notebook): Promise<Lore> {
    try {
      const info = await this.chatInfo(chatId);
      if (!info.characterId) return NO_LORE;
      const plans = JSON.stringify({ story: notebook.story, people: notebook.people, threads: notebook.threads.filter(t => t.status === 'open'), beats: notebook.beats.filter(b => b.status === 'possible'), seeds: notebook.seeds });
      const recent = chat.slice(-6).map(t => t.content).join('\n');
      // Searched by meaning: the scene now, each open storyline and where it goes next, and what the story is about.
      const queries: Query[] = [{ text: recent.slice(-6000), weight: 1 },
        ...notebook.threads.filter(t => t.status === 'open').slice(0, 6).map(t => ({ text: `${t.title}. ${t.why} ${t.steps.filter(s => s.status === 'waiting').map(s => s.text).join(' ')}`, weight: t.id === notebook.arc.main ? 1 : 0.9 })),
        { text: `${notebook.story.question} ${notebook.story.direction} ${notebook.story.stakes}`, weight: 0.8 }];
      return await this.lore(chatId, info.characterId, [recent, chat.map(t => t.content).join('\n'), plans], LORE_ROOM.update, queries);
    } catch { return NO_LORE; }
  }
  private async material(chatId: string, characterId: string, messages: Messages, recent: Piece[], storySoFar: string, ideas = ''): Promise<Material> {
    const character = await this.character(characterId);
    const persona = await this.persona();
    const chatText = recent.map(p => p.content).join('\n');
    const focus = [ideas, `${character.scenario}\n${character.first_mes}`, chatText, `${character.description}\n${character.personality}`, persona?.description ?? '', storySoFar];
    const queries: Query[] = [{ text: ideas, weight: 1 }, { text: focus[1], weight: 1 }, { text: chatText.slice(-6000), weight: 0.9 }, { text: focus[3], weight: 0.8 }, { text: focus[4], weight: 0.6 }, { text: storySoFar, weight: 0.7 }];
    const [lore, memory] = await Promise.all([this.lore(chatId, characterId, focus, LORE_ROOM.create, queries),
      // What Lumiverse already remembers of this chat (empty for a new one).
      this.recall(chatId, [chatText.slice(-3000), storySoFar.slice(-3000), ideas].filter(Boolean), RECALL_ROOM.plan, undefined, 20_000)]);
    const turns = conversation(messages);
    let variables: Record<string, string> = {};
    try { variables = Object.fromEntries(Object.entries(await this.api.variables.chat.list(chatId)).slice(0, 40).map(([k, v]) => [k, String(v).slice(0, 500)])); } catch { /* none */ }
    return { character: { name: character.name, description: character.description.slice(0, 12_000), personality: character.personality.slice(0, 4000), scenario: character.scenario.slice(0, 4000), firstMessage: character.first_mes.slice(0, 6000) },
      persona, lore, storySoFar, chat: recent, replies: storyReplies(turns).slice(-3).map(t => t.content.slice(0, 20_000)), variables, memory };
  }
  private startJob(state: ChatState, kind: Job['kind'], label: string): { job: Job; signal: AbortSignal } {
    if (this.running.has(state.chatId)) throw new Error('The notebook is already being updated. Wait for it to finish.');
    const controller = new AbortController();
    this.running.set(state.chatId, controller);
    const job: Job = { id: uuid(), kind, status: 'running', label, startedAt: Date.now() };
    state.job = job;
    this.traces.set(job.id, new Trace(kind, label, job.startedAt, () => this.changed()));
    return { job, signal: controller.signal };
  }
  private track(task: Promise<void>) { this.tasks.add(task); void task.finally(() => this.tasks.delete(task)); }
  async waitForJobs() { while (this.tasks.size) await Promise.all([...this.tasks]); }
  private explain(error: unknown) {
    // Check failures name threads and people, so the panel gets a spoiler-free version. The model still sees the details when asked to fix its reply.
    if (error instanceof NotebookError) return `The model’s reply did not pass Grimoire’s checks, so nothing was changed. Details: ${error.safe}`;
    if (error instanceof ModelError) return error.message;
    return error instanceof Error && error.message.length < 300 ? error.message : 'Something went wrong. Your notebook was not changed.';
  }

  async create(chatId: string, preferencesInput: unknown, ideasInput: unknown = '', keepIdeas: unknown = false): Promise<Job> {
    // Your ideas for the story, if any: the first notebook is built around them.
    const ideas = typeof ideasInput === 'string' ? ideasInput.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '';
    if (ideas.length > TALK_LIMITS.ideas) throw new Error(`Keep your ideas under ${TALK_LIMITS.ideas} characters.`);
    const pin = keepIdeas === true && !!ideas;
    return this.serial(chatId, async () => {
      const info = await this.chatInfo(chatId);
      if (!info.supported) throw new Error(info.reason);
      // Lumiverse groups reading a chat's messages under chat_mutation. Grimoire only reads them.
      if (!this.api.permissions.has('chat_mutation')) throw new Error('Grant chat_mutation in Lumiverse’s Extensions panel. Grimoire needs it to read the chat’s messages; it never changes them.');
      const settings = await this.settings(), ask = this.asker(settings);
      const state = await this.load(chatId) ?? this.blank(chatId);
      state.preferences = validPreferences(preferencesInput);
      const { job, signal } = this.startJob(state, 'create', 'Writing the notebook');
      const traced = this.asker(settings, this.traces.get(job.id));
      await this.save(state); this.changed();
      this.track((async () => {
        try {
          const messages = await this.api.chat.getMessages(chatId);
          const plan = planHistory(conversation(messages));
          // A long chat is read from the start first, part by part, so older chats keep their history.
          let storySoFar = '';
          if (plan.earlier.length) {
            const character = (await this.character(info.characterId)).name, persona = (await this.persona())?.name ?? '';
            for (const [i, part] of plan.earlier.entries()) {
              await this.progress(chatId, job, `Reading the story so far (${i + 1} of ${plan.earlier.length})`);
              storySoFar = await askJson(traced, digestMessages({ character, persona, part: i + 1, parts: plan.earlier.length, record: storySoFar, chat: part }), value => {
                const text = plainBlock(record(value).record, 12_000);
                if (!text) throw new NotebookError('"record" is empty. Write the story so far as plain text.');
                return text;
              }, signal, this.traces.get(job.id)?.sentBack);
            }
            await this.progress(chatId, job, 'Writing the notebook');
          }
          await this.loadGreetings(chatId);
          const material = await this.material(chatId, info.characterId, messages, plan.recent, storySoFar, ideas);
          let round = 0;
          // A mystery story takes two requests: the notebook first, then the mystery written onto it.
          const { mystery: wantsMystery, ...withoutMystery } = state.preferences;
          const light = !storyMode(state.preferences);
          const preferences = light && !(settings.quick.enabled && this.decisionsReady()) ? { ...state.preferences, happenings: false } : state.preferences;
          const result = await askJson(traced, creationMessages(material, preferences, ideas, pin), value => {
            round++;
            const output = record(value);
            const initial = record(output.notebook);
            // An open world needs no driving question. Old readers still expect a short label.
            const first = validateNotebook(tidyNotebook(preferences.planner === 'sandbox' && !String(record(initial.story).question ?? '').trim() && Array.isArray(initial.people)
              ? { ...initial, story: { ...record(initial.story), question: 'Life around the player' } } : initial));
            if (state.preferences.planner !== 'sandbox') delete first.life;
            if (light) {
              // Only the quick check can bring one in. A first notebook cannot mark one followed.
              if (first.happenings) first.happenings = happeningsOn(preferences) ? mergeHappenings(undefined, first.happenings, first.threads) : undefined;
              this.traces.get(job.id)?.happenings(happeningsOn(preferences) ? happeningsNeeded() : null, record(output.notebook).happenings, readyCount(first.happenings, preferences.planner === 'sandbox'));
            }
            const ruled = withOwnWords(storyRules(null, first, round, {}, withoutMystery), output.playerPeople, ideas);
            const notes = pin ? (Array.isArray(output.notes) ? output.notes : []).map(n => plain(n, TALK_LIMITS.note)).filter(Boolean).slice(0, 4) : [];
            return { notebook: withoutTimes(ruled), recipe: validateRecipe(output.tracker).recipe, notes };
          }, signal, this.traces.get(job.id)?.sentBack);
          let mysteryMissed = false;
          if (wantsMystery) {
            await this.progress(chatId, job, 'Writing the mystery');
            let mysteryRound = 0;
            try {
              result.notebook = await askJson(traced, firstMysteryMessages(result.notebook, material, state.preferences), value => {
                mysteryRound++;
                const output = record(value);
                const changes = output.mystery && !record(output.changes).mystery ? { ...record(output.changes), mystery: output.mystery } : output.changes;
                const proposed = applyChanges(result.notebook, changes);
                if (!proposed || !record(changes).mystery) throw new NotebookError('Return "changes" with "mystery", and any people, threads, or seeds it needs.');
                return withoutTimes(mysteryOnto(validateNotebook(tidyNotebook(proposed, result.notebook)), mysteryRound, state.preferences));
              }, signal, this.traces.get(job.id)?.sentBack);
            } catch (error) {
              // Stopped: nothing is kept, as with any job. Otherwise the notebook stands, without a mystery.
              if (signal.aborted || error instanceof ModelError && error.code === 'CANCELLED') throw error;
              mysteryMissed = true;
            }
          }
          // The story opens now: the main storyline's first moment is due with the first reply.
          if (!light) result.notebook = openArc(result.notebook, 'story');
          await this.serial(chatId, async () => {
            const current = await this.load(chatId) ?? state;
            if (current.job?.id !== job.id) return;
            current.recipe = result.recipe;
            const after = await this.api.chat.getMessages(chatId);
            const turns = this.turns(current.recipe, after), prints = await fingerprints(turns);
            this.learnTracker(current, turns);
            const learned = current.recipe;
            const replies = storyReplies(turns).map(t => t.content).reverse();
            let variables: Record<string, string> = {};
            try { variables = await this.api.variables.chat.list(chatId); } catch { /* none */ }
            const checks = checkRecipe(learned, replies, variables), values = readTracker(learned, checks, replies, variables);
            const types = Object.fromEntries(learned.fields.map(f => [f.name, f.type])) as Record<string, FieldType>;
            const { clock } = liveClock(result.notebook.clock, values, types);
            let notebook = stamp({ ...result.notebook, clock }, { hours: absoluteHours(clock), reply: storyReplies(this.turns(current.recipe, messages)).length });
            if (state.preferences.planner === 'sandbox') notebook = peopleAt(notebook, absoluteHours(clock), presentPeople(notebook, replies[0] ?? '', values.present));
            // Covers only what the model actually read, so a reply that arrived meanwhile is picked up by the next check-up.
            const covered = await fingerprints(conversation(messages));
            const visit = state.preferences.planner === 'sandbox'
              ? visitAfter(notebook, undefined, null, values.location, absoluteHours(clock), storyReplies(this.turns(current.recipe, messages)).length, current.pace !== 'quiet') : undefined;
            current.versions = [{ ...(visit ? { visit } : {}), notebook, covered, at: Date.now(), reason: 'Notebook written', ...(values.location ? { location: values.location } : {}) }];
            // Ideas you asked to keep become pinned notes, in the model's short form or your own words.
            if (pin) { const texts = result.notes.length ? result.notes : [plain(ideas, TALK_LIMITS.note)]; current.notes = [...current.notes, ...texts.map(text => ({ id: uuid(), text, at: Date.now() }))].slice(-TALK_LIMITS.notes); }
            current.checks = checks; current.enabled = true; current.needsCheck = covers(covered, prints) ? '' : 'The chat changed while the notebook was being written.';
            current.job = { ...job, status: 'complete', label: mysteryMissed ? NO_MYSTERY : 'Notebook ready' };
            await this.save(current);
          });
        } catch (error) { await this.failJob(chatId, job, error); }
        finally { this.running.delete(chatId); await this.keepTrace(chatId, job).catch(() => {}); this.changed(); }
      })());
      return job;
    });
  }
  /** Show how far a long job has got. */
  private async progress(chatId: string, job: Job, label: string) {
    await this.serial(chatId, async () => {
      const current = await this.load(chatId);
      if (!current || current.job?.id !== job.id) return;
      current.job = { ...current.job, label }; await this.save(current);
    });
    const trace = this.traces.get(job.id); if (trace) trace.step = label;
    this.changed();
  }
  private async failJob(chatId: string, job: Job, error: unknown) {
    await this.serial(chatId, async () => {
      const current = await this.load(chatId);
      if (!current || current.job?.id !== job.id) return;
      let turns: number | undefined;
      try { turns = conversation(await this.api.chat.getMessages(chatId)).length; } catch { /* unknown */ }
      const stopped = error instanceof ModelError && error.code === 'CANCELLED';
      current.job = stopped ? { ...job, status: 'failed', label: 'Stopped', error: 'Nothing was changed.' }
        : { ...job, status: 'failed', label: job.kind === 'create' ? 'The notebook could not be written' : job.kind === 'talk' ? 'Grimoire could not answer' : 'The check-up could not finish', error: this.explain(error), ...(turns !== undefined ? { failedAtTurn: turns } : {}) };
      await this.save(current);
    }).catch(() => {});
  }

  // ----- Check-ups --------------------------------------------------------------
  async checkup(chatId: string, reason: string): Promise<Job | null> {
    return this.serial(chatId, () => this.startCheckup(chatId, reason));
  }
  /** Must run inside the chat's queue. */
  private async startCheckup(chatId: string, reason: string): Promise<Job | null> {
    if (this.running.has(chatId)) return null;
    await this.loadGreetings(chatId);
    const state = await this.load(chatId);
    if (!state?.versions.length || !state.enabled) throw new Error('Turn the notebook on for this chat first.');
    const settings = await this.settings(), ask = this.asker(settings);
    const live = await this.live(state, await this.api.chat.getMessages(chatId));
    if (!live) return null;
    // Routine check-ups are bookkeeping and can go to a cheaper connection. Big moments, and a full review every few
    // check-ups, go to the main one, where judgment matters.
    state.checkups = (state.checkups ?? 0) + 1;
    // The cheaper choice can be another connection, another model on the same one, or both.
    const cheapModel = settings.checkupModel?.trim() ?? '';
    const cheap = (settings.checkupConnectionId && settings.checkupConnectionId !== settings.connectionId) || cheapModel ? settings.checkupConnectionId || settings.connectionId : '';
    const review = !!cheap && state.checkups % REVIEW_EVERY === 0;
    const strong = !cheap || review || BIG_MOMENTS.some(b => reason.startsWith(b));
    const { job, signal } = this.startJob(state, 'checkup', review ? 'Reviewing the whole notebook' : 'Updating the notebook');
    // Check-ups think less than notebook writing does, unless the player chose otherwise. A review thinks like notebook writing.
    const traced = this.asker({ ...settings, connectionId: strong ? settings.connectionId : cheap, reasoningMode: review ? settings.reasoningMode : settings.checkupReasoning ?? settings.reasoningMode }, this.traces.get(job.id), strong ? '' : cheapModel);
    await this.save(state); this.changed();
    const base = live.version, read = live.prints.slice();
    // Happenings the player is following when this starts: this check-up grows them.
    const following = (base.notebook.happenings ?? []).filter(h => h.status === 'following').map(h => h.id);
    // Words, not markup: preset panels and styling can be most of a reply.
    // From the last full check-up: quick checks don't read the story for the notebook.
    const chat = live.turns.slice(Math.max(0, this.fullVersion(live).covered.length - 4)).slice(-60).map(t => ({ role: t.role, content: told(t, 8000) }));
    // The raw replies, only while a tracker still has to be learned or fixed.
    const learning = !state.recipe.fields.length || live.state.checks.some(c => c.status === 'unavailable');
    const sandbox = state.preferences.planner === 'sandbox';
    const observed = sandbox ? { ...peopleAt(base.notebook, live.now, this.presentNow(live)), life: lifeAt(base.notebook.life ?? [], live.now) } : base.notebook;
    const input = {
      notebook: { ...observed, clock: live.clock, life: sandbox ? observed.life : undefined }, pace: state.pace, chat, trackerText: live.text, trackerValues: live.values, trackerChecks: live.state.checks, recipe: state.recipe,
      clockOwner: { day: live.sources.day, hour: live.sources.hour }, due: dueThreads(base.notebook, live.moment).map(d => ({ thread: d.thread.id, step: d.step.id })),
      // Happenings need the quick check to come in at all; without it, check-ups don't spend words writing them.
      skipHours: state.skipHours, reason, review, preferences: settings.quick.enabled && this.decisionsReady() ? state.preferences : { ...state.preferences, happenings: false }, resync: state.resync !== null, held: state.held, notes: state.notes.map(n => n.text), part: partProgress(base.notebook, live.moment), replan: state.replan, replies: learning ? this.trackerSamples(live.turns, chatId).slice(0, 2).map(r => r.slice(0, 20_000)) : [],
      lore: NO_LORE as Lore, memory: undefined as Recall | undefined,
      away: awayPeople(base.notebook, state.seen, this.presentNow(live), live.moment).slice(0, 6).map(a => `${a.person.name} (last seen ${a.replies} replies ago)`),
      places: recentPlaces(state.versions, live.values.location),
    };
    this.track((async () => {
      try {
        // Lore and memories can take a while (searching a big lorebook by meaning, asking the Memory Cortex), so
        // they are gathered here, outside the chat's queue: the panel and the next reply's note never wait on them.
        const context = sandbox ? sandboxContext(observed, live.values.location, base.visit) : base.notebook;
        input.lore = await this.loreFor(chatId, chat, context);
        input.memory = await this.recallFor(chatId, chat, context);
        let round = 0;
        const result = await askJson(traced, checkupMessages(input), value => {
          round++;
          const output = record(value);
          // A check-up lists only what changes (much less to write, so cheaper and faster); a whole notebook is still read.
          const proposed = output.notebook && typeof output.notebook === 'object' ? output.notebook : applyChanges(observed, output.changes) ?? structuredClone(observed);
          let revised = validateNotebook(tidyNotebook(proposed, base.notebook));
          // Pacing rules: the first answer that breaks one is sent back; a second gets the plainest fix.
          const rules = { speedUps: Object.fromEntries(Object.entries(record(output.speedUps)).map(([k, v]) => [k, typeof v === 'string' ? v : ''])) };
          revised = storyRules(base.notebook, revised, round, rules, state.preferences, true);
          if (!storyMode(state.preferences)) {
            // A light record carries only the visible parts of old threads. Preserve their private plans on disk.
            const before = base.notebook;
            const grown = new Set(before.happenings?.filter(h => h.status === 'grown').map(h => h.thread));
            const story = sandbox && before.arc.main ? { ...before.story, cameOut: revised.story.cameOut, hiddenTruth: revised.story.hiddenTruth } : revised.story;
            revised = { ...revised, story, arc: before.arc, beats: before.beats, seeds: before.seeds, threads: revised.threads.map(t => {
              const old = before.threads.find(o => o.id === t.id);
              if (!old || grown.has(t.id)) return t;
              if (sandbox && old.steps.length) return old;
              return { ...old, status: t.status, closedReason: t.closedReason, people: t.people };
            }) };
          }
          const worldAt = Math.max(live.now, absoluteHours(liveClock(revised.clock, live.values, live.types).clock));
          let merged = mergeRevision(base.notebook, revised, live.moment, sandbox ? { worldAt } : {});
          if (sandbox) merged = peopleAt(merged, worldAt, presentPeople(merged, this.narrated(live), this.listed(live)));
          // A new part of the story opens with its main storyline's first moment.
          if (storyMode(state.preferences) && isNewArc(base.notebook, merged)) merged = openArc(merged, 'chapter');
          const asked = happeningsOn(input.preferences) ? happeningsNeeded(base.notebook.happenings, sandbox) : null;
          this.traces.get(job.id)?.happenings(asked, record(output.notebook ?? output.changes).happenings, readyCount(merged.happenings, sandbox));
          // Storylines that ran their course without the player end one way or another: code rolls which.
          if (storyMode(state.preferences)) merged = settleAlone(merged, live.moment, this.random);
          // Time only moves forward. A clock that went back keeps the time from before the check-up;
          // tracker-owned parts are read again below either way.
          if (absoluteHours(liveClock(merged.clock, live.values, live.types).clock) < absoluteHours(live.clock)) merged = { ...merged, clock: live.clock };
          return { notebook: merged, recipe: output.tracker ? validateRecipe(output.tracker).recipe : null, early: !storyMode(state.preferences) ? 0 : earlySteps(base.notebook, merged, live.moment) };
        }, signal, this.traces.get(job.id)?.sentBack);
        await this.serial(chatId, async () => {
          const current = await this.load(chatId);
          if (!current || current.job?.id !== job.id) return;
          const prints = await fingerprints(conversation(await this.api.chat.getMessages(chatId)));
          // The chat it read must still be the chat. A swipe or edit meanwhile means the result describes a different story.
          if (!covers(read, prints)) {
            current.job = { ...job, status: 'failed', label: 'Skipped: the chat changed during the check-up', error: 'It will run again shortly.' };
            current.needsCheck = 'The chat changed during the last check-up.';
            await this.save(current); return;
          }
          if (result.recipe && result.recipe.fields.length) current.recipe = result.recipe;
          else this.learnTracker(current, live.turns);
          const types = Object.fromEntries(current.recipe.fields.map(f => [f.name, f.type])) as Record<string, FieldType>;
          const { clock } = liveClock(result.notebook.clock, live.values, types);
          // The chat went on while this ran: happenings the quick check moved on meanwhile keep that progress.
          const newest = current.versions.at(-1);
          const written = newest && newest.covered.length > read.length && covers(read, newest.covered) ? carryProgress(result.notebook, newest.notebook) : result.notebook;
          if (current.growing && following.includes(current.growing)) current.growing = undefined;
          let visit = newest && covers(read, newest.covered) && covers(newest.covered, prints) ? newest.visit : base.visit;
          // A new place can first appear in this very update, after the quick check read the old list.
          if (sandbox && live.values.location && (!visit || visit.focus === 'free') && current.pace !== 'quiet' &&
              !current.intimateNow && written.rhythm === 'calm' && !written.happenings?.some(h => h.status === 'out' || h.status === 'following')) {
            const here = localNow(written, absoluteHours(clock), live.values.location);
            if (here && (here.id !== visit?.here || here.now !== (visit.pending ?? visit.noticed))) visit = visitAfter(written, visit, null, live.values.location, absoluteHours(clock), live.moment.reply ?? 0, true);
          }
          const version: Version = { ...(sandbox && visit ? { visit } : {}), notebook: { ...written, clock }, covered: read, at: Date.now(), reason, ...(live.values.location ? { location: live.values.location } : {}) };
          // Keep the base version and anything before it; drop versions from a history that no longer matches.
          const kept = current.versions.filter((v, i) => i === 0 || covers(v.covered, read));
          current.versions = prune([...kept, version].filter((v, i, all) => all.indexOf(v) === i));
          current.needsCheck = ''; current.queued = ''; current.held = []; current.resync = null;
          // A re-plan done; otherwise steps that happened before they were offered count as running ahead.
          if (input.replan) { current.replan = false; current.replannedAt = live.moment.reply ?? 0; current.paceSignals = []; }
          else if (result.early) this.paceSignal(current, live.moment, result.early);
          current.job = { ...job, status: 'complete', label: 'Notebook updated' };
          await this.save(current);
        });
      } catch (error) { await this.failJob(chatId, job, error); }
      finally { this.running.delete(chatId); await this.keepTrace(chatId, job).catch(() => {}); this.changed(); }
    })());
    return job;
  }

  // ----- Talking to Grimoire ------------------------------------------------------
  /**
   * The player's message to Grimoire. One model request: it either asks one
   * short question back, or changes the plans and says what it will do.
   */
  async talk(chatId: string, text: unknown, keep: unknown): Promise<Job> {
    const message = typeof text === 'string' ? text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '';
    if (!message) throw new Error('Write something for Grimoire first.');
    if (message.length > TALK_LIMITS.message) throw new Error(`Keep it under ${TALK_LIMITS.message} characters.`);
    return this.startTalk(chatId, message, keep === true, null);
  }
  /** The buttons: get a stalled story moving, or start a new chapter. One model request. */
  async push(chatId: string, kind: unknown): Promise<Job> {
    if (!PUSH_KINDS.includes(kind as PushKind)) throw new Error('Pick how to get things moving.');
    if (kind === 'secret') {
      const state = await this.serial(chatId, () => this.load(chatId));
      const notebook = state?.versions.at(-1)?.notebook;
      if (notebook && !secretsLeft(notebook)) throw new Error('Every secret in this story has already come out. Try another kind.');
    }
    return this.startTalk(chatId, PUSH_LABELS[kind as PushKind], false, kind as PushKind);
  }
  /**
   * Add a mystery to a story that is already under way. Once added it stays: its answer is fixed, and it ends
   * only by being solved or by coming out on its own.
   */
  async addMystery(chatId: string, aboutInput: unknown = ''): Promise<Job> {
    const about = typeof aboutInput === 'string' ? aboutInput.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 300) : '';
    const state = await this.serial(chatId, () => this.load(chatId));
    const notebook = state?.versions.at(-1)?.notebook;
    if (!notebook) throw new Error('Write a notebook for this chat first.');
    if (notebook.mystery?.status === 'open') throw new Error('This story already has a mystery. It stays until it is solved.');
    if (state!.preferences.planner === 'sandbox') throw new Error('Choose Story to start a mystery.');
    if (state!.preferences.planner === 'preset') throw new Error('In this chat your preset plans the story, so Grimoire can’t run a mystery here. Switch “Who plans the story” back to Story to add one.');
    return this.startTalk(chatId, about ? `${PUSH_LABELS.mystery}: ${about}` : PUSH_LABELS.mystery, false, 'mystery');
  }
  private startTalk(chatId: string, message: string, keep: boolean, push: PushKind | null): Promise<Job> {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state?.versions.length) throw new Error('Write a notebook for this chat first.');
      if (this.running.has(chatId)) throw new Error('Grimoire is busy updating the notebook. Try again in a moment.');
      const settings = await this.settings(), ask = this.asker(settings);
      const live = await this.live(state, await this.api.chat.getMessages(chatId));
      if (!live) throw new Error('Write a notebook for this chat first.');
      if (push && state.preferences.planner === 'sandbox') throw new Error('In Sandbox, type $grimoire for a local opportunity.');
      state.talk = [...state.talk, { from: 'you' as const, text: message, at: Date.now(), ...(keep ? { keep: true as const } : {}) }].slice(-TALK_LIMITS.lines);
      const { job, signal } = this.startJob(state, 'talk', push === 'chapter' ? CHAPTER_WORKING : push === 'mystery' ? 'Grimoire is writing a mystery' : push ? 'Grimoire is setting something in motion' : 'Grimoire is thinking');
      const traced = this.asker(settings, this.traces.get(job.id));
      await this.save(state); this.changed();
      const base = live.version, read = live.prints.slice();
      // A button press is its own request, not part of a conversation.
      const open = push ? state.talk.slice(-1) : openExchange(state.talk), earlier = state.talk.slice(0, state.talk.length - open.length).slice(-6);
      const pinning = open.some(line => line.from === 'you' && line.keep);
      const input = {
        notebook: state.preferences.planner === 'sandbox' ? sandboxContext({ ...base.notebook, life: lifeAt(base.notebook.life ?? [], live.now) }, live.values.location, base.visit) : base.notebook,
        preferences: state.preferences, storyTime: describeClock(live.clock),
        chat: live.turns.slice(-12).map(t => ({ role: t.role, content: told(t, 4000) })),
        earlier: earlier.map(l => ({ from: l.from, text: l.text })), exchange: open.map(l => ({ from: l.from, text: l.text })),
        notes: state.notes.map(n => n.text), keep: pinning, push, mustAct: open.filter(l => l.from === 'grimoire' && l.asked).length >= 2,
        lore: NO_LORE as Lore, memory: NO_RECALL as Recall,
      };
      [input.lore, input.memory] = await Promise.all([this.loreFor(chatId, input.chat, input.notebook), this.recallFor(chatId, input.chat, input.notebook)]);
      this.track((async () => {
        try {
          let round = 0;
          const result = await askJson(traced, talkMessages(input), value => {
            round++;
            const output = record(value);
            const asked = !push && output.ask === true && !input.mustAct;
            const kind: PushKind | null = push ?? (storyMode(state.preferences) && !asked && output.push && PUSH_KINDS.includes(output.pushKind as PushKind) ? output.pushKind as PushKind : null);
            const reply = kind ? pushReply(kind, 0) : plainBlock(output.reply, 600);
            if (!reply) throw new NotebookError('"reply" is empty. Answer the player in one or two short sentences.');
            // Only what changes, laid over the notebook; a whole notebook still works.
            // A mystery may come back beside the changes instead of inside them.
            const changes = kind === 'mystery' && output.mystery && !record(output.changes).mystery ? { ...record(output.changes), mystery: output.mystery } : output.changes;
            const proposed = asked ? null : applyChanges(base.notebook, changes) ?? (output.notebook && typeof output.notebook === 'object' ? output.notebook : null);
            if (kind && !proposed) throw new NotebookError(kind === 'mystery' ? 'Return "changes" with "mystery", its thread, and any new people.' : 'Return "changes" and "push".');
            let notebook: Notebook | null = null, skip = 0, moment = live.moment, clock = live.clock;
            if (proposed) {
              let revised = validateNotebook(tidyNotebook(proposed, base.notebook));
              if (kind === 'mystery') {
                // Only the player adds a mystery, and only a sound one: a thin one is refused rather than run.
                const fresh = lockMystery(undefined, revised.mystery, true);
                // No thread named: the one written for it is the new one.
                if (fresh) revised = { ...revised, mystery: { ...fresh, thread: fresh.thread || revised.threads.find(t => t.status === 'open' && !base.notebook.threads.some(o => o.id === t.id))?.id || '' } };
                const problems = mysteryProblems(revised);
                if (round === 1 && problems.length) throw new NotebookError(problems.join(' '), 'The mystery was not solid enough yet, so it was sent back once.');
                if (!mysteryPlayable(revised)) throw new NotebookError(problems.join(' ') || 'The mystery is not complete.', MYSTERY_THIN);
                // Still giving the answer away somewhere the narrator can see: taken out by hand.
                if (round > 1) revised = scrubLeaks(revised, base.notebook);
                revised = launchMystery(revised);
              } else if (kind) revised = launchPush(revised, checkPush(base.notebook, revised, output.push, kind, round > 1));
              revised = storyRules(base.notebook, revised, round, { playerAsked: true }, state.preferences);
              // A new chapter may open after a jump in time. Only the parts of the clock Grimoire owns move; the narrator is told.
              if (kind === 'chapter') skip = Math.min(720, Math.max(0, Math.round(Number(output.skipHours) || 0)));
              if (skip) {
                const moved = advanceClock(live.clock, skip);
                clock = { day: live.sources.day === 'tracker' ? live.clock.day : moved.day, hour: live.sources.hour === 'tracker' ? live.clock.hour : moved.hour, label: '' };
                moment = { ...live.moment, hours: absoluteHours(clock) };
              }
              notebook = { ...mergeRevision(base.notebook, revised, moment, { newMystery: kind === 'mystery' }), ...(skip ? { clock } : {}) };
              if (storyMode(state.preferences) && isNewArc(base.notebook, notebook)) notebook = openArc(notebook, 'chapter');
            }
            return { reply: kind ? pushReply(kind, skip) : reply, asked, notebook, kind, skip, note: !asked && pinning ? plain(output.note, TALK_LIMITS.note) : '' };
          }, signal, this.traces.get(job.id)?.sentBack);
          await this.serial(chatId, async () => {
            const current = await this.load(chatId);
            if (!current || current.job?.id !== job.id) return;
            const prints = await fingerprints(conversation(await this.api.chat.getMessages(chatId)));
            const line: TalkLine = { from: 'grimoire', text: result.reply, at: Date.now(), ...(result.asked ? { asked: true as const } : {}) };
            // The chat it read must still be the chat; otherwise the answer stands but the plans wait.
            const fits = covers(read, prints);
            if (result.notebook && fits) {
              const changes = describeChanges(base.notebook, result.notebook);
              line.changes = changes;
              if (changes.length || result.kind) {
                const at = Date.now();
                const kept = current.versions.filter((v, i) => i === 0 || covers(v.covered, read));
                current.versions = prune([...kept, { visit: base.visit, notebook: result.notebook, covered: read, at, reason: result.kind === 'chapter' ? CHAPTER_REASON : result.kind === 'mystery' ? MYSTERY_REASON : result.kind ? PUSH_REASON : TALK_REASON, ...(live.values.location ? { location: live.values.location } : {}) }]);
                line.versionAt = at;
                if (result.skip) { current.skipHours = (current.skipHours || 0) + result.skip; current.skipTurn = live.turns.length; line.skipHours = result.skip; }
              }
            } else if (!result.asked) line.changes = [];
            if (result.notebook && !fits) line.text = result.kind ? 'The chat changed while I was working, so nothing was set in motion. Try again.' : `${line.text} The chat changed while I was thinking, so I left the plans as they were. Tell me again and I will apply it.`;
            if (!result.asked && pinning) {
              const fallback = open.filter(l => l.from === 'you' && l.keep).at(-1)?.text ?? '';
              const text = result.note || plain(fallback, TALK_LIMITS.note);
              if (text) {
                const note: PlayerNote = { id: uuid(), text, at: Date.now() };
                current.notes = [...current.notes, note].slice(-TALK_LIMITS.notes);
                line.noteId = note.id;
              }
            }
            current.talk = [...current.talk, line].slice(-TALK_LIMITS.lines);
            current.job = { ...job, status: 'complete', label: result.kind === 'chapter' ? CHAPTER_DONE : result.kind ? 'Something is in motion' : 'Grimoire answered' };
            await this.save(current);
          });
        } catch (error) { await this.failJob(chatId, job, error); }
        finally { this.running.delete(chatId); await this.keepTrace(chatId, job).catch(() => {}); this.changed(); }
      })());
      return job;
    });
  }
  /** The newest answer that changed the plans, while its version is still the newest one. */
  private undoable(state: ChatState): TalkLine | null {
    const line = [...state.talk].reverse().find(l => l.from === 'grimoire' && !l.asked);
    const last = state.versions.at(-1);
    return line?.versionAt && !line.undone && [TALK_REASON, PUSH_REASON, CHAPTER_REASON].includes(last?.reason ?? '') && last!.at === line.versionAt ? line : null;
  }
  /** Put the plans back as they were before the last answer, and unpin its note. */
  async undoTalk(chatId: string) {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state) return;
      if (this.running.has(chatId)) throw new Error('Wait for Grimoire to finish first.');
      const line = state ? this.undoable(state) : null;
      if (!line) throw new Error('There is nothing to undo. The story has moved on since then.');
      state.versions = state.versions.slice(0, -1);
      if (line.noteId) state.notes = state.notes.filter(n => n.id !== line.noteId);
      if (line.skipHours) state.skipHours = Math.max(0, (state.skipHours || 0) - line.skipHours);
      line.undone = true;
      state.talk = [...state.talk, { from: 'grimoire' as const, text: 'Undone. The plans are back the way they were.', at: Date.now(), changes: [] }].slice(-TALK_LIMITS.lines);
      await this.save(state);
    });
  }
  /** Stop what Grimoire is doing for this chat. The request is dropped; nothing changes. */
  async cancel(chatId: string) {
    const running = this.running.get(chatId);
    if (!running) return;
    running.abort(new DOMException('Stopped by you', 'AbortError'));
  }
  async unpin(chatId: string, noteId: unknown) {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state) return;
      state.notes = state.notes.filter(n => n.id !== noteId);
      await this.save(state);
    });
  }
  async clearTalk(chatId: string) {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state) return;
      if (this.running.has(chatId) && state.job?.kind === 'talk') throw new Error('Wait for Grimoire to finish first.');
      state.talk = [];
      await this.save(state);
    });
  }

  // ----- Player controls ---------------------------------------------------------
  async setEnabled(chatId: string, enabled: boolean) {
    return this.serial(chatId, async () => { const state = await this.load(chatId); if (!state?.versions.length) throw new Error('Write a notebook for this chat first.'); state.enabled = enabled; await this.save(state); });
  }
  /** Keep one story shape for the whole chat, or let Grimoire choose. Check-ups apply it. */
  async setShape(chatId: string, shape: unknown, lockShape: unknown) {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state) throw new Error('Write a notebook for this chat first.');
      const wanted = shape === 'auto' ? state.preferences.shape : shape;
      state.preferences = validPreferences({ ...state.preferences, shape: wanted, lockShape: shape !== 'auto' && lockShape === true });
      await this.save(state); this.changed();
      return state.preferences;
    });
  }
  /** Switch the active mode while keeping a dormant story available to resume. */
  async setPlanner(chatId: string, planner: unknown) {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state) throw new Error('Write a notebook for this chat first.');
      if (this.running.has(chatId)) throw new Error('Wait for this update to finish before switching.');
      const next = validPreferences({ ...state.preferences, planner });
      if (!storyMode(next) && state.versions.at(-1)?.notebook.mystery?.status === 'open') throw new Error('This story has a mystery under way, which needs Grimoire planning. It can switch once the mystery ends.');
      state.preferences = next;
      state.look = undefined;
      if (!storyMode(next)) {
        state.replan = false; state.paceSignals = []; state.staged = undefined;
        state.resync = null; state.held = []; state.open = []; state.missed = []; state.blocked = [];
      }
      await this.save(state); this.changed();
      return state.preferences;
    });
  }
  /** How big the story's world gets. Check-ups apply it from now on. */
  async setSize(chatId: string, size: unknown) {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state) throw new Error('Write a notebook for this chat first.');
      state.preferences = validPreferences({ ...state.preferences, size });
      await this.save(state); this.changed();
      return state.preferences;
    });
  }
  /** Goon Mode: the intimate scenes are the main story. Check-ups plan by it from now on, and the note uses it at once. */
  async setGoon(chatId: string, goon: boolean) {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state) throw new Error('Write a notebook for this chat first.');
      state.preferences = validPreferences({ ...state.preferences, goon });
      await this.save(state); this.changed();
      return state.preferences;
    });
  }
  /** Happenings around the player: on unless turned off. Turning them off lets one in play run out on its own. */
  async setHappenings(chatId: string, on: boolean) {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state) throw new Error('Write a notebook for this chat first.');
      const { happenings: _h, ...rest } = state.preferences;
      state.preferences = validPreferences(on ? rest : { ...rest, happenings: false });
      await this.save(state); this.changed();
      return state.preferences;
    });
  }
  /** What the player says they enjoy. Check-ups plan by it from now on. */
  async setLikes(chatId: string, likes: unknown) {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state) throw new Error('Write a notebook for this chat first.');
      state.preferences = validPreferences({ ...state.preferences, likes: typeof likes === 'string' ? likes : '' });
      await this.save(state); this.changed();
      return state.preferences;
    });
  }
  async setPace(chatId: string, pace: unknown) {
    if (!PACES.includes(pace as Pace)) throw new Error('Choose auto, quiet, or fast.');
    return this.serial(chatId, async () => { const state = await this.load(chatId) ?? this.blank(chatId); state.pace = pace as Pace; await this.save(state); return state.pace; });
  }
  async skipTime(chatId: string, amount: unknown, unit: unknown) {
    const hours = durationHours(Number(amount), String(unit));
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state?.versions.length || !state.enabled) throw new Error('Turn the notebook on for this chat first.');
      // A check-up in progress would finish from the time before the skip.
      if (this.running.has(chatId)) throw new Error('Wait for the current update to finish, then skip time.');
      const live = await this.live(state, await this.api.chat.getMessages(chatId));
      if (!live) throw new Error('Write a notebook for this chat first.');
      // Only the parts of the clock the notebook owns move here. A tracker-owned
      // clock is moved by the narrator, who is told about the skip in the next note.
      const moved = advanceClock(live.version.notebook.clock, hours);
      const clock = { day: live.sources.day === 'tracker' ? live.version.notebook.clock.day : moved.day, hour: live.sources.hour === 'tracker' ? live.version.notebook.clock.hour : moved.hour, label: '' };
      state.versions.push({ ...live.version, notebook: { ...live.version.notebook, clock }, covered: live.prints, at: Date.now(), reason: 'Time skip' });
      state.versions = prune(state.versions);
      state.skipHours = (state.skipHours || 0) + hours;
      state.skipTurn = live.turns.length;
      state.needsCheck = 'Time skip';
      await this.save(state);
      await this.startCheckup(chatId, `Time skip of ${hours} hours`).catch(() => null);
      return hours;
    });
  }
  /** "Not now" on a time-skip suggestion: it stays away for a while. */
  async dismissSkip(chatId: string) {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state?.versions.length) return;
      const live = await this.live(state, await this.api.chat.getMessages(chatId));
      state.skipDismissedAt = live?.moment.reply ?? 0;
      await this.save(state);
    });
  }
  async editNotebook(chatId: string, value: unknown) {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state?.versions.length) throw new Error('Write a notebook for this chat first.');
      if (this.running.has(chatId)) throw new Error('Wait for the current update to finish before editing.');
      const live = await this.live(state, await this.api.chat.getMessages(chatId));
      if (!live) throw new Error('Write a notebook for this chat first.');
      // Your edits may remove things; only the recorded times are carried over.
      const edited = keepTimes(live.version.notebook, validateNotebook(value), live.moment);
      state.versions.push({ ...live.version, notebook: edited, at: Date.now(), reason: 'Edited by you' });
      state.versions = prune(state.versions);
      await this.save(state);
    });
  }
  async remove(chatId: string) {
    return this.serial(chatId, async () => { this.running.get(chatId)?.abort(); this.running.delete(chatId); await this.api.userStorage.setJson(this.path(chatId), { removed: true }, { userId: this.userId }); });
  }
  async saveSettings(value: unknown) { const settings = validSettings(value); await this.api.userStorage.setJson('settings.json', settings, { userId: this.userId }); return settings; }

  // ----- The prompt -------------------------------------------------------------
  // Ephemeral receipts for an offered encounter. A preview, unrelated branch or failed request
  // must not be counted as evidence that the narrator received it.
  private notices = new Map<string, { key: string; id: string; included: boolean }>();
  async noteFor(chatId: string, exclude?: string, guided = false, push?: { only: boolean; look?: Look }, rejected = '', trackNotice = false, supplied?: string[]): Promise<string> {
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state?.enabled || !state.versions.length) return '';
      const live = await this.live(state, await this.api.chat.getMessages(chatId), exclude);
      if (!live) return '';
      // The narrator is answering out-of-character talk: no story guidance, and nothing from the notebook to repeat.
      if (live.turns.at(-1)?.role === 'user' && live.turns.at(-1)?.ooc) return '';
      const last = live.turns.at(-1);
      const action = last?.role === 'user' ? playerChange(last.content) : undefined;
      let previous = live.turns.length - 1;
      while (previous >= 0 && (live.turns[previous].role !== 'assistant' || live.turns[previous].ooc)) previous--;
      const source = live.prints[previous];
      const active = state.intimateNow && !state.skipHours && !!source &&
        (!state.intimateSource || state.intimateSource === source || state.intimate.includes(source));
      const routine = active && last?.role === 'user' && ordinaryActivity(last.content);
      const nearby = action === 'leave' && last && !guided && !state.skipHours && roomMove(last.content);
      const alternate = !guided && !!rejected && !push?.look;
      const kind = alternate && device(readable(rejected, 5000));
      const holdFor = guided ? '' : [
        action === 'leave' ? 'Follow the move first. Leave old offers behind. Anyone following, entering or already there needs an individual motive, access and plausible timing.' :
        action === 'decline' ? 'Take the player’s words and change of focus seriously. Drop the old offer. How each person reacts depends on their character and history.' :
        routine ? 'Follow the new activity. Carry forward only what changed between them.' : '',
        alternate ? 'Try a different response within this scene' + (kind ? ', avoiding ' + kind : '') + '. No forced interruption.' : '',
        (alternate || action || routine) && push ? 'Give one fresh opportunity that fits after their action. Stop before their decision.' : '',
      ].filter(Boolean).join(' ');
      const recent = live.turns.slice(-2).map(t => t.content).join('\n');
      const clockMayLag = (live.sources.day !== 'tracker' || live.sources.hour !== 'tracker') && this.repliesSince(live) > 0;
      const settings = await this.settings();
      // A prior classification never directs a new action. Re-evaluate from
      // the accepted reply as usual, without mutating state during generation.
      const continuing = active && !action && !routine && !guided;
      const intimate = continuing && settings.intimate === 'protect' && last?.role === 'user';
      const goon = !!state.preferences.goon, scene = goon && continuing && settings.intimate === 'allow';
      const reply = live.moment.reply ?? 0, ready = state.staged;
      const staged = ready && reply - ready.reply <= STAGE_FRESH && live.version.notebook.threads.some(t => t.status === 'open' && t.steps.some(s => s.id === ready.step && s.status === 'waiting')) ? { step: ready.step, look: ready.look } : undefined;
      const present = this.presentNow(live);
      const away = awayPeople(live.version.notebook, state.seen, present, live.moment).map(a => a.person);
      const at = whereabouts(live.version.notebook.buildings ?? [], live.values.location, state.building);
      // Openings are judged by the quick check. Without a working one, steps come in on the clock as before.
      const watched = settings.quick.enabled && this.decisionsReady() && state.quick?.ok !== false;
      const leaving = action === 'leave';
      const locationField = state.recipe.fields.find(f => f.name === 'location' && f.source.kind !== 'variable');
      const window = live.turns.slice(-10);
      if (locationField && live.values.location) {
        for (let i = window.length - 1; i >= 0; i--) {
          const turn = window[i];
          if (turn.role !== 'assistant' || turn.ooc) continue;
          if (readField(locationField, turn.content, {}) !== live.values.location) { window.splice(0, i + 1); break; }
        }
      }
      const facts = leaving || routine || state.skipHours ? '' : sceneFacts(window, present);
      const book = state.preferences.planner === 'sandbox' ? peopleAt(live.version.notebook, live.now) : live.version.notebook;
      const current = activeHappening(book);
      const find = current?.trail[current.found ?? 0];
      const pursuing = current && find && current.shownAt !== undefined &&
        (current.status === 'following' || reply - current.shownAt < ROADSIDE.window) &&
        action === 'leave' && last && !guided && !alternate && !push && !active && !this.reworking(state, live) &&
        headsFor(last.content, current.returning && current.again ? current.again : current.notice, find);
      const direction = pursuing
        ? 'Respect the move. Only if they reach the place and pursue the lead, the next thing visible there is ' +
          find + ' Leave their response to them. If they turn aside, let it go.'
        : holdFor;
      let included = false;
      const note = buildNote({ supplied, holdFor: direction, previousCast: nearby && !pursuing ? present.map(p => p.id) : undefined, onNotice: () => { included = true; }, facts, ...(push ? { push } : {}), light: !storyMode(state.preferences), sandbox: state.preferences.planner === 'sandbox', visit: live.version.visit, intimate, noNewHappening: active || !watched || !happeningsOn(state.preferences), ...(goon ? { goon } : {}), ...(scene ? { scene } : {}), ...(staged ? { staged } : {}), blocked: state.blocked ?? [], ...(watched ? { open: state.open ?? [], missed: state.missed ?? [] } : {}), away, layout: at && !leaving ? layoutLine(at) : undefined, size: state.preferences.size, sinceNewFace: (live.moment.reply ?? 0) - state.newFaceAt, notebook: book, pace: state.pace, clock: live.clock, now: live.moment, held: state.held, reworking: this.reworking(state, live), recent, location: leaving ? undefined : live.values.location, narrated: leaving ? '' : this.narrated(live), trackerPresent: leaving ? undefined : this.listed(live), skipHours: state.skipHours, clockMayLag, guided, notes: state.notes.map(n => n.text) });
      if (trackNotice && current?.status === 'out' && current.shownAt === undefined) {
        if (this.notices.size >= 64) this.notices.delete(this.notices.keys().next().value!);
        this.notices.set(chatId, { key: live.prints.slice(-2).join('/'), id: current.id, included });
      }
      return note;
    });
  }
  async macro(name: 'clock' | 'pace', chatId: string | undefined): Promise<string> {
    if (!chatId) return '';
    return this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state?.enabled || !state.versions.length) return '';
      const live = await this.live(state, await this.api.chat.getMessages(chatId));
      if (!live) return '';
      if (name === 'clock') return describeClock(live.clock);
      return !storyMode(state.preferences) ? '' : paceLine(state.pace, live.version.notebook);
    });
  }
  async intercept(messages: LlmMessageDTO[], context: Pick<InterceptorContextDTO, 'chatId' | 'generationType' | 'excludeMessageId'> & { regenFeedback?: string; rejectedSwipe?: string; isDryRun?: boolean }): Promise<LlmMessageDTO[] | InterceptorResultDTO> {
    if (!['normal', 'regenerate', 'swipe'].includes(context.generationType) || !context.chatId) return messages;
    // The codeword is for Grimoire, never the narrator: it comes out of every message. A message that was only the
    // codeword becomes the player's character carrying on with what they were doing.
    const text = (m: LlmMessageDTO) => typeof m.content === 'string' ? m.content : m.content.map(p => (p as { text?: string }).text ?? '').join(' ');
    // The player's message isn't always the last user message in the prompt: presets add their own after the chat
    // (Sola's content note, for one). So any message carrying the word counts here, and the chat itself decides whether
    // it is the player's latest message (lookFor).
    const typed = messages.some(m => m.role === 'user' && hasCodeword(text(m)));
    if (typed) messages = messages.map(m => {
      if (m.role !== 'user' || !hasCodeword(text(m))) return m;
      const clean = (t: string) => { const out = stripCodeword(t); return !out.trim() ? CARRY_ON : out; };
      return typeof m.content === 'string' ? { ...m, content: clean(m.content) } : { ...m, content: m.content.map(p => typeof (p as { text?: unknown }).text === 'string' ? { ...p, text: clean((p as { text: string }).text) } : p) } as LlmMessageDTO;
    });
    let note = '', exclude = context.excludeMessageId;
    // Some hosts leave out which reply is being replaced. Then the newest reply is the one being redone.
    // A new reply can also arrive as an empty message already in the chat, with nothing saying to leave it out: the
    // reply being written now is never part of what Grimoire reads.
    if (!exclude) { try { const last = conversation(await this.api.chat.getMessages(context.chatId)).at(-1); if (last?.role === 'assistant' && (context.generationType !== 'normal' || !last.content.trim())) exclude = last.id; } catch { /* use the whole chat */ } }
    // A swipe with guidance: the player has said what this reply should be, so the note must not pull another way.
    const guided = context.generationType !== 'normal' && typeof context.regenFeedback === 'string' && context.regenFeedback.trim().length > 0;
    const rejected = !guided && context.generationType !== 'normal' && typeof context.rejectedSwipe === 'string' ? context.rejectedSwipe.trim() : '';
    // The player asked for the story to move: a deep look decides how, if it comes back in time.
    let push: { only: boolean; look?: Look } | undefined;
    if (typed && !guided) {
      try {
        const found = await this.lookFor(context.chatId, exclude, (await this.settings()).lookWait ?? 15, !!context.isDryRun, !!rejected);
        if (found) {
          push = { only: found.only, ...(found.look ? { look: found.look } : {}) };
          // Remembered so the chronicle can say what happened with it, and the reply checker can see whether it landed.
          if (!context.isDryRun) await this.serial(context.chatId, async () => {
            const current = await this.load(context.chatId);
            if (!current) return;
            current.pushed = found.alternate ? undefined : { player: found.player, look: !!found.look, at: Date.now(), ...(found.look ? { move: found.look.move } : {}) };
            await this.save(current);
          }).catch(() => {});
        }
      } catch (error) { push = undefined; void this.noteCodeword(context.chatId, `Not used: something went wrong (${error instanceof Error ? error.message.slice(0, 120) : 'unknown'}).`); }
    } else if (typed && guided) void this.noteCodeword(context.chatId, 'Not used: a swipe with guidance is your say on the reply, so the word steps back.');
    try {
      const supplied = messages.filter(m => m.role === 'system').flatMap(m => text(m).split(/\n\s*\n/)).filter(s => s.length >= 48);
      note = await this.noteFor(context.chatId, exclude, guided, push, rejected, !context.isDryRun, supplied);
    } catch { return messages; }
    if (!note) return messages;
    note += await this.memoryNote(context.chatId, messages, exclude);
    // Keep a trailing assistant prefill last, so the note never breaks it.
    const at = messages.at(-1)?.role === 'assistant' ? messages.length - 1 : messages.length;
    return { messages: [...messages.slice(0, at), { role: 'system', content: note }, ...messages.slice(at)], breakdown: [{ messageIndex: at, name: 'Grimoire' }] };
  }

  /** Note what came of a $grimoire, in plain words, so a try that didn't work can be explained from the record. */
  private async noteCodeword(chatId: string, what: string) {
    await this.serial(chatId, async () => {
      const current = await this.load(chatId);
      if (!current) return;
      current.codewords = [...(current.codewords ?? []), { at: Date.now(), what: what.slice(0, 200) }].slice(-8);
      await this.save(current);
    }).catch(() => {});
    this.changed();
  }
  /** Deep looks in flight or done, by chat: the player message each answers, so a swipe of the same reply reuses it. */
  private looks = new Map<string, { key: string; look: Promise<Look | null> }>();
  /**
   * The codeword's deep look, for the player message just sent. The reply waits for it up to `wait` seconds; if it
   * isn't back by then, the note uses the notebook's best ready step, and the look keeps going so a swipe can use it.
   */
  private async lookFor(chatId: string, exclude: string | undefined, wait: number, dry: boolean, rejected: boolean): Promise<{ alternate?: boolean; only: boolean; look?: Look; player: string } | null> {
    const state = await this.load(chatId);
    if (!state?.enabled || !state.versions.length) { void this.noteCodeword(chatId, 'Not used: Grimoire is off for this chat, or it has no notebook.'); return null; }
    const live = await this.live(state, await this.api.chat.getMessages(chatId), exclude);
    const player = live?.turns.at(-1);
    // Only the message just sent counts: an older one with the codeword never fires again.
    if (!live || player?.role !== 'user' || !player.asked) {
      // The word in an older message, still in the history, is not a new request: say nothing.
      if (!live || player?.role !== 'user') void this.noteCodeword(chatId, !live ? 'Not used: the chat could not be read.' : `Not used: the newest message in the chat was the narrator’s, not yours (${player ? `${player.content.length} characters` : 'none'}; left out: ${exclude ? 'one reply' : 'nothing'}).`);
      return null;
    }
    const only = !splitOoc(player.content).story.trim();
    const key = `${player.id}:${(await fingerprints([player]))[0]}`;
    // A late result never used on the rejected reply still gets its first chance.
    if (playerChange(player.content) || (rejected && !(state.look?.key === key && state.pushed?.player === player.id && state.pushed.ready))) {
      return { player: player.id, only, alternate: true };
    }
    if (state.look?.key === key) { void this.noteCodeword(chatId, 'Used the deep look from before (a swipe).'); return { only, look: state.look.look, player: player.id }; }
    if (dry) return { only, player: player.id };
    void this.noteCodeword(chatId, `Seen. Deep look started; the reply waits up to ${wait} seconds.`);
    let entry = this.looks.get(chatId);
    if (entry?.key !== key) { entry = { key, look: this.runLook(chatId, state, live, player, only, key) }; this.looks.set(chatId, entry); }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = await Promise.race([entry.look, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), wait * 1000); })]);
    if (timer) clearTimeout(timer);
    if (!look) void this.noteCodeword(chatId, `The reply went ahead without it after ${wait} seconds (or the deep look failed; see the next line).`);
    return { only, ...(look ? { look } : {}), player: player.id };
  }
  private async runLook(chatId: string, state: ChatState, live: Live, player: Turn, only: boolean, key: string): Promise<Look | null> {
    const settings = await this.settings(), trace = new Trace('look', 'Deep look');
    let look: Look | null = null;
    try {
      const ask = this.asker({ ...settings, maxOutputTokens: LOOK_TOKENS, reasoningMode: settings.checkupReasoning ?? settings.reasoningMode }, trace);
      const light = !storyMode(state.preferences), story = live.turns.filter(t => !t.ooc && t !== player);
      const sandbox = state.preferences.planner === 'sandbox';
      const here = sandbox && localNow(live.version.notebook, live.now, live.values.location, live.version.visit);
      look = await askJson(ask, lookMessages({
        sandbox, local: here ? localDetail(live.version.notebook, here) : undefined,
        said: only ? '' : readable(splitOoc(player.content).story, 2000), light, notebook: sandbox ? peopleAt(live.version.notebook, live.now) : live.version.notebook,
        chat: story.slice(-10).map(t => ({ role: t.role, content: told(t, 2500) })),
        raw: light && !sandbox ? storyReplies(story).slice(-3).map(t => t.content.slice(0, 6000)) : [],
        place: live.values.location ?? '', present: presentPeople(live.version.notebook, this.narrated(live), this.listed(live)).map(p => p.name),
        persona: await this.persona(), ...(state.preferences.goon ? { goon: true } : {}),
      }), checkLook, AbortSignal.timeout(180_000), trace.sentBack);
    } catch (error) { look = null; void this.noteCodeword(chatId, `Deep look failed: ${error instanceof ModelError ? `${error.message} (${error.code})` : 'the model’s answer could not be used'}.`); }
    const took = trace.done('').ms;
    if (look) void this.noteCodeword(chatId, `Deep look finished in ${Math.round(took / 1000)} seconds.`);
    await this.serial(chatId, async () => {
      const current = await this.load(chatId);
      if (!current) return;
      if (look) current.look = { key, look, at: Date.now() };
      // A reply that went ahead without it: the chronicle can now say it's ready for a swipe, or that it didn't finish.
      if (current.pushed?.player === player.id && !current.pushed.look) current.pushed = { ...current.pushed, ...(look ? { ready: true } : { failed: true }) };
      if (trace.requests.length) current.traces = [...(current.traces ?? []), trace.done(look ? 'complete' : 'failed')].slice(-TRACES_KEPT);
      await this.save(current);
    }).catch(() => {});
    this.changed();
    return look;
  }
  private staging = new Set<string>();
  /**
   * The ready-made plan for a step coming in with the next reply: the director's call, made ahead. A small job, so it
   * runs on the check-up model. It never sees hidden causes: only the storyline's narrator-safe hint and the step.
   */
  private async runStage(chatId: string, stepId: string): Promise<void> {
    if (this.staging.has(chatId)) return;
    this.staging.add(chatId);
    const trace = new Trace('stage', 'Getting the next move ready');
    const keep = (status: 'complete' | 'failed', staged?: ChatState['staged']) => this.serial(chatId, async () => {
      const current = await this.load(chatId);
      if (!current) return;
      if (staged) current.staged = staged;
      if (trace.requests.length) current.traces = [...(current.traces ?? []), trace.done(status)].slice(-TRACES_KEPT);
      await this.save(current);
    });
    try {
      const settings = await this.settings();
      const state = await this.serial(chatId, () => this.load(chatId));
      if (!state?.enabled || !settings.connectionId) return;
      const live = await this.live(state, await this.api.chat.getMessages(chatId));
      if (!live) return;
      const notebook = live.version.notebook;
      const thread = notebook.threads.find(t => t.status === 'open' && t.steps.some(st => st.id === stepId && st.status === 'waiting'));
      const step = thread?.steps.find(st => st.id === stepId);
      if (!thread || !step) return;
      const cheapModel = settings.checkupModel?.trim() ?? '';
      const cheap = (settings.checkupConnectionId && settings.checkupConnectionId !== settings.connectionId) || cheapModel ? settings.checkupConnectionId || settings.connectionId : settings.connectionId;
      const ask = this.asker({ ...settings, connectionId: cheap, maxOutputTokens: LOOK_TOKENS, reasoningMode: settings.checkupReasoning ?? settings.reasoningMode }, trace, cheapModel);
      const story = live.turns.filter(t => !t.ooc);
      const look = await askJson(ask, stageMessages({
        notebook,
        step: { storyline: thread.title, matters: thread.hint || thread.title, happens: step.text, reaches: step.sign, cost: step.cost ?? '', bestMoment: step.opening ?? '', people: notebook.people.filter(p => thread.people.includes(p.id)).map(p => p.name) },
        chat: story.slice(-8).map(t => ({ role: t.role, content: told(t, 2500) })),
        place: live.values.location ?? '', present: presentPeople(notebook, this.narrated(live), this.listed(live)).map(p => p.name),
        persona: await this.persona(), ...(state.preferences.goon ? { goon: true } : {}),
      }), checkLook, AbortSignal.timeout(120_000), trace.sentBack);
      await keep('complete', { step: stepId, look, reply: live.moment.reply ?? 0, at: Date.now() });
    } catch { await keep('failed').catch(() => {}); }
    finally { this.staging.delete(chatId); this.changed(); }
  }
  /**
   * Lumiverse's memories for the narrator, so any preset has them. Searched with the newest exchange;
   * left out when the prompt already carries them (the preset has the memory block) or the setting is off.
   */
  private async memoryNote(chatId: string, messages: LlmMessageDTO[], exclude?: string): Promise<string> {
    if (!this.memoriesReady()) return '';
    const record = (to: NonNullable<MemoryView['last']>['to'], found = 0) => { this.lastRecall.set(chatId, { at: Date.now(), found, to }); this.changed(); };
    if (!(await this.settings()).memories) { record('off'); return ''; }
    const text = (m: LlmMessageDTO) => typeof m.content === 'string' ? m.content : m.content.map(p => (p as { text?: string }).text ?? '').join(' ');
    const recent = messages.filter(m => m.role !== 'system').slice(-2).map(text).join('\n');
    try {
      const recall = await this.recall(chatId, [recent], RECALL_ROOM.note, exclude, 6000);
      if (!recall.moments.length && !recall.arc) { record('none'); return ''; }
      if (alreadyInPrompt(recall, messages.map(text).join('\n'))) { record('preset', recall.moments.length); return ''; }
      record('note', recall.moments.length);
      return `\n${recallNote(recall)}`;
    } catch { record('error'); return ''; }
  }

  /**
   * After a reply is saved: clear a mentioned time skip, run the quick check if
   * it is on, and start a check-up when the story has moved.
   */
  async afterReply(chatId: string, generationType: string | undefined): Promise<void> {
    await this.loadGreetings(chatId);
    const quick = await this.serial(chatId, async () => {
      const state = await this.load(chatId);
      if (!state?.enabled || !state.versions.length || this.running.has(chatId)) return null;
      const messages = await this.api.chat.getMessages(chatId);
      // A reply that failed, was cut off, or came back empty will be swiped or deleted: no quick check, no check-up.
      if (failedReply([...messages].sort((a, b) => a.index_in_chat - b.index_in_chat).at(-1))) return null;
      const live = await this.live(state, messages);
      if (!live) return null;
      // The skip has been told once a new reply exists after it.
      if (state.skipHours && live.turns.length > (state.skipTurn ?? 0) && live.turns.at(-1)?.role === 'assistant' && (generationType ?? 'normal') !== 'continue') { state.skipHours = 0; state.skipTurn = 0; }
      // Out-of-character talk isn't story: nothing to check, nothing counted.
      if (live.turns.at(-1)?.ooc) { await this.save(state); return null; }
      const settings = await this.settings();
      // A world change belongs to the reply that established it, including when the quick check is off.
      if (state.preferences.planner === 'sandbox' && live.turns.at(-1)?.role === 'assistant') {
        const advanced = peopleAt(live.version.notebook, live.now, this.presentNow(live));
        if (advanced !== live.version.notebook) {
          live.version = { ...live.version, notebook: advanced, covered: live.prints, quick: true, reason: 'People', at: Date.now() };
          state.versions = prune([...state.versions, live.version]);
          live.index = state.versions.length - 1;
        }
      }
      // The quick check runs outside the chat's queue so the next reply's note never waits on it.
      if (settings.quick.enabled && this.decisionsReady() && !this.quickRunning.has(chatId) && live.turns.at(-1)?.role === 'assistant') { await this.save(state); return { live, settings, light: !storyMode(state.preferences) }; }
      if (state.preferences.planner === 'sandbox' && (!settings.quick.enabled || !this.decisionsReady())) {
        // Without a decision model, a verified tracker still identifies a visit. Never infer boredom.
        this.rememberVisit(state, live);
      }
      await this.decide(state, live, settings, '');
      return null;
    });
    if (quick) this.runQuick(chatId, quick.live, quick.settings, quick.light);
  }
  private rememberVisit(state: ChatState, live: Live) {
    const visit = visitAfter(live.version.notebook, live.version.visit, null, live.values.location, live.now, live.moment.reply ?? 0,
      !state.intimateNow && state.pace !== 'quiet' && live.version.notebook.rhythm === 'calm');
    if (JSON.stringify(visit) === JSON.stringify(live.version.visit)) return;
    state.versions = prune([...state.versions, { notebook: live.version.notebook, visit, quick: true,
      covered: live.prints, reason: 'Local visit', at: Date.now(), location: live.values.location }]);
  }

  /** Must run inside the chat's queue. Saves the state, then starts a check-up if one is due. */
  /**
   * `extra` is a reason that can't wait (the story changed direction, a secret came out). `soft` is something the
   * quick check noticed that can: a cheap narrator brings in something new nearly every reply, so these run at most
   * once every CALM replies. The strongest one waits in `queued` until then.
   */
  private async decide(state: ChatState, live: Live, settings: Settings, extra: string, soft = '') {
    const chatId = state.chatId;
    // A tracker that shows up once the narrator starts replying is looked for in code first, for free.
    if (this.learnTracker(state, live.turns)) live = (await this.live(state, await this.api.chat.getMessages(chatId)))!;
    const full = this.fullVersion(live), since = this.repliesSince(live);
    const here = this.presentNow(live), reply = live.moment.reply ?? 0;
    // Someone in the scene for the first time is a new face.
    if (here.some(p => state.seen[p.id] === undefined) && Object.keys(state.seen).length) state.newFaceAt = reply;
    state.seen = noteSeen(state.seen, live.version.notebook, here, reply);
    const at = whereabouts(live.version.notebook.buildings ?? [], live.values.location, state.building);
    if (at) state.building = at.building.id;
    if (soft && (!state.queued || SOFT_RANK.indexOf(soft) < SOFT_RANK.indexOf(state.queued))) state.queued = soft;
    // Going back (deleting, editing, or swiping a reply) picks the version from before it, which already fits the chat.
    // A check-up is only needed right away when no saved version fits at all.
    const unmatched = !live.matched;
    const moved = !!live.values.location && !!full.location && !samePlace(live.values.location, full.location) && since >= 2;
    const jumped = live.now - absoluteHours(full.notebook.clock) >= 6 && since >= 1;
    // After a failed check-up, wait for the story to move on before paying for another try. Check now always works.
    if (state.job?.kind === 'checkup' && state.job.status === 'failed' && state.job.failedAtTurn !== undefined && live.turns.length < state.job.failedAtTurn + 2 * Math.min(settings.every, 4)) { await this.save(state); return; }
    // A tracker that only shows up once the narrator starts writing replies is looked for once, early.
    // Only once there is a reply to learn from: a greeting alone doesn't count.
    const findTracker = !state.recipe.fields.length && !state.trackerTried && since >= 1 && this.trackerSamples(live.turns, chatId).length > 0;
    // An urgent development was offered: see whether it happened before offering it again, once per stretch.
    // The quick check answers this itself, so it is only needed without one.
    const urgent = storyMode(state.preferences) && !(settings.quick.enabled && this.decisionsReady()) && since >= 2 && full.reason !== 'Checking on an urgent development' && dueThreads(live.version.notebook, live.moment).some(d => d.thread.speed === 'urgent');
    // With the quick check reading every reply, a check-up waits until the story has really moved: a new scene, a
    // jump in time, something the quick check marked or noticed, someone new. Even then it waits the usual number of
    // replies, and a quiet stretch waits QUIET_EVERY. Each check-up is a big request; most of a quiet stretch has
    // nothing in it to write down.
    // Only while the quick check is working: a failing one notices nothing, so the usual rules run.
    const watched = settings.quick.enabled && this.decisionsReady() && state.quick?.ok !== false;
    const after = reply - since;
    const stirred = moved || jumped || !!state.queued || state.newFaceAt > after || state.quickLog.some(q => q.reply > after && q.marked > 0);
    const ready = watched ? stirred && since >= settings.every : true;
    // Something specific (a problem, a plan that no longer fits) gets its check-up soon; something vaguely new waits.
    const queued = since >= (watched && state.queued === SOMETHING_NEW ? settings.every : CALM) ? state.queued : '';
    const stretch = watched ? Math.max(settings.every, QUIET_EVERY) : settings.every;
    // A happening the player followed is grown into a storyline by a check-up. One already running when they followed
    // didn't see it, so the next chance takes it.
    const growing = state.growing && live.version.notebook.happenings?.some(h => h.id === state.growing && h.status === 'following') ? FOLLOWED : '';
    if (state.growing && !growing) state.growing = undefined;
    const reason = state.needsCheck ? (state.needsCheck.startsWith('The chat changed') ? 'Caught up after the chat changed' : state.needsCheck) : unmatched ? 'The chat changed before the notebook was written' : extra ? extra : growing ? growing : queued ? queued : state.replan ? 'The story ran ahead of its plan' : moved && ready ? 'The scene moved' : jumped && ready ? 'Time moved on'
      : findTracker ? 'Looking for your preset’s tracker' : urgent ? 'Checking on an urgent development' : ready && watched ? 'The story moved on' : since >= stretch ? `${since} replies since the last update` : '';
    if (findTracker) state.trackerTried = true;
    await this.save(state);
    if (reason && settings.connectionId || reason && this.ask) await this.startCheckup(chatId, reason).catch(() => null);
  }

  /**
   * Running ahead of the plan, counted by reply. Three signs within ten replies
   * ask for a re-plan of this part's timing, at most once per steady wait.
   */
  private paceSignal(state: ChatState, now: Moment, count: number) {
    const reply = now.reply ?? 0;
    state.paceSignals = [...state.paceSignals, ...Array.from({ length: Math.min(count, 3) }, () => reply)].slice(-12);
    const recent = state.paceSignals.filter(r => r > reply - 10).length;
    const gap = now.waits?.steady ?? 15;
    if (!state.replan && recent >= 3 && (!state.replannedAt || reply - state.replannedAt >= gap)) state.replan = true;
  }
  /** Hold mode lasts until the rework lands, or a few replies at most if it can't. */
  private reworking(state: ChatState, live: Live) { return state.resync !== null && (live.moment.reply ?? 0) - state.resync <= 6; }

  // ----- The quick check ----------------------------------------------------------
  private decisionsReady(): boolean {
    const host = (this.api as { host?: { capabilities?: Record<string, number> } }).host;
    return this.api.permissions.has('decisions') && (host?.capabilities?.['decisions-v1'] ?? 0) >= 1 && typeof this.api.decisions?.evaluate === 'function';
  }
  private decisionsReason(): string {
    const host = (this.api as { host?: { capabilities?: Record<string, number> } }).host;
    if ((host?.capabilities?.['decisions-v1'] ?? 0) < 1 || !this.api.decisions) return 'This version of Lumiverse doesn’t offer decision models. Update Lumiverse to use the quick check.';
    if (!this.api.permissions.has('decisions')) return 'Grant decisions in Lumiverse’s Extensions panel to use the quick check.';
    return '';
  }
  private runQuick(chatId: string, live: Live, settings: Settings, light = false) {
    this.quickRunning.add(chatId);
    const task = (async () => {
      const reply = live.turns.at(-1)!, player = [...live.turns].reverse().find(t => t.role === 'user');
      const said = readable(splitOoc(player?.content ?? '').story, 2000);
      // A happening might come in with the next reply: code rolls for it here, and the quick check confirms it fits.
      const sandbox = live.state.preferences.planner === 'sandbox';
      const around = happeningsOn(live.state.preferences);
      const change = playerChange(said);
      const receipt = this.notices.get(chatId);
      this.notices.delete(chatId);
      const sentNotice = receipt && receipt.key === live.prints.slice(-3, -1).join('/') &&
        activeHappening(live.version.notebook)?.id === receipt.id ? receipt.included : undefined;
      const place = live.values.location;
      const tracker = live.state.recipe.fields.find(f => f.name === 'location');
      const arrived = !!(change === 'leave' && place && live.version.location && place !== live.version.location &&
        tracker && (tracker.source.kind === 'variable' || readField(tracker, reply.content, {}) === place));
      const blocked: RoadStatus | undefined = live.state.pace === 'quiet' ? 'quiet' : live.state.intimateNow ? 'protected'
        : this.reworking(live.state, live) ? 'updating' : change && !arrived ? 'moved' : undefined;
      const location = place || (sandbox ? localNow(live.version.notebook, live.now, undefined, live.version.visit)?.place : undefined);
      const selection = around && !blocked ? selectHappening(live.version.notebook, live.moment.reply ?? 0, this.random,
        sandbox, live.replies.slice(0, 4).map(r => readable(r, 3000)), location) : undefined;
      const pick = selection?.pick ?? null;
      let road = around ? blocked ?? selection?.reason : undefined;
      const plan = quickQuestions(live.version.notebook, live.moment, `${said}\n${readable(reply.content, 8000)}\n${live.values.location ?? ''}`, light, { on: around, pick, sandbox, location: live.values.location });
      // One extra question only for the immediately preceding local cue.
      const pending = live.version.visit;
      if (sandbox && !change && pending?.pending && pending.cue !== undefined && pending.cue + 1 === live.moment.reply &&
          localNow(live.version.notebook, live.now, live.values.location, pending)?.now === pending.pending) {
        plan.questions.local_shown = { type: 'noul', instructions: 'Did the latest narrator reply actually show this local detail? ' + pending.pending,
          criteria: { true: 'Visible in the reply, even in passing.', false: 'Absent or only planned.' } };
      }
      // The player asked for the story to move: did the reply bring in what the deep look picked?
      const playerTurn = [...live.turns].reverse().find(t => t.role === 'user');
      const pushed = live.state.pushed?.player === playerTurn?.id ? live.state.pushed : undefined;
      if (pushed?.move) plan.questions.push_1 = { type: 'noul', instructions: `Does the latest reply bring in this development, or something very close to it? Development: ${pushed.move}`,
        criteria: { true: 'Yes, it happens in the reply, in this form or close to it.', false: 'No, the reply goes another way.' } };
      // The note led with a ready-made plan for a due step: judge the step by the plan the narrator was given.
      const replyNow = live.moment.reply ?? 0, ready = live.state.staged;
      // The note used it for any reply up to STAGE_FRESH later, including a swipe of the reply it was written after.
      const stagedNow = !change && ready && ready.reply <= replyNow && replyNow - ready.reply <= STAGE_FRESH ? ready : undefined;
      const stagedKey = stagedNow ? Object.entries(plan.marks).find(([k, m]) => k.startsWith('due_') && m.kind === 'step' && m.step === stagedNow.step)?.[0] : undefined;
      if (stagedKey) plan.questions[stagedKey] = { ...plan.questions[stagedKey], instructions: `${plan.questions[stagedKey].instructions} It was planned for this reply as: ${stagedNow!.look.move}` };
      let result: DecisionResult | null = null, error = '';
      try {
        result = await this.api.decisions.evaluate({
          ...(settings.quick.connectionId ? { connection_id: settings.quick.connectionId } : {}), ...(settings.quick.model ? { model: settings.quick.model } : {}),
          state: quickState(live.version.notebook, live.clock, said, readable(reply.content, 8000), pick || light ? live.values.location : undefined, sandbox), questions: plan.questions,
          ...(this.userId ? { userId: this.userId } : {}),
        }, { signal: AbortSignal.timeout(35_000) });
      } catch (e) { error = quickError(e); }
      let stageStep = '';
      await this.serial(chatId, async () => {
        const state = await this.load(chatId);
        if (!state?.enabled || !state.versions.length) return;
        const messages = await this.api.chat.getMessages(chatId);
        let now = await this.live(state, messages);
        if (!now) return;
        state.quick = { at: Date.now(), ok: !!result, error };
        if (!result && state.preferences.planner === 'sandbox' && covers(live.prints, now.prints)) this.rememberVisit(state, now);
        // The reply was written while the note protected an intimate scene: Grimoire offered nothing, so there was nothing to pick up.
        const quiet = state.intimateNow && settings.intimate === 'protect';
        let extra = '', soft = '', outcome: ReturnType<typeof applyQuick> | null = null;
        // No answer during an intimate scene: assume it goes on, so the scene stays protected and its replies stay uncounted.
        if (!result && state.intimateNow && settings.intimate === 'protect' && !state.preferences.goon) { const judged = live.prints.at(-1); if (judged && !state.intimate.includes(judged)) { state.intimate = [...state.intimate, judged].slice(-300); now = (await this.live(state, messages))!; } }
        // The reply it judged must still be in the chat. A swipe or edit meanwhile means the answers are about a reply that is gone.
        const pushAnswer = result?.answers.push_1;
        if (state.pushed && pushAnswer?.type === 'noul') state.pushed = { ...state.pushed, landed: pushAnswer.noul >= 0.7 };
        if (result && covers(live.prints, now.prints) && live.state.preferences.planner === state.preferences.planner) {
          const movedOn = !!change || !!(live.version.location && live.values.location && live.version.location !== live.values.location);
          outcome = applyQuick(now.version.notebook, plan, result, now.moment, said, this.random, movedOn, sandbox);
          if (outcome.passed) {
            road = 'passed';
            outcome.notebook = leaveBehind(outcome.notebook, outcome.passed, now.now, this.presentNow(now));
          }
          if (pick) {
            const fit = result.answers.roadside_fits;
            road = outcome.fits === pick.id ? 'busy' : fit?.type === 'noul' && fit.noul <= .3 ? 'mismatch' : 'unsure';
          }
          const nbNow = outcome.notebook;
          // A delayed answer must never confirm a different place or a replacement cue.
          const sameCue = pending?.pending === now.version.visit?.pending && pending?.here === now.version.visit?.here &&
            pending?.cue === now.version.visit?.cue && now.moment.reply === live.moment.reply;
          const visit = sandbox ? visitAfter(nbNow, now.version.visit, result, now.values.location, now.now, now.moment.reply ?? 0,
            !outcome.intimate && state.pace !== 'quiet' && ['stalled', 'calm'].includes(nbNow.rhythm) &&
            !nbNow.happenings?.some(h => h.status === 'out' || h.status === 'following'), !!plan.questions.local_shown && sameCue) : undefined;
          if (visit && JSON.stringify(visit) !== JSON.stringify(now.version.visit)) outcome.changed = true;
          // Bring the happening in with the next reply, if the scene is quiet and nothing planned is coming in now.
          if (pick && outcome.fits === pick.id && happeningsOn(state.preferences) && !outcome.intimate && !outcome.mysteryEnded && !outcome.revealed && !outcome.shifted && !outcome.followed && !this.reworking(state, now)) {
            const nb = outcome.notebook, still = nb.happenings?.find(h => h.id === pick.id)?.status === 'ready';
            const quiet = nb.rhythm === 'calm' || nb.rhythm === 'stalled', loudOk = !pick.loud || nb.rhythm === 'stalled';
            const scene = { pace: state.pace, held: [...state.held, ...outcome.held], blocked: outcome.blocked, open: outcome.open,
              present: presentPeople(nb, this.narrated(now), this.listed(now)).map(p => p.id) };
            const busy = sandbox ? visit?.focus !== 'free' || visit.cue !== undefined : light ? !!presetSide(nb, now.moment, scene) : outcome.open.length > 0 || leadComing(leadOf(nb, now.moment, scene));
            if (visit?.cue !== undefined) road = 'local';
            else if (visit && visit.focus !== 'free') road = 'protected';
            if (still && quiet && loudOk && !busy && state.pace !== 'quiet' && live.prints.length === now.prints.length) {
              outcome.notebook = offerHappening(nb, pick.id, now.moment.reply ?? 0);
              outcome.changed = true;
              road = 'offered';
            }
          }
          if (outcome.changed) {
            state.versions.push({ ...(visit ? { visit } : {}), notebook: outcome.notebook, covered: live.prints, at: Date.now(), reason: 'Quick check', quick: true, ...(now.values.location ? { location: now.values.location } : {}) });
            state.versions = prune(state.versions);
            now = (await this.live(state, messages))!;
          }
          // A secret coming out can't wait. Anything else the quick check noticed waits its turn (see decide).
          if (outcome.mysteryEnded) extra = 'The mystery was answered';
          else if (outcome.revealed) extra = 'A secret came out';
          else if (outcome.followed) { extra = FOLLOWED; state.growing = outcome.followed; }
          else if (outcome.needsCheckup) soft = outcome.easyFix ? 'A problem was solved too easily' : outcome.problem ? 'A new problem came up' : outcome.held.length ? 'A plan no longer fits the story' : SOMETHING_NEW;
          // An intimate scene: its replies don't count toward storyline waits, and hurrying is the scene's own business.
          // When the player lets the story carry on through these scenes, they count like any other reply.
          const judged = live.prints.at(-1);
          state.intimateNow = outcome.intimate;
          state.intimateSource = outcome.intimate ? judged : undefined;
          // In Goon Mode the scenes are the story: they always count.
          if (outcome.intimate && settings.intimate === 'protect' && !state.preferences.goon && judged && !state.intimate.includes(judged)) { state.intimate = [...state.intimate, judged].slice(-300); now = (await this.live(state, messages))!; }
          if (outcome.rushing && !outcome.intimate) this.paceSignal(state, now.moment, 1);
          if (outcome.held.length) state.held = [...new Set([...state.held, ...outcome.held])];
          // Judged afresh each reply: a step that can't reach the player in this scene waits, and is offered again once the scene opens up.
          state.blocked = outcome.blocked;
          // A moment seen and passed twice running: the next note says so.
          state.missed = outcome.open.filter(id => (state.open ?? []).includes(id));
          state.open = outcome.open;
          // The story changed direction: hold old plans back and rework the notebook now.
          if (outcome.shifted) { state.resync = now.moment.reply ?? 0; extra = 'The story changed direction'; }
          // The same person less than themselves two replies running: a check-up looks now instead of waiting its turn.
          // Once per person per stretch, so a quiet character doesn't call one every reply.
          if (!extra && !quiet && outcome.slipping.length) {
            const at = live.moment.reply ?? 0, gap = Math.max(settings.every, 4);
            const before = [...state.quickLog].reverse().find(q => q.ok && q.reply === at - 1);
            const low = (before?.selves ?? []).filter((_, i) => { const a = before!.answers[`self_${i + 1}`]; return typeof a === 'number' && a <= QUICK.no; });
            const checked = state.slipChecked ?? {};
            const twice = outcome.slipping.filter(id => low.includes(id) && !(at - (checked[id] ?? -Infinity) < gap));
            const cast = now.version.notebook.people, people = twice.map(id => cast.find(p => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p);
            if (people.length) {
              state.slipChecked = { ...checked, ...Object.fromEntries(people.map(p => [p.id, at])) };
              extra = `${SLIPPING}: ${people.map(p => p.name).join(', ')}`;
            }
          }
        }
        state.quickLog = [...state.quickLog, { ...quickRecord(live.moment.reply ?? 0, result, outcome, plan),
          ...(road ? { road } : {}), ...(sentNotice !== undefined ? { sentNotice } : {}), ...(error ? { error } : {}), ...(quiet ? { quiet: true as const } : {}), ...(stagedKey ? { staged: stagedNow!.step } : {}) }].slice(-QUICK_LOG);
        // The main storyline's next step comes in with the next reply: write it up for the scene as it stands, in the
        // background, so the next note can lead with one concrete plan instead of "bring this in if it fits".
        if (outcome && !extra && storyMode(state.preferences) && !this.reworking(state, now)) {
          const shut = state.intimateNow && settings.intimate === 'protect', scene = !!state.preferences.goon && state.intimateNow && settings.intimate === 'allow';
          const lead = leadOf(now.version.notebook, now.moment, { pace: state.pace, held: state.held, blocked: state.blocked, open: state.open ?? [], present: presentPeople(now.version.notebook, this.narrated(now), this.listed(now)).map(p => p.id), quiet: shut, scene });
          const at = now.moment.reply ?? 0, done = state.staged;
          if (leadComing(lead) && !(done?.step === lead.step.id && at - done.reply <= STAGE_FRESH)) stageStep = lead.step.id;
        }
        // A check-up can't start while one runs; the next reply looks again.
        if (this.running.has(chatId)) { await this.save(state); return; }
        await this.decide(state, now, settings, extra, soft);
      });
      if (stageStep) this.track(this.runStage(chatId, stageStep).catch(() => {}));
    })();
    this.track(task.catch(() => {}).finally(() => { this.quickRunning.delete(chatId); this.changed(); }));
  }
  /** A forked chat starts with a copy; history matching sorts out where they part. */
  async fork(sourceChatId: string, forkedChatId: string) {
    const source = await this.serial(sourceChatId, () => this.load(sourceChatId));
    if (!source?.versions.length) return;
    await this.serial(forkedChatId, async () => { await this.save({ ...structuredClone(source), chatId: forkedChatId, job: null }); });
  }
  dispose() { for (const controller of this.running.values()) controller.abort(); }
}
