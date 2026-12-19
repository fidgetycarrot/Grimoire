import { describe, expect, test } from 'bun:test';
import type { SpindleAPI } from 'lumiverse-spindle-types';
import { NotebookController } from '../src/controller';
import { buildNote } from '../src/note';
import { mergeRevision, validateNotebook, type Notebook } from '../src/notebook';
import { checkupMessages } from '../src/prompts';
import { applyQuick, quickQuestions } from '../src/quick';
import { activeHappening, applyHappenings, carryProgress, chooseHappening, happeningLines, happeningQuestions, happeningRate, mergeHappenings, offerHappening, ROADSIDE, tidyHappenings, type Happening } from '../src/roadside';
import { tidyNotebook } from '../src/tidy';
import { sampleNotebook } from './fixtures';

const dogs = (over: Partial<Happening> = {}): Happening => ({
  id: 'dogs', notice: 'Three dogs tear past the tavern window, barking, headed for the mill road.',
  trail: ['The dogs are digging at the back fence of a narrow house at the edge of town.', 'They have dug up a woman\'s shoe, nearly new.', 'A cellar door, padlocked from the outside.'],
  behind: 'The man in the narrow house has been killing travelers and burying them by the fence.', again: 'The dogs turn up dead on the mill road, and a neighbor is missing.',
  where: 'a town', tone: 'eerie', size: 'teeth', ties: [], status: 'ready', ...over,
});
const loaf = (over: Partial<Happening> = {}): Happening => ({
  id: 'loaf', notice: 'A small boy darts past with a stolen loaf, a baker shouting after him.',
  trail: ['The boy is hiding behind the well, sharing the bread with two smaller kids.'],
  behind: 'The children\'s mother is sick; the boy steals to feed them.', again: 'The baker has the boy by the ear in the market square.',
  where: 'a town', tone: 'sad', size: 'small', ties: [], status: 'ready', ...over,
});
const withHappenings = (list: Happening[], over: Partial<Notebook> = {}): Notebook => validateNotebook({ ...sampleNotebook(), happenings: list, ...over });
const noul = (p: number) => ({ type: 'noul' as const, noul: p });
const choice = (c: string, confidence = 0.9) => ({ type: 'choice' as const, choice: c, probabilities: { [c]: confidence }, confidence });
const result = (answers: Record<string, unknown>) => ({ model: 'jev', answers }) as any;
const seq = (...values: number[]) => { let i = 0; return () => values[Math.min(i++, values.length - 1)]; };

describe('happenings in the notebook', () => {
  test('tidy repairs a model\'s slips, and validation keeps only known ties', () => {
    const who = new Map([['mira', 'mira'], ['oswin', 'harbor-master']]), threads = new Map([['stolen-ring', 'stolen-ring']]);
    const [h] = tidyHappenings([{ id: 'Dogs On The Mill Road', hook: 'Dogs run past.', finds: ['A fence.', '', { text: 'A shoe.' }], truth: 'A killer.', tone: 'creepy', size: 'big', loud: 'yes', ties: ['Oswin', 'nobody'], status: 'waiting', at: 7 }], who, threads)!;
    expect(h).toMatchObject({ id: 'dogs-on-the-mill-road', notice: 'Dogs run past.', trail: ['A fence.', 'A shoe.'], behind: 'A killer.', tone: 'eerie', size: 'teeth', loud: true, ties: ['harbor-master'], status: 'ready', at: 7 });
    expect(tidyHappenings(undefined, who, threads)).toBeUndefined();
    const nb = withHappenings([dogs({ ties: ['mira', 'ghost'] })]);
    expect(nb.happenings![0].ties).toEqual(['mira']);
    // Older notebooks have none, and stay that way.
    expect(validateNotebook(sampleNotebook()).happenings).toBeUndefined();
  });
  test('a check-up writes new ones and drops ready ones, but can\'t reset or rewrite one in play', () => {
    const before = withHappenings([dogs({ status: 'following', at: 10, shownAt: 11, engaged: 'followed', found: 1, foundAt: 12 }), loaf()]);
    const threads = before.threads;
    const merged = mergeHappenings(before.happenings, [
      { ...dogs(), notice: 'Changed notice.', trail: ['Changed first find.', 'Changed second find.', 'A new third find.'], behind: 'The man is hunting the killer, not the killer.', status: 'ready' },
      { ...loaf(), status: 'dropped' },
      { ...loaf({ id: 'kite' }), notice: 'A red kite snags on the chapel roof.', at: 3 } as Happening,
    ], threads)!;
    const d = merged.find(h => h.id === 'dogs')!;
    expect(d.status).toBe('following');
    expect(d.notice).toBe(dogs().notice);
    // The find already given and the next one are kept; later finds may change; what is behind it may change to fit the chat.
    expect(d.trail).toEqual([dogs().trail[0], dogs().trail[1], 'A new third find.']);
    expect(d.behind).toContain('hunting the killer');
    expect(d).toMatchObject({ at: 10, shownAt: 11, found: 1 });
    expect(merged.find(h => h.id === 'loaf')!.status).toBe('dropped');
    const kite = merged.find(h => h.id === 'kite')!;
    expect(kite.status).toBe('ready');
    expect(kite.at).toBeUndefined();
  });
  test('growing a followed one makes a storyline the player is in, whose first step comes at once', () => {
    const before = withHappenings([dogs({ status: 'following', at: 10, shownAt: 11, engaged: 'followed', found: 3, foundAt: 14 })]);
    const thread = { id: 'narrow-house', title: 'The narrow house', speed: 'steady', why: 'A killer lives there.', hint: 'Something is wrong at the narrow house.', people: [], status: 'open', closedReason: '', ifFollowed: '', ifIgnored: '',
      steps: [{ id: 'door-opens', text: 'The man opens the door.', sign: 'The padlock clicks; the man in the doorway smiles too long.', afterHours: 6, status: 'waiting', cost: 'He will remember their face.' }] };
    const revised = validateNotebook({ ...before, threads: [...before.threads, thread], happenings: [{ ...before.happenings![0], status: 'grown', thread: 'narrow-house' }] });
    const merged = mergeRevision(before, revised, { hours: 20, reply: 15 });
    expect(merged.happenings![0]).toMatchObject({ status: 'grown', thread: 'narrow-house', found: 3 });
    const grown = merged.threads.find(t => t.id === 'narrow-house')!;
    expect(grown.involved).toBe(true);
    expect(grown.steps[0]).toMatchObject({ afterHours: 0, now: true });
  });
  test('finished ones are kept for a while so check-ups don\'t repeat them, then retired', () => {
    const many = Array.from({ length: 9 }, (_, i) => dogs({ id: `done-${i}`, status: 'done', endAt: i }));
    const merged = mergeHappenings(many, many, sampleNotebook().threads)!;
    expect(merged.map(h => h.id)).toEqual(['done-3', 'done-4', 'done-5', 'done-6', 'done-7', 'done-8']);
  });
  test('a check-up that ran while the chat went on keeps what the quick check moved on meanwhile', () => {
    const older = withHappenings([dogs(), loaf()]);
    const newer = offerHappening(withHappenings([dogs(), loaf({ status: 'done', endAt: 9 })]), 'dogs', 12);
    const carried = carryProgress(older, newer);
    expect(carried.happenings!.find(h => h.id === 'dogs')).toMatchObject({ status: 'out', at: 12 });
    // Nothing moved on: the result stands as it was.
    expect(carryProgress(older, older)).toBe(older);
  });
});

describe('when one comes in', () => {
  test('code picks one only after a gap, on a roll, and never while one is in play', () => {
    const nb = withHappenings([dogs(), loaf()]);
    expect(chooseHappening(nb, 9, () => 0)).toBeNull();
    expect(chooseHappening(nb, 12, () => 0.9)).toBeNull();
    expect(chooseHappening(nb, 12, () => 0)?.id).toBeDefined();
    const busy = offerHappening(nb, 'dogs', 12);
    expect(chooseHappening(busy, 30, () => 0)).toBeNull();
    const recent = withHappenings([dogs({ status: 'done', at: 12, endAt: 15 }), loaf()]);
    expect(chooseHappening(recent, 20, () => 0)).toBeNull();
    expect(chooseHappening(recent, 22, () => 0)?.id).toBe('loaf');
  });
  test('a loud one waits for a stalled story; tones rotate; something coming back goes first', () => {
    const loud = withHappenings([dogs({ loud: true })]);
    expect(chooseHappening(loud, 12, () => 0)).toBeNull();
    expect(chooseHappening({ ...loud, rhythm: 'stalled' }, 12, () => 0)?.id).toBe('dogs');
    const rotate = withHappenings([dogs({ id: 'old', status: 'done', tone: 'eerie', at: 1, endAt: 4 }), dogs({ id: 'eerie-two' }), loaf()]);
    expect(chooseHappening(rotate, 12, () => 0)?.id).toBe('loaf');
    const back = withHappenings([loaf(), dogs({ returning: true, back: 20 })]);
    expect(chooseHappening(back, 15, () => 0)?.id).toBe('loaf');
    expect(chooseHappening(back, 20, () => 0)?.id).toBe('dogs');
  });
});

describe('the quick check and happenings', () => {
  test('it asks whether one fits, whether it showed, what the player did, and how far they followed', () => {
    const nb = withHappenings([dogs(), loaf()]);
    expect(happeningQuestions(nb, 12, dogs()).questions.roadside_fits.instructions).toContain('Three dogs tear past');
    const out = offerHappening(nb, 'dogs', 12);
    expect(Object.keys(happeningQuestions(out, 13).questions)).toEqual(['roadside_shown']);
    const shown = withHappenings([dogs({ status: 'out', at: 12, shownAt: 13 })]);
    expect(Object.keys(happeningQuestions(shown, 13).questions)).toEqual([]);
    expect(Object.keys(happeningQuestions(shown, 14).questions)).toEqual(['roadside_engage', 'roadside_found']);
    const following = withHappenings([dogs({ status: 'following', at: 12, shownAt: 13, found: 1 })]);
    const q = happeningQuestions(following, 15).questions;
    expect(q.roadside_found.instructions).toContain('woman\'s shoe');
    expect(q.roadside_still).toBeDefined();
    // What is behind it never goes to the decision model.
    for (const x of [happeningQuestions(nb, 12, dogs()), happeningQuestions(out, 13), happeningQuestions(shown, 14), happeningQuestions(following, 15)]) expect(JSON.stringify(x)).not.toContain('killing travelers');
    // Off for this chat: nothing new is tried, but one already under way runs its course.
    expect(Object.keys(quickQuestions(nb, { hours: 20, reply: 13 }, '', false, { on: false, pick: dogs() }).questions).some(k => k.startsWith('roadside_'))).toBe(false);
    expect(Object.keys(quickQuestions(out, { hours: 20, reply: 13 }, '', false, { on: false }).questions)).toContain('roadside_shown');
    expect(Object.keys(quickQuestions(out, { hours: 20, reply: 13 }, '', false, { on: true }).questions)).toContain('roadside_shown');
    // With the preset planning, the quick check still learns when a scene is quiet, and when it is intimate.
    expect(Object.keys(quickQuestions(nb, { hours: 20, reply: 13 }, '', true, { on: true }).questions)).toEqual(expect.arrayContaining(['rhythm', 'intimate']));
    expect(Object.keys(quickQuestions(nb, { hours: 20, reply: 13 }, '', true, { on: false }).questions)).not.toContain('intimate');
  });
  const step = (nb: Notebook, reply: number, answers: Record<string, unknown>, random = () => 0.9, pick?: Happening) => {
    const plan = quickQuestions(nb, { hours: 20, reply }, '', false, { on: true, pick });
    return applyQuick(nb, plan, result(answers), { hours: 20, reply }, '', random);
  };
  test('shown, followed, and found: one with teeth asks for a check-up to grow it', () => {
    let nb = offerHappening(withHappenings([dogs()]), 'dogs', 12);
    let o = step(nb, 13, { roadside_shown: noul(0.9) });
    expect(o.notebook.happenings![0].shownAt).toBe(13);
    o = step(o.notebook, 14, { roadside_engage: choice('followed'), roadside_found: noul(0.9) });
    expect(o.followed).toBe('dogs');
    expect(o.notebook.happenings![0]).toMatchObject({ status: 'following', engaged: 'followed', found: 1, foundAt: 14 });
    o = step(o.notebook, 15, { roadside_found: noul(0.9), roadside_still: noul(0.9) });
    expect(o.followed).toBeUndefined();
    expect(o.notebook.happenings![0].found).toBe(2);
    o = step(o.notebook, 16, { roadside_found: noul(0.9), roadside_still: noul(0.9) });
    expect(o.notebook.happenings![0]).toMatchObject({ status: 'following', found: 3 });
    // At the end of its trail it waits for its storyline, but not forever.
    nb = o.notebook;
    o = step(nb, 16 + ROADSIDE.hold, { roadside_still: noul(0.9) });
    expect(o.notebook.happenings![0]).toMatchObject({ status: 'done', endAt: 16 + ROADSIDE.hold });
  });
  test('a small one pays off at the end of its trail; turning away ends one', () => {
    let o = step(withHappenings([loaf({ status: 'out', at: 12, shownAt: 13 })]), 14, { roadside_engage: choice('followed'), roadside_found: noul(0.9) });
    expect(o.followed).toBeUndefined();
    expect(o.notebook.happenings![0]).toMatchObject({ status: 'done', endAt: 14 });
    o = step(withHappenings([dogs({ status: 'following', at: 12, shownAt: 13, found: 1, foundAt: 14 })]), 15, { roadside_found: noul(0.1), roadside_still: noul(0.1) });
    expect(o.notebook.happenings![0].status).toBe('done');
  });
  test('the narrator gets two replies to show it, then it goes back once, then it is let go', () => {
    const nb = offerHappening(withHappenings([dogs()]), 'dogs', 12);
    expect(step(nb, 13, { roadside_shown: noul(0.1) }).changed).toBe(false);
    const back = step(nb, 14, { roadside_shown: noul(0.1) }).notebook.happenings![0];
    expect(back).toMatchObject({ status: 'ready', missed: 1, back: 14 + ROADSIDE.gap / 2 });
    const again = offerHappening(withHappenings([back]), 'dogs', 30);
    expect(step(again, 32, { roadside_shown: noul(0.1) }).notebook.happenings![0]).toMatchObject({ status: 'dropped', missed: 2 });
  });
  test('let go: looked at comes back closer; walked past comes back now and then; each only once', () => {
    const shown = (over: Partial<Happening> = {}) => withHappenings([dogs({ status: 'out', at: 12, shownAt: 13, ...over })]);
    let o = step(shown(), 14, { roadside_engage: choice('looked') });
    expect(o.notebook.happenings![0].engaged).toBe('looked');
    o = step(o.notebook, 16, { roadside_engage: choice('ignored') });
    expect(o.notebook.happenings![0]).toMatchObject({ status: 'ready', returning: true, back: 16 + ROADSIDE.returnGap });
    expect(o.notebook.happenings![0].shownAt).toBeUndefined();
    // Walked past: the roll decides.
    expect(step(shown(), 16, { roadside_engage: choice('ignored') }, () => 0.9).notebook.happenings![0].status).toBe('done');
    expect(step(shown(), 16, { roadside_engage: choice('ignored') }, () => 0.1).notebook.happenings![0]).toMatchObject({ status: 'ready', returning: true });
    // A return that is let go again is done.
    expect(step(shown({ returning: true, engaged: 'looked' }), 16, { roadside_engage: choice('ignored') }, () => 0).notebook.happenings![0].status).toBe('done');
  });
  test('a fitting pick is reported back for code to bring in', () => {
    const nb = withHappenings([dogs()]);
    expect(step(nb, 12, { roadside_fits: noul(0.9) }, () => 0.9, dogs()).fits).toBe('dogs');
    expect(step(nb, 12, { roadside_fits: noul(0.2) }, () => 0.9, dogs()).fits).toBeUndefined();
  });
  test('Behind the scenes counts what came up, what the player did, and what grew', () => {
    const log: Array<{ ok: boolean; answers: Record<string, number | { choice: string; confidence: number }> }> = [{ ok: true, answers: { roadside_shown: 0.9 } }, { ok: true, answers: { roadside_engage: { choice: 'followed', confidence: 0.9 } } }, { ok: true, answers: { roadside_engage: { choice: 'looked', confidence: 0.4 } } }, { ok: false, answers: { roadside_shown: 0.9 } }];
    expect(happeningRate(log, withHappenings([dogs({ status: 'grown' })]))).toEqual({ shown: 1, looked: 0, followed: 1, grown: 1 });
    expect(happeningRate([], withHappenings([dogs()]))).toBeNull();
  });
});

describe('what the narrator is told', () => {
  const lines = (h: Happening, reply: number, over: Partial<Notebook> = {}, options = { offer: true, mystery: false }) => happeningLines(withHappenings([h], over), reply, options).join('\n');
  test('only what reaches the player, one find at a time, never what is behind it', () => {
    const offered = lines(dogs({ status: 'out', at: 12 }), 12);
    expect(offered).toContain('Something at the edge of the scene');
    expect(offered).toContain('Three dogs tear past');
    expect(offered).toContain('nobody goes after it');
    expect(offered).not.toContain('digging');
    expect(lines(dogs({ status: 'out', at: 12 }), 12, {}, { offer: false, mystery: false })).toBe('');
    expect(lines(dogs({ status: 'out', at: 12 }), 14)).toBe('');
    const window = lines(dogs({ status: 'out', at: 12, shownAt: 13 }), 13);
    expect(window).toContain('If the player goes after what came up earlier');
    expect(window).toContain('digging at the back fence');
    expect(window).not.toContain('shoe');
    const next = lines(dogs({ status: 'following', at: 12, shownAt: 13, found: 1 }), 15);
    expect(next).toContain('woman\'s shoe');
    expect(next).toContain('don\'t explain what it means');
    expect(next).not.toContain('cellar');
    expect(lines(dogs({ status: 'following', at: 12, shownAt: 13, found: 3 }), 17)).toContain('as far as it goes for now');
    for (const reply of [12, 13, 15, 17]) for (const found of [0, 1, 3]) expect(lines(dogs({ status: found ? 'following' : 'out', at: 12, shownAt: 13, found }), reply)).not.toContain('killing');
  });
  test('loud only when the story has stalled; a return comes closer; a mystery is kept apart', () => {
    expect(lines(dogs({ status: 'out', at: 12, loud: true }), 12, { rhythm: 'stalled' })).toContain('bursts into the scene');
    expect(lines(dogs({ status: 'out', at: 12, returning: true }), 12)).toContain('comes back, closer this time, if it fits now: The dogs turn up dead');
    expect(lines(dogs({ status: 'out', at: 12 }), 12, {}, { offer: true, mystery: true })).toContain('nothing to do with the mystery');
  });
  test('the note carries it, except while an intimate scene is kept clear or the player guided the reply', () => {
    const nb = offerHappening(withHappenings([dogs()]), 'dogs', 12);
    const base = { notebook: nb, pace: 'auto' as const, clock: nb.clock, now: { hours: 20, reply: 12 }, recent: 'Mira patches the chain.' };
    expect(buildNote(base)).toContain('Three dogs tear past');
    expect(buildNote({ ...base, intimate: true })).not.toContain('Three dogs');
    expect(buildNote({ ...base, guided: true })).not.toContain('Three dogs');
    expect(buildNote({ ...base, light: true })).toContain('Three dogs tear past');
  });
  test('with the preset planning, a storyline grown from a followed one is still Grimoire\'s to bring in', () => {
    const thread = { id: 'narrow-house', title: 'The narrow house', speed: 'steady', why: 'A killer lives there.', hint: 'Something is wrong at the narrow house.', people: [], status: 'open', closedReason: '', ifFollowed: '', ifIgnored: '', involved: true, startReply: 15, startAt: 20,
      steps: [{ id: 'door-opens', text: 'The man opens the door.', sign: 'The padlock clicks; the man in the doorway smiles too long.', afterHours: 0, now: true, status: 'waiting', cost: 'He will remember their face.' }] };
    const nb = withHappenings([dogs({ status: 'grown', thread: 'narrow-house' })], { threads: [...sampleNotebook().threads, thread] as any });
    const note = buildNote({ notebook: nb, pace: 'auto', clock: nb.clock, now: { hours: 20, reply: 16, waits: { urgent: 4, steady: 15, slow: 40 } }, recent: '', light: true });
    expect(note).toContain('A side storyline the player chose to follow: The narrow house');
    expect(note).toContain('smiles too long');
    expect(note).not.toContain('A killer lives there');
    expect(note).not.toContain('The stolen ring');
  });
});

describe('check-ups and happenings', () => {
  const input = (preferences: any, notebook = withHappenings([dogs()])): any => ({ notebook, pace: 'auto', chat: [], trackerText: '', trackerValues: {}, trackerChecks: [], recipe: { fields: [], note: '' }, clockOwner: { day: 'notebook', hour: 'notebook' }, due: [], skipHours: 0, reason: 'x', preferences: { tone: 'balanced', twist: true, shape: 'auto', lockShape: false, size: 'auto', ...preferences }, replies: [], resync: false, held: [], notes: [], part: null, replan: false, lore: { rules: [], entries: [], index: [], more: 0 }, away: [], places: [] });
  test('they keep the set and grow a followed one; off, they are never mentioned', () => {
    const on = checkupMessages(input({}))[0].content as string;
    expect(on).toContain('"happenings": [{');
    expect(on).toContain('grow it into a side storyline now');
    expect(on).toContain('"buildings" and "happenings" list only');
    const off = checkupMessages(input({ happenings: false }))[0].content as string;
    expect(off).not.toContain('happenings');
    const light = checkupMessages(input({ planner: 'preset' }))[0].content as string;
    expect(light).toContain('The one exception is happenings');
  });
  test('a whole notebook written without them keeps the ones it had', () => {
    const before = withHappenings([dogs({ status: 'out', at: 12 })]);
    const { happenings: _h, ...rest } = before;
    const tidied = validateNotebook(tidyNotebook(rest, before));
    expect(tidied.happenings![0]).toMatchObject({ id: 'dogs', status: 'out', at: 12 });
  });
});

// ----- In a running chat ------------------------------------------------------------------------------------------
const tracker = (time: string, place: string) => `\n<status>\nTime: ${time}\nLocation: ${place}\nPresent: Mira\n</status>`;
const recipe = { fields: [
  { name: 'datetime', type: 'datetime', source: { kind: 'line', label: 'Time', region: { kind: 'tag', tag: 'status' } } },
  { name: 'location', type: 'text', source: { kind: 'line', label: 'Location', region: { kind: 'tag', tag: 'status' } } },
  { name: 'present', type: 'list', source: { kind: 'line', label: 'Present', region: { kind: 'tag', tag: 'status' } } },
], note: 'status block' };
function host(decide: (input: any) => unknown) {
  const storage = new Map<string, unknown>(), messages: any[] = [], decisionCalls: any[] = [];
  let index = 0;
  const add = (role: 'user' | 'assistant', content: string) => { const m = { id: `m${index}`, role, content, index_in_chat: index++, swipe_id: 0, swipes: [content], metadata: {} }; messages.push(m); return m; };
  const granted = ['generation', 'interceptor', 'chats', 'chat_mutation', 'characters', 'personas', 'world_books', 'decisions'];
  const api = {
    permissions: { has: (p: string) => granted.includes(p), getGranted: async () => [...granted] },
    userStorage: { getJson: async (key: string, o: any) => structuredClone(storage.has(key) ? storage.get(key) : o?.fallback), setJson: async (key: string, value: unknown) => { storage.set(key, structuredClone(value)); }, list: async (prefix = '') => [...storage.keys()].filter(k => k.startsWith(prefix)) },
    chats: { get: async (id: string) => ({ id, name: 'Low Water', character_id: 'card', metadata: {}, updated_at: 1 }) },
    characters: { get: async () => ({ id: 'card', name: 'Mira', description: 'A ferry keeper.', personality: 'Dry.', scenario: 'A stranger arrives.', first_mes: 'The ferry bell rings.', world_book_ids: [] }) },
    personas: { getActive: async () => ({ id: 'p', name: 'Traveler', description: 'A tired traveler.' }) },
    world_books: { entries: { list: async () => ({ data: [], total: 0 }) } },
    chat: { getMessages: async () => structuredClone(messages) },
    variables: { chat: { list: async () => ({}) } },
    connections: { list: async () => [{ id: 'model', name: 'Model', model: 'test', provider: 'test' }] },
    host: { descriptorVersion: 1, lumiverseVersion: 'test', capabilities: { 'decisions-v1': 1 }, extensionInstallationId: 'x' },
    decisions: { listConnections: async () => [{ id: 'jev', name: 'Jev', provider: 'typesafe', model: 'jev', is_default: true }], evaluate: async (input: any) => { decisionCalls.push(input); return decide(input); } },
  } as unknown as SpindleAPI;
  return { api, messages, add, decisionCalls };
}

describe('happenings in a running chat', () => {
  test('one comes in on a quiet stretch, the player follows it, and a check-up grows it into a storyline', async () => {
    // A quiet chat: nothing of the plan is due, so the scene has room.
    const quiet = () => { const n: any = sampleNotebook(); n.threads[1].steps[0].status = 'shown'; n.threads[0].speed = 'slow'; n.threads[0].steps = n.threads[0].steps.map((s: any) => ({ ...s, afterHours: 2000 })); n.happenings = [dogs(), loaf()]; return n; };
    const decide = (input: any) => ({ model: 'jev', answers: Object.fromEntries(Object.keys(input.questions).map(k => [k,
      k === 'rhythm' ? choice('calm') : k === 'roadside_engage' ? choice('followed') : noul(k.startsWith('roadside_') ? 0.9 : 0.1)])) });
    const h = host(decide);
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 30, quick: { enabled: true, connectionId: '', model: '' } }, {});
    const tasks: string[] = [], reasons: string[] = [];
    const ask = async (messages: any[]) => {
      const input = JSON.parse(messages[1].content);
      tasks.push(input.task);
      if (input.task === 'grimoire-create-v1') return JSON.stringify({ notebook: quiet(), tracker: recipe });
      reasons.push(input.reason);
      const following = (input.notebook.happenings ?? []).find((x: any) => x.status === 'following');
      if (!following) return JSON.stringify({ changes: {}, tracker: null });
      return JSON.stringify({ changes: {
        threads: [{ id: 'narrow-house', title: 'The narrow house', speed: 'steady', why: following.behind, hint: 'Something is wrong at the narrow house.', people: [], status: 'open', involved: true,
          alone: { lean: 'threat', good: 'Someone else calls the watch.', mixed: 'The man leaves town.', bad: 'Another traveler goes missing.' },
          steps: [{ id: 'door-opens', text: 'The man opens the door.', sign: 'The padlock clicks; the man in the doorway smiles too long.', afterHours: 3, cost: 'He will remember their face.', opening: 'The player is at the narrow house.', status: 'waiting' }] }],
        happenings: [{ ...following, status: 'grown', thread: 'narrow-house' }] }, tracker: null });
    };
    const c = new NotebookController(h.api, undefined, () => {}, ask as any);
    c.random = () => 0;
    await c.create('chat-1', {}); await c.waitForJobs();
    const play = async (n: number) => { for (let i = 0; i < n; i++) { h.add('user', `I keep working (${h.messages.length}).`); h.add('assistant', `Mira works the chain beside me.${tracker('Day 1, 18:10', 'The ferry')}`); await c.afterReply('chat-1', 'normal'); await c.waitForJobs(); } };
    await play(8);
    // Not yet: too early in the story.
    expect(h.decisionCalls.some(call => call.questions.roadside_fits)).toBe(false);
    await play(1);
    expect(h.decisionCalls.at(-1).questions.roadside_fits.instructions).toMatch(/Three dogs|stolen loaf/);
    const note = await c.noteFor('chat-1');
    expect(note).toContain('Something at the edge of the scene');
    const picked = (await c.view('chat-1'))!.notebook!.happenings!.find(x => x.status === 'out')!;
    expect(picked).toBeDefined();
    // The player follows it: the narrator showed it, then they go after it.
    await play(1);
    expect(await c.noteFor('chat-1')).toContain('If the player goes after what came up earlier');
    await play(1);
    const view = (await c.view('chat-1'))!;
    expect(picked.id).toBe('dogs');
    expect(reasons).toContain('You followed something that came up');
    expect(view.notebook!.happenings!.find(x => x.id === 'dogs')).toMatchObject({ status: 'grown', thread: 'narrow-house' });
    expect(view.notebook!.threads.find(t => t.id === 'narrow-house')!.involved).toBe(true);
    // Its first step picks up at once, as a side storyline the narrator brings in; what is behind it stays hidden.
    const after = await c.noteFor('chat-1');
    expect(after).toContain('smiles too long');
    expect(after).not.toContain('killing travelers');
    expect(view.happenings).toMatchObject({ shown: 1, followed: 1 });
    // Turned off for this chat: the quick check stops asking about new ones.
    await c.setHappenings('chat-1', false);
    expect((await c.view('chat-1'))!.preferences.happenings).toBe(false);
  });
});

describe('the one in play', () => {
  test('there is at most one', () => {
    expect(activeHappening(withHappenings([dogs(), loaf()]))).toBeUndefined();
    expect(activeHappening(offerHappening(withHappenings([dogs(), loaf()]), 'loaf', 12))?.id).toBe('loaf');
    expect(applyHappenings(withHappenings([dogs()]), {}, result({}), 12, seq(0)).changed).toBe(false);
  });
});

describe('the preset leads, from the first notebook', () => {
  const record = () => ({
    story: { question: 'Will the ferry run today?' },
    people: [{ ...sampleNotebook().people[0], hint: 'She trusts the player with the till after they returned the coins.' }],
    threads: [], events: [], clock: { day: 1, hour: 18 }, rhythm: 'calm',
  });
  async function start(enabled: boolean, list?: Happening[], changes: unknown[] = []) {
    const h = host(input => result(Object.fromEntries(Object.keys(input.questions).map(k =>
      [k, k === 'rhythm' ? choice('calm') : k === 'roadside_engage' ? choice('followed') : noul(k.startsWith('roadside_') || k.startsWith('self_') ? .9 : .1)]))));
    h.add('assistant', `Mira waves.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 30, quick: { enabled } }, {});
    const calls: Array<{ system: string; input: any }> = [];
    const c = new NotebookController(h.api, undefined, () => {}, async messages => {
      const input = JSON.parse(messages[1].content);
      calls.push({ system: messages[0].content, input });
      return JSON.stringify(input.task === 'grimoire-create-v1' ? { notebook: { ...record(), happenings: list }, tracker: recipe } : { changes: changes.shift() ?? {}, tracker: null });
    });
    c.random = () => 0;
    await c.create('chat-1', { planner: 'preset' }); await c.waitForJobs();
    const check = async () => { await c.checkup('chat-1', 'You asked'); await c.waitForJobs(); };
    const play = async (said: string, text: string) => {
      h.add('user', said); h.add('assistant', text + tracker('Day 1, 18:10', 'The ferry'));
      await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    };
    return { c, h, calls, check, play };
  }
  test('a record with no main thread costs one request, keeps a choice and asks for local happenings', async () => {
    const { c, calls, check } = await start(true, undefined, [{ happenings: [dogs(), loaf()] }, {}, { happenings: [dogs({ id: 'other', trail: [] })] }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].input.newHappeningsNeeded).toBe(3);
    expect(calls[0].system).toContain('"notebook.happenings"');
    const first = (await c.view('chat-1'))!;
    expect(first.spent).toBe(false);
    expect(first.notebook!.arc.opening).toBeUndefined();
    expect(first.notebook!.threads).toEqual([]);
    expect(await c.noteFor('chat-1')).toContain('returned the coins');
    expect(first.traces![0].requests[0].happenings).toEqual({ requested: 3, returned: 0, ready: 0 });
    await check(); await check(); await check();
    expect(calls.map(x => x.input.newHappeningsNeeded)).toEqual([3, 3, 1, 1]);
    for (const { system } of calls) {
      expect(system).toContain("This chat's preset plans the story itself");
      expect(system).not.toMatch(/open the next arc|Set arc.main|Pace mode chosen|Arc shape:|A twist is allowed|Spread what is left/);
    }
    const after = (await c.view('chat-1'))!;
    expect(after.traces!.slice(1).map(t => t.requests[0].happenings)).toEqual([
      { requested: 3, returned: 2, ready: 2 }, { requested: 1, returned: 0, ready: 2 }, { requested: 1, returned: 1, ready: 2 },
    ]);
    expect(after.glance?.happenings?.ready).toBe(2);
    expect(JSON.stringify(after.traces)).not.toContain(dogs().behind);
  });
  test('no quick check means no request for happenings, and no plot retry', async () => {
    const { c, calls, check } = await start(false);
    await check();
    expect(calls).toHaveLength(2);
    for (const { system, input } of calls) {
      expect(system).not.toContain('happenings');
      expect(input.newHappeningsNeeded).toBeUndefined();
    }
    expect((await c.view('chat-1'))!.traces!.at(-1)!.requests[0].happenings?.requested).toBeNull();
  });
  test('an old chat with no happenings can fill at the next check-up, see one, then follow it', async () => {
    const { c, h, calls, check, play } = await start(true, undefined, [{ happenings: [dogs(), loaf(), loaf({ id: 'bread' })] }]);
    await check();
    for (let i = 0; i < 9; i++) await play('I wait.', 'Mira checks the chain.');
    expect(h.decisionCalls.at(-1).state.location).toBe('The ferry');
    expect(h.decisionCalls.at(-1).questions.roadside_fits).toBeDefined();
    const note = await c.noteFor('chat-1');
    expect(note).toContain(dogs().notice);
    expect(note).not.toContain(dogs().behind);
    expect(note).not.toContain(dogs().trail[0]);
    await play('I sit by the window.', dogs().notice);
    expect(await c.noteFor('chat-1')).toContain(dogs().trail[0]);
    await play('I follow the dogs.', dogs().trail[0]);
    expect(calls).toHaveLength(3);
    expect(calls[2].system).toContain('very next unseen find');
    expect(calls[2].input.newHappeningsNeeded).toBe(1);
    expect(await c.noteFor('chat-1')).toContain(dogs().trail[1]);
    expect(await c.noteFor('chat-1')).not.toContain(dogs().trail[2]);
    expect((await c.view('chat-1'))!.happenings).toMatchObject({ shown: 1, followed: 1 });
  });
  test('a full set needs no additions, and the model cannot start one on its own', async () => {
    const { c, calls, check } = await start(true, [dogs({ status: 'following', found: 2, at: 8 }), loaf(), loaf({ id: 'another' })]);
    await check();
    expect(calls[1].input.newHappeningsNeeded).toBe(0);
    expect(calls[1].system).not.toContain('new ready happenings');
    const current = (await c.view('chat-1'))!.notebook!;
    expect(activeHappening(current)).toBeUndefined();
    expect(current.happenings![0].at).toBeUndefined();
  });
  test('a chosen side story waits for the people and moment it needs, and gives way to the main scene', () => {
    const nb = withHappenings([dogs({ status: 'grown', thread: 'stolen-ring' })]);
    const step = nb.threads[0].steps[0];
    step.with = ['mira']; step.opening = 'When Mira is at the ferry.'; step.afterHours = 0;
    const now = { hours: 300, reply: 24 };
    const plan = quickQuestions(nb, now, 'Mira waves.', true, { on: true });
    expect(plan.questions.reach_1.instructions).toContain(step.opening);
    expect(plan.questions.due_2).toBeUndefined();
    const base = { notebook: nb, now, clock: nb.clock, recent: 'Mira waves.', trackerPresent: 'Mira', pace: 'auto' as const, light: true };
    const open = applyQuick(nb, plan, result({ reach_1: noul(.95) }), now).open;
    expect(buildNote({ ...base, open })).toContain(step.sign);
    for (const overrides of [{ open: [] }, { trackerPresent: 'Cole' }, { blocked: [step.id] }, { guided: true }, { intimate: true }, { notebook: { ...nb, rhythm: 'peak' as const } }]) {
      expect(buildNote({ ...base, open, ...overrides })).not.toContain(step.sign);
    }
    const shown = applyQuick(nb, plan, result({ due_1: noul(.95) }), now);
    expect(buildNote({ ...base, notebook: shown.notebook, open })).not.toContain(step.sign);
  });
});

test('a saved happening reaches the final system message ahead of the prefill, with no trail or hidden cause', async () => {
  const h = host(input => result(Object.fromEntries(Object.keys(input.questions).map(k =>
    [k, k === 'rhythm' ? choice('calm') : noul(k === 'roadside_fits' || k.startsWith('self_') ? .95 : .1)]))));
  h.add('assistant', 'Mira waits.' + tracker('Day 1, 18:00', 'The ferry'));
  await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 30, quick: { enabled: true } }, {});
  const c = new NotebookController(h.api, undefined, () => {}, async () => JSON.stringify({ notebook: withHappenings([dogs()]), tracker: recipe }));
  c.random = () => 0;
  await c.create('chat-1', { planner: 'preset' }); await c.waitForJobs();
  for (let i = 0; i < 9; i++) {
    h.add('user', 'I wait.');
    h.add('assistant', 'Mira checks the chain. '.repeat(18) + tracker('Day 1, 18:10', 'The ferry'));
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
  }
  const q = h.decisionCalls.at(-1);
  expect(q.state.latestReply).not.toContain('The ferry');
  expect(q.state.location).toBe('The ferry');
  h.add('user', 'I look up.');
  const request: any = [{ role: 'user', content: 'I look up.' }, { role: 'user', content: 'Preset tail' }, { role: 'assistant', content: 'Prefill' }];
  const sent: any = await c.intercept(request, { chatId: 'chat-1', generationType: 'normal' });
  expect(sent.breakdown).toEqual([{ messageIndex: 2, name: 'Grimoire' }]);
  expect(sent.messages.at(-1)).toEqual(request.at(-1));
  const note = sent.messages[2];
  expect(note.role).toBe('system');
  expect(note.content).toContain(dogs().notice);
  expect(note.content).not.toContain(dogs().trail[0]);
  expect(note.content).not.toContain(dogs().behind);
  expect(note.content).not.toContain(sampleNotebook().threads[0].steps[0].sign);
  await c.setPace('chat-1', 'quiet');
  expect(await c.noteFor('chat-1')).not.toContain(dogs().notice);
});

describe('a Sandbox chat', () => {
  const first = 'A folding table holds a free book exchange.', later = 'A reading club has taken over the old table.';
  const life = [{ id: 'corner', place: 'Bookshop', now: first, later, afterHours: 3, people: ['mira'], since: 0 }];
  async function run(quick = true, goon = false) {
    let focus = 'free', intimate = false;
    const h = host(input => result(Object.fromEntries(Object.keys(input.questions).map(k =>
      [k, k === 'focus' ? choice(focus) : k === 'rhythm' ? choice('calm') : noul((k === 'intimate' ? intimate : k.startsWith('self_') || k === 'roadside_fits') ? .99 : .01)]))));
    h.add('assistant', 'Mira waves.' + tracker('Day 1, 18:00', 'The ferry'));
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 30, quick: { enabled: quick }, intimate: 'allow' }, {});
    const jobs: any[] = [], changes: any[] = [];
    const c = new NotebookController(h.api, undefined, () => {}, async messages => {
      const input = JSON.parse(messages[1].content);
      jobs.push({ system: messages[0].content, input });
      return JSON.stringify(input.task === 'grimoire-create-v1' ? { notebook: { story: { question: 'What is happening here?' }, life, people: [sampleNotebook().people[0]], threads: [], happenings: [dogs()], clock: { day: 1, hour: 18 } }, tracker: recipe } : { changes: changes.shift() ?? {}, tracker: null });
    });
    c.random = () => 0;
    await c.create('chat-1', { planner: 'sandbox', goon, mystery: true }); await c.waitForJobs();
    const play = async (place: string, hour: number, activity = 'free', heat = false) => {
      focus = activity; intimate = heat;
      h.add('user', 'I look around.'); h.add('assistant', 'Mira looks up.' + tracker('Day 1, ' + hour + ':00', place));
      await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
      return c.noteFor('chat-1');
    };
    return { c, jobs, changes, play, h };
  }
  test('no planned story, one local cue, changed on return and rewound after a swipe', async () => {
    const { c, jobs, play, h } = await run();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].system).toContain('"life"');
    expect(jobs[0].system).not.toMatch(/Set arc.main|preset plans the story|open the next arc/);
    const initial = (await c.view('chat-1'))!;
    expect(initial.notebook?.life?.[0].since).toBe(42);
    expect(initial.tome?.chapter).toBeNull();
    expect(initial.spent).toBe(false);
    expect(initial.preferences.mystery).toBeUndefined();
    expect(await c.macro('pace', 'chat-1')).toBe('');
    const enter = await play('Bookshop', 19);
    expect(enter).toContain(first); expect(enter).not.toContain(later);
    expect(await play('Bookshop', 19)).not.toContain(first);
    expect(await play('The ferry', 22)).not.toContain(later);
    const back = await play('Bookshop', 22);
    expect(back).toContain(later); expect(back).not.toContain(first);
    expect(JSON.stringify((await c.view('chat-1'))!.tome)).not.toContain(later);
    const sent: any = await c.intercept([{ role: 'user', content: 'Hello.' }], { chatId: 'chat-1', generationType: 'normal' });
    expect(sent.messages.at(-1).content).toContain(later);
    h.messages.splice(-6);
    expect(await c.noteFor('chat-1')).toContain(first);
    expect(await c.noteFor('chat-1')).not.toContain(later);
    expect(jobs).toHaveLength(1);
  });
  test('a missed local detail gets one delayed chance in the same quick requests', async () => {
    const { h, play, jobs } = await run();
    expect(await play('Bookshop', 19)).toContain(first);
    expect(h.decisionCalls[0].questions.local_shown).toBeUndefined();
    expect(await play('Bookshop', 19)).not.toContain(first);
    expect(h.decisionCalls[1].questions.local_shown.instructions).toContain(first);
    expect(h.decisionCalls[1].questions.local_shown.instructions).not.toContain(later);
    for (let i = 0; i < 2; i++) expect(await play('Bookshop', 19)).not.toContain(first);
    expect(await play('Bookshop', 19, 'engaged')).not.toContain(first);
    expect(await play('Bookshop', 19)).toContain(first);
    for (let i = 0; i < 5; i++) expect(await play('Bookshop', 19)).not.toContain(first);
    expect(h.decisionCalls).toHaveLength(11);
    expect(h.decisionCalls.filter(q => q.questions.local_shown)).toHaveLength(2);
    expect(jobs).toHaveLength(1);
  });
  test('leaving or declining steps ahead of the old tracker and a local offer, including before a preset tail', async () => {
    const { c, h, play, jobs } = await run();
    expect(await play('Bookshop', 19)).toContain(first);
    const latest = h.add('user', 'I drive away.');
    const output: any = await c.intercept([{ role: 'user', content: latest.content }, { role: 'user', content: 'Preset tail' }, { role: 'assistant', content: 'Prefill' }], { chatId: 'chat-1', generationType: 'normal' });
    expect(output.messages.at(-2).content).toContain('Follow the move first');
    expect(output.messages.at(-2).content).not.toMatch(/Mira|Bookshop|free book exchange/);
    latest.content = 'I decline.';
    expect(await c.noteFor('chat-1')).not.toContain(first);
    latest.content = 'I consider leaving.';
    expect(await c.noteFor('chat-1')).toContain(first);
    expect(jobs).toHaveLength(1);
  });
  test('an unseen offer cannot follow the player to the next location', async () => {
    const { c, h, play } = await run();
    for (let i = 0; i < 9; i++) await play('The ferry', 19);
    expect(await c.noteFor('chat-1')).toContain(dogs().notice);
    h.add('user', 'I drive away.');
    expect(await c.noteFor('chat-1')).not.toContain(dogs().notice);
    h.add('assistant', 'A gull flies past.' + tracker('Day 1, 19:15', 'The docks'));
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(await c.noteFor('chat-1')).not.toContain(dogs().notice);
  });
  test('physical reminders respect changes of tracked location', async () => {
    const { c, h } = await run();
    h.add('assistant', 'Mira sits beside the back door.' + tracker('Day 1, 18:12', 'The ferry'));
    h.add('user', 'I listen.');
    const last = h.add('assistant', 'Mira nods.' + tracker('Day 1, 18:15', 'The ferry'));
    h.add('user', 'I smile.');
    expect(await c.noteFor('chat-1')).toContain('beside the back door');
    last.content = 'Mira nods.' + tracker('Day 1, 18:15', 'Bookshop');
    expect(await c.noteFor('chat-1')).not.toContain('beside the back door');
  });
  test('a regular acts away from the player, the change survives a check-up and rewinds with the chat', async () => {
    const { c, h, changes, play, jobs } = await run(false);
    const result = 'Working at a bakery with a cousin.';
    const relative = { ...sampleNotebook().people[1], next: { doing: result, afterHours: 2, since: 0 }, bonds: { debt: 'Owes Mira a new pen.' } };
    changes.push({ people: [relative] });
    await c.checkup('chat-1', 'You asked'); await c.waitForJobs();
    expect((await c.view('chat-1'))!.notebook?.people[1].next?.since).toBe(42);
    expect(await play('Bookshop', 19)).not.toContain(result);
    const earlier = h.messages.length;
    expect(await play('Bookshop', 21)).not.toContain(result);
    const late = (await c.view('chat-1'))!;
    expect(late.notebook!.people[1].doing).toBe(result);
    expect(JSON.stringify(late.tome)).not.toContain(result);
    await c.checkup('chat-1', 'You asked'); await c.waitForJobs();
    expect(jobs.at(-1).input.notebook.people[1].doing).toBe(result);
    h.add('assistant', 'Cole waves.' + tracker('Day 1, 21:15', 'Bookshop').replace('Mira', 'Cole'));
    const note = await c.noteFor('chat-1');
    expect(note).toContain(result);
    expect(note).toContain('Owes Mira');
    h.messages.splice(earlier);
    const previous = (await c.view('chat-1'))!.notebook!.people[1];
    expect(previous.doing).not.toContain(result);
    expect(previous.next?.since).toBe(42);
    expect(h.decisionCalls).toHaveLength(0);
  });
  test('leisure, intimacy and quiet leave room, even on a winning roll. Goon can come and go independently', async () => {
    const { c, play, jobs, h } = await run(true, true);
    expect(jobs[0].system).toContain('explicit intimacy');
    await c.setHappenings('chat-1', false);
    expect(await play('Bookshop', 19, 'engaged')).not.toContain(first);
    expect(h.decisionCalls.at(-1).questions.focus).toBeDefined();
    expect(await play('Bookshop', 19, 'free', true)).not.toContain(first);
    await c.setHappenings('chat-1', true);
    await c.setPace('chat-1', 'quiet');
    expect(await play('Bookshop', 19)).not.toContain(first);
    await c.setPace('chat-1', 'auto');
    for (let i = 0; i < 10; i++) expect(await play('Bookshop', 19, 'engaged')).not.toContain(dogs().notice);
    expect(await play('Bookshop', 19)).toContain(first);
    const next = await play('Bookshop', 19);
    expect(next).toContain(dogs().notice);
    expect(next).toContain('explicit intimacy');
    await c.setGoon('chat-1', false);
    expect(await c.noteFor('chat-1')).not.toContain('explicit intimacy');
    expect((await c.view('chat-1'))!.preferences.planner).toBe('sandbox');
  });
  test('a check-up remembers an intervention and a witnessed favor and keeps the world when switching', async () => {
    const { c, jobs, changes, play } = await run();
    const changed = 'The shop now lends the table to a local artist.';
    changes.push({ life: [{ id: 'corner', now: changed }], people: [{ id: 'mira', hint: 'She offers the player a discount for carrying those books.' }] });
    await c.checkup('chat-1', 'You asked'); await c.waitForJobs();
    expect(jobs[1].input.notebook.arc).toBeUndefined();
    expect(jobs[1].system).toContain('Update "life" by id');
    expect(jobs[1].input.notebook.life[0].now).toBe(first);
    const note = await play('Bookshop', 22);
    expect(note).toContain(changed);
    expect(note).toContain('discount');
    expect(note).not.toContain(later);
    await expect(c.push('chat-1', 'chapter')).rejects.toThrow('Sandbox');
    await expect(c.addMystery('chat-1')).rejects.toThrow('Story');
    await c.setGoon('chat-1', true);
    for (const planner of ['grimoire', 'preset', 'sandbox']) {
      await c.setPlanner('chat-1', planner);
      const v = (await c.view('chat-1'))!;
      expect(v.preferences.goon).toBe(true);
      expect(v.notebook!.life![0].now).toBe(changed);
      if (planner !== 'sandbox') expect(await c.noteFor('chat-1')).not.toContain(changed);
    }
    expect(jobs).toHaveLength(2);
  });
  test('local life still works with no decision connection', async () => {
    const { play, h, jobs } = await run(false);
    expect(jobs[0].input.newHappeningsNeeded).toBeUndefined();
    expect(await play('Bookshop', 19)).toContain(first);
    expect(await play('Bookshop', 19)).not.toContain(first);
    expect(await play('The ferry', 22)).not.toContain(later);
    expect(await play('Bookshop', 22)).toContain(later);
    expect(h.decisionCalls).toHaveLength(0);
  });
});

describe('optional detours from the diner', () => {
  const notice = 'The cook mentions a second ferry.';
  const pier = 'A launch waits at the east pier.';
  const market = 'A night market is opening across the channel.';
  const change = 'The vendors have opened a shared stall.';
  const street = 'A busker is tuning a violin.';
  const miss = { place: 'market', afterHours: 2, result: change };
  const diner = (over: Partial<Happening> = {}) => dogs({ id: 'diner', where: 'Diner', notice,
    behind: 'PRIVATE_CAUSE', again: '', trail: [pier, market], size: 'small', miss, ...over });
  const pool = [diner(), loaf({ id: 'street', where: 'Street', notice: street }), dogs({ id: 'reef', where: 'Underwater' })];

  async function start(items = pool) {
    let focus = 'free', engagement = 'ignored', visible = false, found = false, fits = true;
    const h = host(({ questions }) => result(Object.fromEntries(Object.keys(questions).map(k => [k,
      k === 'focus' ? choice(focus) : k === 'rhythm' ? choice('calm') : k === 'roadside_engage' ? choice(engagement) :
      noul((k === 'roadside_fits' ? fits : k === 'roadside_shown' ? visible : k === 'roadside_found' ? found :
        k.startsWith('self_') || k === 'roadside_still') ? .99 : .01)]))));
    for (let i = 0; i < 9; i++) {
      if (i) h.add('user', 'I listen.');
      h.add('assistant', 'Mira chats.' + tracker('Day 1, 12:00', 'Diner'));
    }
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 30, quick: { enabled: true } }, {});
    const jobs: string[] = [];
    const c = new NotebookController(h.api, undefined, () => {}, async messages => {
      jobs.push(messages[0].content as string);
      return JSON.stringify(jobs.length === 1 ? { notebook: { story: { question: 'Life in town' },
        life: [{ place: 'Market', id: 'market', now: 'The stalls are empty.' }],
        people: sampleNotebook().people.slice(0, 2), threads: [], happenings: items, clock: { day: 1, hour: 12 } }, tracker: recipe } : { changes: {}, tracker: null });
    });
    await c.create('chat-1', { planner: 'sandbox' }); await c.waitForJobs();
    const view = async () => (await c.view('chat-1'))!;
    const ask = async (text: string, dry = false) => {
      h.add('user', text);
      const sent: any = await c.intercept([{ role: 'user', content: text }, { role: 'user', content: 'Preset tail' }, { role: 'assistant', content: 'Prefill' }],
        { chatId: 'chat-1', generationType: 'normal', isDryRun: dry });
      expect(sent.messages.at(-1).content).toBe('Prefill');
      const note: string = sent.messages.at(-2).content;
      expect(note).not.toContain('PRIVATE_CAUSE');
      return note;
    };
    const answer = async (text: string, where = 'Diner', options: { hour?: number; focus?: string; engagement?: string; fits?: boolean; roll?: number } = {}) => {
      h.add('assistant', text + tracker('Day 1, ' + (options.hour ?? 12) + ':00', where));
      focus = options.focus ?? 'free'; engagement = options.engagement ?? 'ignored';
      visible = text.includes(notice); found = text.includes(pier); fits = options.fits ?? true;
      c.random = seq(options.roll ?? 0, .99);
      await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
      return (await view()).quickLog!.at(-1)!;
    };
    const show = async () => {
      await ask('I listen.');
      expect((await answer('Mira chats.')).road).toBe('offered');
      const sent = await ask('I look up.');
      expect(sent).toContain(notice);
      expect(sent).not.toContain(pier);
      expect(sent).not.toContain(change);
      const checked = await answer(notice);
      expect(checked.sentNotice).toBe(true);
      expect(checked.answers.roadside_shown).toBeGreaterThan(.7);
    };
    return { h, c, jobs, view, ask, answer, show };
  }

  test('the same winning roll picks the diner, asks about one candidate and leaves a good conversation alone', async () => {
    const { h, ask, answer, jobs } = await start();
    await ask('I listen.');
    const check = await answer('Mira chats.', 'Diner', { focus: 'engaged' });
    expect(check.road).toBe('protected');
    expect(h.decisionCalls[0].questions.roadside_fits.instructions).toContain(notice);
    expect(JSON.stringify(h.decisionCalls[0])).not.toContain(change);
    expect(JSON.stringify(h.decisionCalls[0])).not.toContain(street);
    expect(await ask('I keep talking.')).not.toContain(notice);
    expect(jobs[0]).toContain('a distinct person, place or activity');
    expect(jobs[0]).toContain('"miss"');
    expect(jobs).toHaveLength(1);
    expect(h.decisionCalls).toHaveLength(1);
  });
  test('leaving for an unrelated street suppresses the old room. A verified arrival can have its own offer', async () => {
    const { ask, answer, h } = await start();
    await ask('I listen.');
    expect((await answer('Mira chats.', 'Diner', { roll: .8 })).road).toBe('roll');
    expect(await ask('I leave the diner.')).not.toContain(notice);
    expect((await answer('The pavement is dry.', 'Street')).road).toBe('offered');
    expect(h.decisionCalls[1].questions.roadside_fits.instructions).toContain(street);
    expect(await ask('I look around.')).toContain(street);
  });
  for (const action of ['I walk to the east pier.', 'I follow the lead.']) test(action + ' The first find is in this reply, then the next one.', async () => {
    const { ask, answer, show, view, jobs, h } = await start();
    await show();
    const sent = await ask(action);
    expect(sent).toContain(pier);
    expect(sent).not.toContain(market);
    await answer(pier, 'East pier', { focus: 'following', engagement: 'followed' });
    expect(await ask('I continue.')).toContain(market);
    expect((await view()).notebook!.life![0].later).toBe('');
    expect(jobs).toHaveLength(1);
    expect(h.decisionCalls).toHaveLength(3);
  });
  test('a refusal wins even when the player still goes to the same destination', async () => {
    const { show, ask } = await start();
    await show();
    const sent = await ask('"No thanks." I walk to the east pier.');
    expect(sent).not.toContain(pier);
    expect(sent).not.toContain(notice);
  });
  test('a refusal leaves the opportunity behind. Only the local consequence appears after time passes', async () => {
    const { ask, answer, show, view, jobs, h, c } = await start();
    await show();
    const at = h.messages.length;
    expect(await ask('I leave the diner.')).not.toContain(pier);
    const pass = await answer('A gull flies by.', 'Street');
    expect(pass.road).toBe('passed');
    const v = await view();
    expect(v.notebook!.life![0]).toMatchObject({ later: change, since: 36 });
    expect(v.notebook!.happenings![0].status).toBe('done');
    expect(JSON.stringify([v.tome, v.quickLog])).not.toContain(change);
    expect(await ask('I wait.')).not.toContain(change);
    await answer('The sun sets.', 'Street', { hour: 17 });
    expect(await ask('I look around.')).not.toContain(change);
    await answer('The market comes into view.', 'Market', { hour: 18 });
    expect(await ask('I look around.')).toContain(change);
    expect(h.decisionCalls).toHaveLength(5);
    expect(jobs).toHaveLength(1);
    h.messages.splice(at);
    expect((await view()).notebook!.life![0].later).toBe('');
    expect(await c.noteFor('chat-1')).not.toContain(change);
  });
  test('an absent regular can act on a missed chance without summoning the player', async () => {
    const { show, ask, answer, view, c } = await start([diner({ miss: { person: 'cole', afterHours: 2, result: change } })]);
    await show();
    await ask('No thanks.');
    await answer('Mira shrugs.');
    expect((await view()).notebook!.people[1].next?.doing).toBe(change);
    expect(await ask('I keep chatting.')).not.toContain(change);
    await answer('Mira nods.', 'Diner', { hour: 16, focus: 'engaged' });
    expect((await view()).notebook!.people[1].doing).toBe(change);
    expect(await c.noteFor('chat-1')).not.toContain(change);
  });
  test('a withheld notice, a failed fit or a dry run never counts as delivery or a missed chance', async () => {
    const { ask, answer, view } = await start();
    await ask('I listen.');
    expect((await answer('Mira chats.', 'Diner', { fits: false })).road).toBe('mismatch');
    await ask('I look up.');
    await answer('Mira waves.');
    expect(await ask('I leave the diner.')).not.toContain(notice);
    expect((await answer('A gull flies by.', 'Street')).sentNotice).toBe(false);
    expect((await view()).notebook!.life![0].later).toBe('');
    const other = await start();
    await other.ask('I wait.');
    await other.answer('Mira chats.');
    await other.ask('I listen.', true);
    expect((await other.answer('A gull flies by.')).sentNotice).toBeUndefined();
  });
});
