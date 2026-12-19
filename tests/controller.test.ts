import { describe, expect, test } from 'bun:test';
import type { SpindleAPI } from 'lumiverse-spindle-types';
import { QUIET_EVERY, NotebookController } from '../src/controller';
import { ModelError, type Message } from '../src/model';
import { fakeEmbed, MYSTERY_ANSWER, rawMystery, sampleNotebook } from './fixtures';

const tracker = (time: string, place: string) => `\n<status>\nTime: ${time}\nLocation: ${place}\nPresent: Mira\n</status>`;
const recipe = { fields: [
  { name: 'datetime', type: 'datetime', source: { kind: 'line', label: 'Time', region: { kind: 'tag', tag: 'status' } } },
  { name: 'location', type: 'text', source: { kind: 'line', label: 'Location', region: { kind: 'tag', tag: 'status' } } },
  { name: 'present', type: 'list', source: { kind: 'line', label: 'Present', region: { kind: 'tag', tag: 'status' } } },
], note: 'status block' };

function host(options: { group?: boolean; granted?: string[]; decide?: (input: any) => unknown; noDecisionsHost?: boolean } = {}) {
  const storage = new Map<string, unknown>();
  const messages: any[] = [];
  let index = 0;
  const add = (role: 'user' | 'assistant', content: string) => { const m = { id: `m${index}`, role, content, index_in_chat: index++, swipe_id: 0, swipes: [content], metadata: {} }; messages.push(m); return m; };
  const granted = options.granted ?? ['generation', 'interceptor', 'chats', 'chat_mutation', 'characters', 'personas', 'world_books', 'decisions'];
  const decisionCalls: any[] = [];
  const api = {
    permissions: { has: (p: string) => granted.includes(p), getGranted: async () => [...granted] },
    userStorage: {
      getJson: async (key: string, o: any) => structuredClone(storage.has(key) ? storage.get(key) : o?.fallback),
      setJson: async (key: string, value: unknown) => { storage.set(key, structuredClone(value)); },
      list: async (prefix = '') => [...storage.keys()].filter(k => k.startsWith(prefix)),
    },
    chats: { get: async (id: string) => id === 'chat-1' || id === 'chat-2' ? { id, name: 'Low Water', character_id: 'card', metadata: options.group ? { group: true } : {}, updated_at: id === 'chat-1' ? 1_700_000_000 : 1_600_000_000 } : null },
    characters: { get: async () => ({ id: 'card', name: 'Mira', description: 'A ferry keeper in Low Water.', personality: 'Dry.', scenario: 'A stranger arrives.', first_mes: 'The ferry bell rings.', world_book_ids: ['book'] }) },
    personas: { getActive: async () => ({ id: 'p', name: 'Traveler', description: 'A tired traveler with a ring.' }) },
    world_books: { entries: { list: async () => ({ data: [{ comment: 'Low Water', content: 'A river town.', constant: true }], total: 1 }) } },
    // Like Lumiverse: reading messages needs chat_mutation.
    chat: { getMessages: async () => { if (!granted.includes('chat_mutation')) throw new Error('PERMISSION_DENIED: chat_mutation — Chat mutation permission not granted'); return structuredClone(messages); } },
    variables: { chat: { list: async () => ({}) } },
    connections: { list: async () => [{ id: 'model', name: 'Model', model: 'test', provider: 'test' }] },
    host: { descriptorVersion: 1, lumiverseVersion: 'test', capabilities: options.noDecisionsHost ? {} : { 'decisions-v1': 1 }, extensionInstallationId: 'x' },
    decisions: {
      listConnections: async () => [{ id: 'jev', name: 'Jev', provider: 'typesafe', model: '~typesafe/jev-latest', is_default: true }],
      evaluate: async (input: any) => { decisionCalls.push(input); const out = options.decide?.(input); if (out instanceof Error) throw out; return out; },
    },
  } as unknown as SpindleAPI;
  return { api, storage, messages, add, decisionCalls };
}
/** A scripted model: creation and check-up answers come from the given functions. */
function model(answers: { create?: (input: any) => unknown; checkup?: (input: any) => unknown; digest?: (input: any) => unknown; talk?: (input: any) => unknown; mystery?: (input: any) => unknown; look?: (input: any) => unknown; stage?: (input: any) => unknown }) {
  const calls: Array<{ task: string; input: any; messages: Message[] }> = [];
  let hold: Promise<void> | null = null;
  const ask = async (messages: Message[]) => {
    const input = JSON.parse(messages[1].content);
    calls.push({ task: input.task, input, messages });
    if (hold) await hold;
    const answer = input.task === 'grimoire-create-v1' ? answers.create?.(input) : input.task === 'grimoire-digest-v1' ? answers.digest?.(input) : input.task === 'grimoire-talk-v1' ? answers.talk?.(input) : input.task === 'grimoire-mystery-first-v1' ? answers.mystery?.(input) : input.task === 'grimoire-look-v1' ? await answers.look?.(input) : input.task === 'grimoire-stage-v1' ? answers.stage?.(input) : answers.checkup?.(input);
    return typeof answer === 'string' ? answer : JSON.stringify(answer);
  };
  return { ask, calls, pause() { let release!: () => void; hold = new Promise(r => { release = () => { hold = null; r(); }; }); return release; } };
}
const created = () => ({ notebook: sampleNotebook(), tracker: recipe });
async function ready(h = host(), m = model({ create: created, checkup: input => ({ notebook: { ...input.notebook, summary: 'Notebook updated after the ferry.' }, tracker: null }) })) {
  h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
  h.add('user', 'I step aboard.');
  h.add('assistant', `Mira takes your coin.${tracker('Day 1, 18:20', 'The ferry')}`);
  await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 3 }, {});
  const c = new NotebookController(h.api, undefined, () => {}, m.ask);
  await c.create('chat-1', { tone: 'balanced', twist: false });
  await c.waitForJobs();
  return { h, m, c };
}

describe('writing a notebook', () => {
  test('reads the card, persona, lore, chat, and tracker, then turns on', async () => {
    const { h, m, c } = await ready();
    const sent = m.calls[0].input;
    expect(sent.character).toMatchObject({ name: 'Mira', scenario: 'A stranger arrives.', firstMessage: 'The ferry bell rings.' });
    expect(sent.persona).toEqual({ name: 'Traveler', description: 'A tired traveler with a ring.' });
    expect(sent.lore).toEqual({ rules: ['Low Water: A river town.'], entries: [], index: [], more: 0 });
    expect(sent.chat).toHaveLength(3);
    expect(sent.replies).toHaveLength(2);
    expect(m.calls[0].messages[0].content).toContain('Do not plan a twist');
    // Pacing follows the chosen length, and threads are staggered.
    expect(m.calls[0].messages[0].content).toContain('The story is open-ended');
    expect(m.calls[0].messages[0].content).not.toContain('Story length');
    const view = (await c.view('chat-1'))!;
    expect(view).toMatchObject({ enabled: true, hasNotebook: true, behind: false, needsCheck: '', job: { status: 'complete' } });
    expect(view.checks.map(x => x.status)).toEqual(['verified', 'verified', 'verified']);
    // The tracker owns the clock it verifiably supplies.
    expect(view.clockText).toBe('Day 1, 18:20');
    expect(view.sources).toEqual({ day: 'tracker', hour: 'tracker', exact: true });
    expect((h.storage.get('chats/chat-1.json') as any).versions).toHaveLength(1);
  });
  test('a failed or invalid reply leaves no notebook and says why', async () => {
    const h = host(); h.add('assistant', 'Hello.');
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model' }, {});
    const m = model({ create: () => ({ notebook: 'nope', tracker: null }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    expect(m.calls).toHaveLength(2);
    const view = (await c.view('chat-1'))!;
    expect(view.hasNotebook).toBe(false);
    expect(view.job).toMatchObject({ status: 'failed', label: 'The notebook could not be written' });
    // The panel never names threads or people from a failed check; the model gets the details to fix its reply.
    // The panel's reason names only the field, never threads or people; the model gets the same reason to fix its reply.
    expect(view.job!.error).toBe('The model’s reply did not pass Grimoire’s checks, so nothing was changed. Details: story.question is required.');
    expect(m.calls[1].messages.at(-1)!.content).toContain('story.question is required');
  });
  test('a long chat is read from the beginning, part by part, before the notebook is written', async () => {
    const h = host();
    for (let i = 0; i < 120; i++) h.add(i % 2 ? 'user' : 'assistant', `Turn ${i}. ${'The river runs on. '.repeat(80)}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model' }, {});
    const labels: string[] = [];
    const m = model({ create: created, digest: input => ({ record: `${input.record} Part ${input.part} read.`.trim() }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    const before = (await c.view('chat-1'))!;
    expect(before.earlierParts).toBeGreaterThan(1);
    const release = m.pause();
    await c.create('chat-1', {});
    for (let i = 0; i < 30 && !labels.length; i++) { await new Promise(r => setTimeout(r, 1)); const label = (await c.view('chat-1'))!.job!.label; if (label.startsWith('Reading')) labels.push(label); }
    release(); await c.waitForJobs();
    expect(labels[0]).toBe(`Reading the story so far (1 of ${before.earlierParts})`);
    const digests = m.calls.filter(x => x.task === 'grimoire-digest-v1');
    expect(digests).toHaveLength(before.earlierParts);
    // The first part starts at the first message; each part carries the record so far.
    expect(digests[0].input.chat[0].content).toStartWith('Turn 0.');
    expect(digests[1].input.record).toBe('Part 1 read.');
    const create = m.calls.find(x => x.task === 'grimoire-create-v1')!.input;
    expect(create.storySoFar).toContain(`Part ${before.earlierParts} read.`);
    expect(create.chat.at(-1).content).toStartWith('Turn 119.');
    // Together the parts and the recent messages cover every turn exactly once.
    const seen = [...digests.flatMap(d => d.input.chat), ...create.chat].map((t: any) => Number(/^Turn (\d+)/.exec(t.content)![1]));
    expect(seen).toEqual(Array.from({ length: 120 }, (_, i) => i));
    expect((await c.view('chat-1'))!).toMatchObject({ hasNotebook: true, job: { status: 'complete' }, earlierParts: 0 });
  });
  test('a short chat needs no extra reading', async () => {
    const { m, c } = await ready();
    expect(m.calls.filter(x => x.task === 'grimoire-digest-v1')).toHaveLength(0);
    expect(m.calls[0].input.storySoFar).toBe('');
    expect((await c.view('chat-1'))!.earlierParts).toBe(0);
  });
  test('without chat_mutation it explains what to grant before any model request', async () => {
    const h = host({ granted: ['generation', 'interceptor', 'chats', 'characters'] });
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model' }, {});
    const m = model({ create: created });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await expect(c.create('chat-1', {})).rejects.toThrow('Grant chat_mutation');
    expect(m.calls).toHaveLength(0);
    expect((await c.snapshot('chat-1')).notice).toContain('chat_mutation');
  });
  test('group chats are not supported yet', async () => {
    const h = host({ group: true });
    const c = new NotebookController(h.api, undefined, () => {}, model({}).ask);
    await expect(c.create('chat-1', {})).rejects.toThrow('Group chats');
  });
});

describe('the note in the prompt', () => {
  test('is added before a trailing prefill, labeled for Prompt Breakdown', async () => {
    const { c } = await ready();
    const prompt = [{ role: 'system' as const, content: 'Preset' }, { role: 'user' as const, content: 'I wave.' }, { role: 'assistant' as const, content: 'Prefill:' }];
    const result = await c.intercept(prompt, { chatId: 'chat-1', generationType: 'normal' }) as any;
    expect(result.messages).toHaveLength(4);
    expect(result.messages[2].role).toBe('system');
    expect(result.messages[2].content).toContain('Story time: Day 1, 18:20');
    expect(result.messages[3].content).toBe('Prefill:');
    expect(result.breakdown).toEqual([{ messageIndex: 2, name: 'Grimoire' }]);
    expect(await c.intercept(prompt, { chatId: 'chat-1', generationType: 'continue' })).toBe(prompt);
    expect(await c.intercept(prompt, { chatId: 'chat-1', generationType: 'impersonate' })).toBe(prompt);
  });
  test('the clock and pace macros read the live story', async () => {
    const { c } = await ready();
    expect(await c.macro('clock', 'chat-1')).toBe('Day 1, 18:20');
    expect(await c.macro('pace', 'chat-1')).toContain('Pace: steady');
  });
  test('turning it off removes the note', async () => {
    const { c } = await ready();
    await c.setEnabled('chat-1', false);
    const prompt = [{ role: 'user' as const, content: 'Hi' }];
    expect(await c.intercept(prompt, { chatId: 'chat-1', generationType: 'normal' })).toBe(prompt);
    expect(await c.macro('clock', 'chat-1')).toBe('');
  });
  test('pace changes the note at once, with no model call', async () => {
    const { m, c } = await ready();
    await c.setPace('chat-1', 'quiet');
    const result = await c.intercept([{ role: 'user', content: 'Hi' }], { chatId: 'chat-1', generationType: 'normal' }) as any;
    expect(result.messages[1].content).toContain('Pace: quiet');
    expect(m.calls).toHaveLength(1);
    await expect(c.setPace('chat-1', 'pause')).rejects.toThrow('auto, quiet, or fast');
  });
});

describe('check-ups', () => {
  test('an answer that lists only what changed updates just that, and keeps the rest', async () => {
    const calmer = () => { const n: any = sampleNotebook(); n.arc.main = 'stolen-ring'; n.threads[1].steps[0].status = 'shown'; return { notebook: n, tracker: recipe }; };
    const { h, c } = await ready(host(), model({ create: calmer, checkup: () => ({ changes: { summary: 'Only this changed.', recap: 'You crossed on the ferry.', taste: ['takes the slow road'] }, tracker: null }) }));
    for (const line of ['The far bank.', 'Rain.', 'Night falls.']) { h.add('user', 'On.'); h.add('assistant', `${line}${tracker('Day 1, 19:00', 'The ferry')}`); }
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.recap).toBe('You crossed on the ferry.');
    expect(view.notebook!.taste).toEqual(['takes the slow road']);
    expect(view.notebook!.people).toHaveLength(5);
    expect(view.notebook!.threads).toHaveLength(2);
  });
  test('run after enough replies, and the update becomes the new version', async () => {
    // The storm has already blown through; the ring is the main storyline, so nothing urgent asks for an early check-up.
    const calmer = () => { const n: any = sampleNotebook(); n.arc.main = 'stolen-ring'; n.threads[1].steps[0].status = 'shown'; return { notebook: n, tracker: recipe }; };
    const { h, m, c } = await ready(host(), model({ create: calmer, checkup: input => ({ notebook: { ...input.notebook, summary: 'Notebook updated after the ferry.' }, tracker: null }) }));
    h.add('user', 'We cross.');
    h.add('assistant', `The far bank.${tracker('Day 1, 19:00', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1')).toHaveLength(0);
    h.add('user', 'I wait.'); h.add('assistant', `Rain.${tracker('Day 1, 19:30', 'The ferry')}`);
    h.add('user', 'I sit.'); h.add('assistant', `Night falls.${tracker('Day 1, 20:00', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const checkups = m.calls.filter(x => x.task === 'grimoire-checkup-v1');
    expect(checkups).toHaveLength(1);
    expect(checkups[0].input.reason).toBe('3 replies since the last update');
    // Without the quick check, happenings never come in, so check-ups don't write them.
    expect(checkups[0].input.preferences).toEqual({ tone: 'balanced', twist: false, shape: 'auto', lockShape: false, size: 'auto', happenings: false });
    expect(checkups[0].messages[0].content).toContain('open the next arc');
    expect(checkups[0].input.clockOwner).toEqual({ day: 'tracker', hour: 'tracker' });
    expect(checkups[0].input.trackerText).toContain('Location: The ferry');
    const view = (await c.view('chat-1'))!;
    // What shows outside the spoiler fold is made by code, never copied from the model.
    expect(view.summary).toBe('Last update: 3 replies since the last update');
    expect(view.job!.label).toBe('Notebook updated');
    expect(view.notebook!.summary).toBe('Notebook updated after the ferry.');
    expect(view.repliesSinceCheck).toBe(0);
    expect((h.storage.get('chats/chat-1.json') as any).versions).toHaveLength(2);
  });
  test('a scene change or a time jump starts one early', async () => {
    const { h, m, c } = await ready();
    h.add('user', 'Onward.'); h.add('assistant', `Docks.${tracker('Day 1, 18:40', 'The ferry')}`);
    h.add('user', 'To the inn.'); h.add('assistant', `The inn.${tracker('Day 1, 19:00', 'The Drowned Lantern')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(m.calls.at(-1)!.input.reason).toBe('The scene moved');
    h.add('user', 'I sleep.'); h.add('assistant', `Morning.${tracker('Day 2, 08:00', 'The Drowned Lantern')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(m.calls.at(-1)!.input.reason).toBe('Time moved on');
  });
  test('a check-up that drops a thread or un-happens a step gets them put back, in one request', async () => {
    const { m, c } = await ready(undefined, model({ create: created, checkup: input => {
      const n = structuredClone(input.notebook); n.threads = n.threads.slice(1); n.people = n.people.slice(1); return { notebook: n, tracker: null };
    } }));
    await c.checkup('chat-1', 'You asked for a check-up'); await c.waitForJobs();
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1').length).toBe(1);
    const view = (await c.view('chat-1'))!;
    expect(view.job).toMatchObject({ status: 'complete' });
    expect(view.notebook!.threads.map(t => t.id).sort()).toEqual(['stolen-ring', 'storm']);
    expect(view.notebook!.people.map(p => p.id)).toContain('mira');
  });
  test('model slips are tidied instead of rejected', async () => {
    const sloppy = () => {
      const n: any = sampleNotebook();
      n.people[1].id = 'Cole_The Barbarian'; n.threads[0].people = ['Oswin', 'Cole_The Barbarian'];
      n.threads[0].speed = 'medium'; n.threads[0].steps[1].afterHours = '24 hours'; n.threads[1].id = 'storm'; n.threads[1].status = 'active';
      n.people[0].wants = 'x '.repeat(500); n.people[0].hint = 'dry<br>humor {{char}}';
      n.events = Array.from({ length: 70 }, (_, i) => `Event ${i}`); n.clock = { day: '3', hour: 25, label: '' };
      return { notebook: n, tracker: null };
    };
    const { m, c } = await ready(undefined, model({ create: sloppy }));
    expect(m.calls).toHaveLength(1);
    const nb = (await c.view('chat-1'))!.notebook!;
    expect(nb.people[1].id).toBe('cole-the-barbarian');
    expect(nb.threads[0]).toMatchObject({ speed: 'steady', people: ['harbor-master', 'cole-the-barbarian'] });
    expect(nb.threads[0].steps[1].afterHours).toBe(24);
    expect(nb.threads[1].status).toBe('open');
    expect(nb.people[0].wants.length).toBeLessThanOrEqual(600);
    expect(nb.people[0].hint).toBe('dry humor');
    expect(nb.events).toHaveLength(40);
    expect(nb.events[0]).toStartWith('Earlier: Event 0; Event 1');
    expect(nb.events.at(-1)).toBe('Event 69');
  });
  test('a result is thrown away if the chat it read changed meanwhile', async () => {
    const m = model({ create: created, checkup: input => ({ notebook: { ...input.notebook, summary: 'Stale.' }, tracker: null }) });
    const { h, c } = await ready(undefined, m);
    const release = m.pause();
    await c.checkup('chat-1', 'You asked for a check-up');
    h.messages[2].content = 'Mira refuses your coin.';
    release(); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.job).toMatchObject({ status: 'failed', label: 'Skipped: the chat changed during the check-up' });
    expect(view.summary).not.toBe('Stale.');
    expect(view.needsCheck).toBeTruthy();
  });
  test('the clock never runs backwards where Grimoire keeps it, and the tracker wins where it owns it', async () => {
    const backwards = (input: any) => ({ notebook: { ...input.notebook, clock: { day: 0, hour: 1, label: '' } }, tracker: null });
    const tracked = await ready(undefined, model({ create: created, checkup: backwards }));
    await tracked.c.checkup('chat-1', 'test'); await tracked.c.waitForJobs();
    expect((await tracked.c.view('chat-1'))!).toMatchObject({ clockText: 'Day 1, 18:20', job: { status: 'complete' } });
    const h = host(); h.add('assistant', 'The ferry bell rings.');
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model' }, {});
    const c = new NotebookController(h.api, undefined, () => {}, model({ create: () => ({ notebook: sampleNotebook(), tracker: null }), checkup: backwards }).ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    await c.checkup('chat-1', 'test'); await c.waitForJobs();
    // A clock that went back keeps the time from before the check-up.
    expect((await c.view('chat-1'))!).toMatchObject({ clockText: 'Day 1, 18:00', job: { status: 'complete' } });
  });
  test('time cannot be skipped while an update is running', async () => {
    const m = model({ create: created, checkup: input => ({ notebook: input.notebook, tracker: null }) });
    const { c } = await ready(undefined, m);
    const release = m.pause();
    await c.checkup('chat-1', 'test');
    await expect(c.skipTime('chat-1', 1, 'days')).rejects.toThrow('Wait for the current update');
    release(); await c.waitForJobs();
  });
});

describe('presets that show their tracker only after the first replies', () => {
  const header = (time: string, place: string) => `<scene_header location="${place}" time="${time}" />\n\n`;
  const headerRecipe = { fields: [
    { name: 'time', type: 'time', source: { kind: 'attribute', tag: 'scene_header', attribute: 'time' } },
    { name: 'location', type: 'text', source: { kind: 'attribute', tag: 'scene_header', attribute: 'location' } },
  ], note: 'scene header attributes' };
  test('a header-style tracker is found in code after the first reply, with no model request', async () => {
    const h = host(); h.add('assistant', 'The ferry bell rings.');
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 8 }, {});
    const m = model({ create: () => ({ notebook: sampleNotebook(), tracker: { fields: [], note: 'none yet' } }), checkup: input => ({ notebook: input.notebook, tracker: null }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    h.add('user', 'I wait.'); h.add('assistant', `${header('7:15 PM', 'The ferry')}<div style="color:red"><style>.x{}</style>Mira coils the rope.</div>`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1')).toHaveLength(0);
    const view = (await c.view('chat-1'))!;
    expect(view.checks.map(x => [x.name, x.status])).toEqual([['time', 'verified'], ['location', 'verified']]);
    expect(view.sources!.hour).toBe('tracker');
  });
  test('a tracker field the model missed is filled in from the replies, without replacing the model\'s', async () => {
    const h = host(); h.add('assistant', 'The ferry bell rings.');
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 8 }, {});
    const partial = { fields: [{ name: 'time', type: 'time', source: { kind: 'attribute', tag: 'scene_header', attribute: 'time' } }], note: 'time only' };
    const m = model({ create: () => ({ notebook: sampleNotebook(), tracker: partial }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    h.add('user', 'I wait.'); h.add('assistant', `${header('7:15 PM', 'The ferry')}<date>\nDay: Day 2\n</date>`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.checks.map(x => [x.name, x.status])).toEqual([['time', 'verified'], ['date', 'verified'], ['location', 'verified']]);
    expect(view.sources).toMatchObject({ day: 'tracker', hour: 'tracker' });
  });
  test('switching presets: once the old tracker stops reading, a new common layout replaces it for free', async () => {
    const { h, m, c } = await ready();
    expect((await c.view('chat-1'))!.checks.every(x => x.status === 'verified')).toBe(true);
    const fresh = (t: string) => `New preset prose.\n\n**Time:** ${t}\n**Location:** The north bank`;
    for (const t of ['7:00 PM', '7:10 PM', '7:20 PM']) { h.add('user', 'Onward.'); h.add('assistant', fresh(t)); }
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.checks.find(x => x.name === 'location')).toMatchObject({ status: 'verified', value: 'The north bank' });
    expect(view.checks.find(x => x.name === 'time')).toMatchObject({ status: 'verified', value: '7:20 PM' });
    expect(view.clockText).toBe('7:20 PM');
    expect(view.clock!.hour).toBeCloseTo(19.33);
    expect(view.sources).toMatchObject({ hour: 'tracker' });
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1').length).toBeLessThanOrEqual(1);
  });
  test('a layout only a model can describe gets one look, with the raw replies but not the greeting', async () => {
    const fence = (time: string) => `Mira coils the rope.\n\n\`\`\`status\n{"when": "${time}", "where": "The ferry"}\n\`\`\``;
    const jsonRecipe = { fields: [{ name: 'time', type: 'time', source: { kind: 'json', path: 'when', region: { kind: 'fence', lang: 'status' } } }], note: 'json block' };
    const h = host(); h.add('assistant', 'The ferry bell rings.');
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 8 }, {});
    const m = model({ create: () => ({ notebook: sampleNotebook(), tracker: { fields: [], note: 'none yet' } }),
      checkup: input => ({ notebook: input.notebook, tracker: input.replies.length ? jsonRecipe : null }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    h.add('user', 'I wait.'); h.add('assistant', `<div style="color:red"><style>.x{}</style>${fence('7:15 PM')}</div>`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const checkups = m.calls.filter(x => x.task === 'grimoire-checkup-v1');
    expect(checkups).toHaveLength(1);
    expect(checkups[0].input.reason).toBe('Looking for your preset’s tracker');
    expect(checkups[0].input.replies).toHaveLength(1);
    expect(checkups[0].input.replies[0]).toContain('"when": "7:15 PM"');
    expect(checkups[0].messages[0].content).toContain('The opening message is left out');
    // The chat itself is sent as words: the styling goes.
    expect(checkups[0].input.chat.at(-1).content).not.toContain('style');
    const view = (await c.view('chat-1'))!;
    expect(view.checks.map(x => x.status)).toEqual(['verified']);
    expect(view.sources!.hour).toBe('tracker');
    // It looks only once on its own; later replies wait for the usual reasons.
    h.add('user', 'I wait more.'); h.add('assistant', fence('7:30 PM'));
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1')).toHaveLength(1);
  });
  test('an urgent development that was offered gets a check-up two replies later', async () => {
    const h = host(); h.add('assistant', 'The ferry bell rings.');
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 8 }, {});
    const urgent = () => { const n: any = sampleNotebook(); n.threads[1].steps[0].afterHours = 0; return { notebook: n, tracker: headerRecipe }; };
    const m = model({ create: urgent, checkup: input => ({ notebook: input.notebook, tracker: null }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    h.add('user', 'I look at the sky.'); h.add('assistant', `${header('6:00 PM', 'The ferry')}Wind.`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1')).toHaveLength(0);
    h.add('user', 'I hurry.'); h.add('assistant', `${header('6:05 PM', 'The ferry')}Shutters bang.`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1').map(x => x.input.reason)).toEqual(['Checking on an urgent development']);
    // Still not shown after that look: no repeat every two replies.
    for (const line of ['I wait.', 'I wait again.']) { h.add('user', line); h.add('assistant', `${header('6:10 PM', 'The ferry')}Still windy.`); await c.afterReply('chat-1', 'normal'); await c.waitForJobs(); }
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1')).toHaveLength(1);
  });
});

describe('the quick check', () => {
  const noul = (p: number) => ({ type: 'noul', noul: p });
  const answers = (over: Record<string, unknown> = {}) => (input: any) => ({ model: 'jev', answers: {
    ...Object.fromEntries(Object.keys(input.questions).map(k => [k, input.questions[k].type === 'noul' ? noul(k.startsWith('fits_') ? 0.9 : 0.1) : { type: 'choice', choice: 'rising', probabilities: { rising: 0.9 }, confidence: 0.9 }])), ...over } });
  // The storm thread's first step is due at once, so the note offers it.
  const urgentNotebook = () => { const n: any = sampleNotebook(); n.threads[1].steps[0].afterHours = 0; return { notebook: n, tracker: recipe }; };
  async function quickReady(decide: (input: any) => unknown, extra: Partial<Parameters<typeof host>[0]> = {}) {
    const h = host({ decide, ...extra });
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 8, quick: { enabled: true, connectionId: '', model: '' } }, {});
    const m = model({ create: urgentNotebook, checkup: input => ({ notebook: input.notebook, tracker: null }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    return { h, m, c };
  }
  test('a development the reply showed is marked, and the note stops offering it', async () => {
    const { h, m, c } = await quickReady(answers({ due_1: noul(0.93) }));
    expect(await c.noteFor('chat-1')).toContain('Shutters bang');
    h.add('user', 'I look at the sky.'); h.add('assistant', `<div style="color:red">Shutters bang all along the street.</div>${tracker('Day 1, 18:10', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const sent = h.decisionCalls[0];
    expect(Object.keys(sent.questions)).toEqual(['due_1', 'reach_1', 'detail_mentioned', 'fits_1', 'truth_1', 'story_shift', 'rushing', 'intimate', 'new_problem', 'easy_fix', 'rhythm', 'new_turn']);
    expect(sent.questions.due_1.instructions).toContain('Shutters bang');
    expect(sent.state.latestReply).toContain('Shutters bang all along the street.');
    expect(sent.state.latestReply).not.toContain('style');
    expect(sent.state.playerMessage).toBe('I look at the sky.');
    expect(sent.connection_id).toBeUndefined();
    const view = (await c.view('chat-1'))!;
    expect(view.notebook!.threads[1].steps[0].status).toBe('shown');
    expect(view.notebook!.rhythm).toBe('rising');
    expect(await c.noteFor('chat-1')).not.toContain('Shutters bang');
    // The answers are saved as numbers only, keyed by question.
    const log = view.quickLog.at(-1)!;
    expect(log).toMatchObject({ reply: 2, ok: true, marked: 1, checkup: false, shifted: false });
    expect(log.answers).toMatchObject({ due_1: 0.93, new_turn: 0.1, fits_1: 0.9, rhythm: { choice: 'rising', confidence: 0.9 } });
    expect(JSON.stringify(log)).not.toContain('Shutters');
    // A quick check is not a check-up: the reply count keeps counting, and no check-up ran.
    expect(view.repliesSinceCheck).toBe(1);
    expect(view.summary).toBe('Last update: Notebook written');
    expect(view.quick).toMatchObject({ ok: true, error: '' });
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1')).toHaveLength(0);
    // Regenerating that reply goes back to the notebook from before it.
    expect(await c.noteFor('chat-1', h.messages.at(-1).id)).toContain('Shutters bang');
  });
  test('a detail the narrator mentioned is marked planted, with the reply it happened in', async () => {
    const { h, c } = await quickReady(answers({ detail_mentioned: noul(0.91) }));
    expect(await c.noteFor('chat-1')).toContain('Oswin seals his letters with green wax');
    h.add('user', 'I watch Oswin.'); h.add('assistant', `Oswin presses green wax onto a letter.${tracker('Day 1, 18:05', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const seed = (await c.view('chat-1'))!.notebook!.seeds[0];
    expect(seed).toMatchObject({ status: 'planted', plantedAt: 2 });
    // Planted: it isn't offered again, and its meaning stays hidden for now.
    const note = await c.noteFor('chat-1');
    expect(note).not.toContain('green wax');
  });
  test('a change of direction holds old plans back and reworks the notebook without forgetting it', async () => {
    const { h, m, c } = await quickReady(answers({ story_shift: noul(0.92) }));
    const release = m.pause();
    h.add('user', 'I hot-wire a car and leave town.'); h.add('assistant', `The highway opens up ahead.${tracker('Day 1, 18:30', 'The coast road')}`);
    await c.afterReply('chat-1', 'normal');
    for (let i = 0; i < 20 && !m.calls.some(x => x.task === 'grimoire-checkup-v1'); i++) await new Promise(r => setTimeout(r, 1));
    // While the rework runs, the narrator follows the player and old plans wait.
    expect((await c.view('chat-1'))!.reworking).toBe(true);
    const note = await c.noteFor('chat-1');
    expect(note).toContain('The story has just changed direction');
    expect(note).not.toContain('Shutters bang');
    expect(note).not.toContain('green wax');
    const checkup = m.calls.find(x => x.task === 'grimoire-checkup-v1')!;
    expect(checkup.input).toMatchObject({ reason: 'The story changed direction', resync: true });
    expect(checkup.messages[0].content).toContain('Go through every open thread and decide how it applies now');
    expect(checkup.messages[0].content).toContain('Keep every breadcrumb');
    release(); await c.waitForJobs();
    const after = (await c.view('chat-1'))!;
    expect(after.reworking).toBe(false);
    expect(after.notebook!.seeds).toHaveLength(1);
    expect(await c.noteFor('chat-1')).not.toContain('The story has just changed direction');
  });
  test('a development that clearly no longer fits is held out of the note until a check-up decides', async () => {
    // Isolate a thread held for review from a step with an explicitly blocked opening.
    const { h, m, c } = await quickReady(answers({ fits_1: noul(0.05), reach_1: noul(0.5) }));
    h.add('user', 'I leave the ferry behind.'); h.add('assistant', `The road bends inland.${tracker('Day 1, 18:10', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    // Held out at once; the check-up that decides waits for a calm moment.
    expect(await c.noteFor('chat-1')).not.toContain('Shutters bang');
    expect(m.calls.some(x => x.task === 'grimoire-checkup-v1')).toBe(false);
    h.add('user', 'I walk on.'); h.add('assistant', `The road climbs.${tracker('Day 1, 18:20', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const release = m.pause();
    h.add('user', 'I walk on.'); h.add('assistant', `A farm comes into view.${tracker('Day 1, 18:30', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal');
    for (let i = 0; i < 20 && !m.calls.some(x => x.task === 'grimoire-checkup-v1'); i++) await new Promise(r => setTimeout(r, 1));
    expect(await c.noteFor('chat-1')).not.toContain('Shutters bang');
    const checkup = m.calls.find(x => x.task === 'grimoire-checkup-v1')!;
    expect(checkup.input.held).toEqual(['storm']);
    expect(checkup.input.resync).toBe(false);
    release(); await c.waitForJobs();
    expect(await c.noteFor('chat-1')).toContain('Shutters bang');
  });
  test('something new in the story starts a full check-up once the usual number of replies have passed, and only one', async () => {
    const { h, m, c } = await quickReady(answers({ new_turn: noul(0.88) }));
    const reasons = () => m.calls.filter(x => x.task === 'grimoire-checkup-v1').map(x => x.input.reason);
    for (let i = 0; i < 9; i++) {
      h.add('user', 'I follow.'); h.add('assistant', `Pell leads on, step ${i}.${tracker('Day 1, 18:00', 'The ferry')}`);
      await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
      expect(reasons()).toEqual(i < 7 ? [] : ['Something new happened in the story']);
    }
  });
  test('with the quick check working, a quiet stretch goes without check-ups until it has gone on a long while', async () => {
    const { h, m, c } = await quickReady(answers({}));
    const checkups = () => m.calls.filter(x => x.task === 'grimoire-checkup-v1');
    for (let i = 0; i < QUIET_EVERY; i++) {
      h.add('user', 'I wait.'); h.add('assistant', `Time passes, ${i}.${tracker('Day 1, 18:00', 'The ferry')}`);
      await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
      expect(checkups().length).toBe(i < QUIET_EVERY - 1 ? 0 : 1);
    }
    expect(checkups()[0].input.reason).toBe(`${QUIET_EVERY} replies since the last update`);
  });
  test('with the quick check working, a new scene waits for the usual number of replies instead of starting a check-up at once', async () => {
    const { h, m, c } = await quickReady(answers({}));
    const reasons = () => m.calls.filter(x => x.task === 'grimoire-checkup-v1').map(x => x.input.reason);
    for (let i = 0; i < 8; i++) {
      h.add('user', 'I walk.'); h.add('assistant', `The road goes on, ${i}.${tracker('Day 1, 18:00', i < 2 ? 'The ferry' : 'The orchard')}`);
      await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
      expect(reasons()).toEqual(i < 7 ? [] : ['The scene moved']);
    }
  });
  test('a check-up asks the connection for low reasoning while writing the notebook keeps the main setting', async () => {
    const h = host();
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    const m = model({ create: created, checkup: (input: any) => ({ notebook: input.notebook, tracker: null }) });
    const sent: any[] = [];
    (h.api as any).connections.get = async (id: string) => ({ id, provider: 'openrouter', model: 'some/model' });
    (h.api as any).generate = { raw: async (request: any) => { sent.push(request); return { content: await m.ask(request.messages) }; } };
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 2 }, {});
    const c = new NotebookController(h.api);
    await c.create('chat-1', {}); await c.waitForJobs();
    for (let i = 0; i < 2; i++) { h.add('user', 'I wait.'); h.add('assistant', `Time passes.${tracker('Day 1, 18:00', 'The ferry')}`); }
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const task = (r: any) => JSON.parse(r.messages.at(-1).content).task;
    expect(sent.find(r => task(r) === 'grimoire-create-v1').reasoning).toBeUndefined();
    expect(sent.find(r => task(r) === 'grimoire-checkup-v1').reasoning).toMatchObject({ effort: 'low' });
  });
  test('routine check-ups go to the cheaper connection; big moments and every fifth one go to the main connection', async () => {
    const h = host();
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    const m = model({ create: created, checkup: (input: any) => ({ notebook: input.notebook, tracker: null }) });
    const sent: any[] = [];
    (h.api as any).connections.get = async (id: string) => ({ id, provider: 'openrouter', model: id === 'cheap' ? 'small/model' : 'big/model' });
    (h.api as any).generate = { raw: async (request: any) => { sent.push(request); return { content: await m.ask(request.messages) }; } };
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', checkupConnectionId: 'cheap', every: 50 }, {});
    const c = new NotebookController(h.api);
    await c.create('chat-1', {}); await c.waitForJobs();
    const reasons = ['3 replies since the last update', 'The scene moved', 'A secret came out', '3 replies since the last update', '3 replies since the last update'];
    for (const reason of reasons) { h.add('user', 'I wait.'); h.add('assistant', `Time passes.${tracker('Day 1, 18:00', 'The ferry')}`); await c.checkup('chat-1', reason); await c.waitForJobs(); }
    const checkups = sent.filter(r => JSON.parse(r.messages.at(-1).content).task === 'grimoire-checkup-v1');
    expect(checkups.map(r => r.connection_id)).toEqual(['cheap', 'cheap', 'model', 'cheap', 'model']);
    expect(checkups[4].messages[0].content).toContain('This update is also a full review');
    expect(checkups[0].messages[0].content).not.toContain('This update is also a full review');
    expect(sent.find(r => JSON.parse(r.messages.at(-1).content).task === 'grimoire-create-v1').connection_id).toBe('model');
  });
  test('routine check-ups can use another model on the same connection, while the backup keeps its own', async () => {
    const h = host();
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    const m = model({ create: created, checkup: (input: any) => ({ notebook: input.notebook, tracker: null }) });
    const sent: any[] = [];
    (h.api as any).connections.get = async (id: string) => ({ id, provider: 'openrouter', model: 'big/model' });
    (h.api as any).generate = { raw: async (request: any) => { sent.push(request); return { content: await m.ask(request.messages) }; } };
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', checkupModel: 'small/model', every: 50 }, {});
    const c = new NotebookController(h.api);
    await c.create('chat-1', {}); await c.waitForJobs();
    for (const reason of ['3 replies since the last update', 'A secret came out']) { h.add('user', 'I wait.'); h.add('assistant', `Time passes.${tracker('Day 1, 18:00', 'The ferry')}`); await c.checkup('chat-1', reason); await c.waitForJobs(); }
    const task = (r: any) => JSON.parse(r.messages.at(-1).content).task;
    expect(sent.filter(r => task(r) === 'grimoire-checkup-v1').map(r => [r.connection_id, r.model])).toEqual([['model', 'small/model'], ['model', 'big/model']]);
    expect(sent.find(r => task(r) === 'grimoire-create-v1').model).toBe('big/model');
  });
  test('check-ups think less than notebook writing unless the player chooses otherwise', async () => {
    const h = host(), c = new NotebookController(h.api, undefined, () => {});
    expect((await c.settings()).checkupReasoning).toBe('low');
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', checkupReasoning: 'inherit' }, {});
    expect((await c.settings()).checkupReasoning).toBe('inherit');
  });
  test('a secret coming out still starts a check-up right away', async () => {
    const { h, m, c } = await quickReady(answers({ truth_1: noul(0.9), new_turn: noul(0.9) }));
    h.add('user', 'Tell me.'); h.add('assistant', `Mira tells you everything.${tracker('Day 1, 18:10', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1').map(x => x.input.reason)).toEqual(['A secret came out']);
  });
  test('an uncertain answer changes nothing', async () => {
    const { h, c } = await quickReady(answers({ due_1: noul(0.5), rhythm: { type: 'choice', choice: 'peak', probabilities: { peak: 0.4 }, confidence: 0.4 } }));
    h.add('user', 'Hm.'); h.add('assistant', `Maybe a breeze.${tracker('Day 1, 18:10', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.notebook!.threads[1].steps[0].status).toBe('waiting');
    expect(view.notebook!.rhythm).toBe('calm');
    expect((h.storage.get('chats/chat-1.json') as any).versions).toHaveLength(1);
  });
  test('the chosen connection and any model ID are passed through', async () => {
    const h = host({ decide: answers() });
    h.add('assistant', 'The ferry bell rings.');
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', quick: { enabled: true, connectionId: 'jev', model: '~typesafe/jev-latest' } }, {});
    const c = new NotebookController(h.api, undefined, () => {}, model({ create: urgentNotebook }).ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    h.add('user', 'Go.'); h.add('assistant', 'Wind.');
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(h.decisionCalls[0]).toMatchObject({ connection_id: 'jev', model: '~typesafe/jev-latest' });
    expect((await c.snapshot('chat-1')).decisions).toMatchObject({ available: true, connections: [{ id: 'jev', isDefault: true }] });
  });
  test('after going back, quick checks on the new reply count from the update that still fits the chat', async () => {
    const { h, m, c } = await quickReady(answers({ due_1: noul(0.95) }));
    for (const line of ['Look.', 'Look again.']) { h.add('user', line); h.add('assistant', `Shutters bang.${tracker('Day 1, 18:10', 'The ferry')}`); }
    await c.checkup('chat-1', 'You asked for a check-up'); await c.waitForJobs();
    // Delete both exchanges, then play a different one.
    h.messages.splice(1);
    h.add('user', 'Stay inside.'); h.add('assistant', `Shutters bang somewhere.${tracker('Day 1, 18:10', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.notebook!.threads[1].steps[0].status).toBe('shown');
    expect(view).toMatchObject({ repliesSinceCheck: 1, summary: 'Last update: Notebook written' });
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1')).toHaveLength(1);
  });
  test('a failed decision call is reported in plain words and the usual rules still run', async () => {
    const { h, m, c } = await quickReady(() => new Error('502 upstream said: <the whole prompt echoed back>'));
    for (let i = 0; i < 8; i++) { h.add('user', `Wait ${i}.`); h.add('assistant', `Time passes.${tracker('Day 1, 18:00', 'The ferry')}`); }
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.quick).toMatchObject({ ok: false, error: 'The decision model request failed (code 502).' });
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1')).toHaveLength(1);
  });
  test('answers about a reply that was swiped away meanwhile are thrown out', async () => {
    let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    const { h, c } = await quickReady(async (input: any) => { await gate; return answers({ due_1: noul(0.95) })(input); });
    h.add('user', 'Look.'); h.add('assistant', `Shutters bang.${tracker('Day 1, 18:10', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal');
    h.messages.at(-1).content = `Nothing at all.${tracker('Day 1, 18:10', 'The ferry')}`;
    release(); await c.waitForJobs();
    expect((await c.view('chat-1'))!.notebook!.threads[1].steps[0].status).toBe('waiting');
  });
  test('on a Lumiverse without decision models it stays off and says why', async () => {
    const { h, c, m } = await quickReady(answers(), { noDecisionsHost: true });
    h.add('user', 'Look.'); h.add('assistant', 'Shutters bang.'); h.add('user', 'More.'); h.add('assistant', 'Still windy.');
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(h.decisionCalls).toHaveLength(0);
    expect((await c.snapshot('chat-1')).decisions).toMatchObject({ available: false, reason: expect.stringContaining('Update Lumiverse') });
    // Without it, the old rule checks on the urgent development instead.
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1').map(x => x.input.reason)).toEqual(['Checking on an urgent development']);
  });
});

describe('long scenes', () => {
  test('a planned development comes due after enough replies, even if story time barely moves', async () => {
    const h = host(); h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 50, wait: 'short' }, {});
    // The ring is a side storyline here, so its step waits its full turn; the main storyline already began.
    const slowPlan = () => { const n: any = sampleNotebook(); n.threads[0].steps[0].afterHours = 48; n.threads[1].steps[0].status = 'shown'; n.threads[1].steps.push({ id: 'river-floods', text: 'The river floods.', sign: 'Water laps at the ferry steps.', afterHours: 200, status: 'waiting' }); return { notebook: n, tracker: recipe }; };
    const c = new NotebookController(h.api, undefined, () => {}, model({ create: slowPlan }).ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    for (let i = 0; i < 7; i++) { h.add('user', `Talk ${i}.`); h.add('assistant', `They talk.${tracker('Day 1, 18:0' + i, 'The ferry')}`); }
    expect((await c.view('chat-1'))!.dueIds).not.toContain('stolen-ring');
    h.add('user', 'Talk more.'); h.add('assistant', `They talk.${tracker('Day 1, 18:09', 'The ferry')}`);
    expect((await c.view('chat-1'))!.dueIds).toContain('stolen-ring');
  });
});

describe('time-skip suggestions', () => {
  test('a quiet stretch offers a skip that lands on the next development; Not now hides it', async () => {
    const h = host(); h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 50, wait: 'short' }, {});
    // The ring is the main storyline and has already begun; its next step is half a day out, and the scene has stalled.
    const calm = () => { const n: any = sampleNotebook(); n.arc.main = 'stolen-ring'; n.rhythm = 'stalled'; n.threads[0].steps[0].status = 'shown'; n.threads[0].steps[1].afterHours = 12; n.threads[1].status = 'paused'; return { notebook: n, tracker: recipe }; };
    const c = new NotebookController(h.api, undefined, () => {}, model({ create: calm }).ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    for (let i = 0; i < 3; i++) { h.add('user', `Chat ${i}.`); h.add('assistant', `Small talk.${tracker('Day 1, 18:0' + i, 'The ferry')}`); }
    const offer = (await c.view('chat-1'))!.skipOffer!;
    expect(offer.options[0]).toEqual({ hours: 12, label: 'Skip ahead to when something happens (about 12 hours)' });
    expect(JSON.stringify(offer)).not.toMatch(/ring|manor|Oswin/i);
    await c.dismissSkip('chat-1');
    expect((await c.view('chat-1'))!.skipOffer).toBeNull();
  });
});

describe('your stories', () => {
  test('lists chats with a notebook, newest first, leaving out deleted chats and removed notebooks', async () => {
    const { h, c } = await ready();
    await c.fork('chat-1', 'chat-2');
    await h.api.userStorage.setJson('chats/chat-gone.json', { version: 1, chatId: 'chat-gone', versions: [] }, {});
    await h.api.userStorage.setJson('chats/chat-old.json', { removed: true }, {});
    const list = await c.stories();
    expect(list.map(s => s.chatId)).toEqual(['chat-1', 'chat-2']);
    expect(list[0]).toEqual({ chatId: 'chat-1', character: 'Mira', chatName: 'Low Water', playedAt: 1_700_000_000_000, enabled: true });
  });
});

describe('edits, swipes, and forks', () => {
  async function withUpdate() {
    const m = model({ create: created, checkup: input => { const n = structuredClone(input.notebook); n.threads[0].steps[0].status = 'shown'; n.summary = 'Updated.'; return { notebook: n, tracker: null }; } });
    const r = await ready(undefined, m);
    r.h.add('user', 'Ask about the shout.'); r.h.add('assistant', `"The manor," Mira says.${tracker('Day 1, 19:00', 'The ferry')}`);
    await r.c.checkup('chat-1', 'test'); await r.c.waitForJobs();
    return r;
  }
  test('regenerating a reply uses the notebook from before it', async () => {
    const { c } = await withUpdate();
    expect((await c.view('chat-1'))!.notebook!.threads[0].steps[0].status).toBe('shown');
    const note = await c.noteFor('chat-1', 'm4');
    expect(note).not.toContain('Updated.');
    const result = await c.intercept([{ role: 'user', content: 'x' }], { chatId: 'chat-1', generationType: 'regenerate', excludeMessageId: 'm4' }) as any;
    expect(result.messages[1].content).toContain('Story time: Day 1, 18:20');
    expect(result.messages[1].content).not.toContain('guidance for this reply');
  });
  test('a swipe with guidance gets a note that steps back instead of arguing', async () => {
    const { c } = await withUpdate();
    const plain = await c.intercept([{ role: 'user', content: 'x' }], { chatId: 'chat-1', generationType: 'swipe', excludeMessageId: 'm4' }) as any;
    const guided = await c.intercept([{ role: 'user', content: 'x' }], { chatId: 'chat-1', generationType: 'swipe', excludeMessageId: 'm4', regenFeedback: 'Too fast. Slow down.' }) as any;
    const text = guided.messages[1].content as string;
    expect(text).toContain('The player gave guidance for this reply');
    expect(text).toContain('Story time: Day 1, 18:20');
    expect(text).not.toContain('Pace:');
    expect(text).not.toContain('Developments I can bring in');
    expect(text).not.toContain('A moment I could let happen');
    expect(text).toContain('Never write the player character');
    expect(plain.messages[1].content).toContain('Pace:');
    // Blank guidance is no guidance.
    const blank = await c.intercept([{ role: 'user', content: 'x' }], { chatId: 'chat-1', generationType: 'swipe', excludeMessageId: 'm4', regenFeedback: '  ' }) as any;
    expect(blank.messages[1].content).not.toContain('guidance for this reply');
  });
  test('deleting or editing a reply falls back to the notebook from before it, without paying for a check-up', async () => {
    const { h, m, c } = await withUpdate();
    const checkups = () => m.calls.filter(x => x.task === 'grimoire-checkup-v1').length, before = checkups();
    h.messages[4].content = 'Mira says nothing.';
    const view = (await c.view('chat-1'))!;
    expect(view.behind).toBe(true);
    expect(view.needsCheck).toBe('');
    expect(view.notebook!.threads[0].steps[0].status).toBe('waiting');
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(checkups()).toBe(before);
    // Deleting the last exchange works the same way.
    h.messages.splice(3, 2);
    expect((await c.view('chat-1'))!).toMatchObject({ behind: true, needsCheck: '', summary: 'Last update: Notebook written' });
    // A new reply counts from the notebook that fits, not from the update on the deleted branch.
    h.add('user', 'Try again.'); h.add('assistant', `Mira shrugs.${tracker('Day 1, 18:40', 'The ferry')}`);
    expect((await c.view('chat-1'))!.repliesSinceCheck).toBe(1);
  });
  test('editing a message the first notebook was written from does ask for a check-up', async () => {
    const { h, m, c } = await withUpdate();
    h.messages[0].content = 'A different opening.';
    expect((await c.view('chat-1'))!.needsCheck).toBe('The chat changed before the notebook was written.');
    h.add('user', 'Go on.'); h.add('assistant', 'Fine.');
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(m.calls.at(-1)!.input.reason).toBe('The chat changed before the notebook was written');
  });
  test('swiping back to the old reply brings its version back', async () => {
    const { h, c } = await withUpdate();
    const original = h.messages[4].content;
    h.messages[4].content = 'Another swipe.';
    expect((await c.view('chat-1'))!.behind).toBe(true);
    h.messages[4].content = original;
    expect((await c.view('chat-1'))!.behind).toBe(false);
  });
  test('a forked chat starts with a copy that follows its own history', async () => {
    const { h, c } = await withUpdate();
    await c.fork('chat-1', 'chat-2');
    expect((h.storage.get('chats/chat-2.json') as any).chatId).toBe('chat-2');
    expect((await c.view('chat-2'))!.hasNotebook).toBe(true);
  });
});

describe('time skips', () => {
  test('the notebook moves the parts of the clock it owns and tells the narrator once', async () => {
    const h = host();
    h.add('assistant', 'The ferry bell rings.');
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model' }, {});
    const m = model({ create: () => ({ notebook: sampleNotebook(), tracker: null }), checkup: input => ({ notebook: input.notebook, tracker: null }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    expect((await c.view('chat-1'))!.sources).toEqual({ day: 'notebook', hour: 'notebook', exact: false });
    await c.skipTime('chat-1', 3, 'days'); await c.waitForJobs();
    expect((await c.view('chat-1'))!.clockText).toBe('Day 4, 18:00');
    expect(m.calls.at(-1)!.input.skipHours).toBe(72);
    expect(await c.noteFor('chat-1')).toContain('About 3 days have passed');
    h.add('user', 'Three days later I return.'); h.add('assistant', 'The river is high.');
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(await c.noteFor('chat-1')).not.toContain('have passed');
  });
  test('a tracker-owned clock is left for the narrator to move', async () => {
    const { c } = await ready();
    await c.skipTime('chat-1', 2, 'hours'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.clockText).toBe('Day 1, 18:20');
    expect(await c.noteFor('chat-1')).toContain('About 2 hours have passed');
    await expect(c.skipTime('chat-1', 0, 'days')).rejects.toThrow('positive');
  });
});

describe('your edits', () => {
  test('you may change or remove anything; bad text is refused', async () => {
    const { c } = await ready();
    const view = (await c.view('chat-1'))!;
    const edited = structuredClone(view.notebook!); edited.threads = edited.threads.slice(0, 1); edited.story.question = 'A new question.';
    await c.editNotebook('chat-1', edited);
    const after = (await c.view('chat-1'))!;
    expect(after.notebook!.threads).toHaveLength(1);
    expect(after.notebook!.story.question).toBe('A new question.');
    await expect(c.editNotebook('chat-1', { ...edited, story: { ...edited.story, question: '{{char}}' } })).rejects.toThrow('template');
  });
  test('removing a notebook turns it off for that chat', async () => {
    const { c } = await ready();
    await c.remove('chat-1');
    expect((await c.view('chat-1'))!.hasNotebook).toBe(false);
  });
});

describe('safeguards', () => {
  test('a clock kept by Grimoire says it may lag once the chat has moved on', async () => {
    const h = host(); h.add('assistant', 'The ferry bell rings.');
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 50 }, {});
    const c = new NotebookController(h.api, undefined, () => {}, model({ create: () => ({ notebook: sampleNotebook(), tracker: null }) }).ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    expect(await c.noteFor('chat-1')).toContain('Story time: Day 1, 18:00.');
    h.add('user', 'I wait a long while.'); h.add('assistant', 'Hours pass.');
    const note = await c.noteFor('chat-1');
    expect(note).toContain('Story time at the last check-up: Day 1, 18:00.');
    expect(note).toContain('the chat decides what time it is now');
  });
  test('a regenerate without the replaced reply named still uses the notebook from before it', async () => {
    const m = model({ create: created, checkup: input => { const n = structuredClone(input.notebook); n.summary = 'After the reply.'; n.threads[1].steps[0].status = 'shown'; return { notebook: n, tracker: null }; } });
    const { h, c } = await ready(undefined, m);
    h.add('user', 'Look outside.'); h.add('assistant', `Shutters bang.${tracker('Day 1, 19:00', 'The ferry')}`);
    await c.checkup('chat-1', 'test'); await c.waitForJobs();
    const fresh = await c.intercept([{ role: 'user', content: 'x' }], { chatId: 'chat-1', generationType: 'normal' }) as any;
    expect(fresh.messages[1].content).not.toContain('The coming storm: Shutters bang');
    const redo = await c.intercept([{ role: 'user', content: 'x' }], { chatId: 'chat-1', generationType: 'regenerate' }) as any;
    expect(redo.messages[1].content).toContain('Story time: Day 1, 18:20');
  });
  test('after a failed automatic check-up, the next tries wait for the story to move', async () => {
    const m = model({ create: created, checkup: () => 'not json at all' });
    const { h, c } = await ready(undefined, m);
    for (let i = 0; i < 3; i++) { h.add('user', `Turn ${i}`); h.add('assistant', `Reply ${i}.${tracker('Day 1, 18:30', 'The ferry')}`); }
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const tries = () => m.calls.filter(x => x.task === 'grimoire-checkup-v1').length;
    expect(tries()).toBe(2);
    h.add('user', 'Again'); h.add('assistant', `More.${tracker('Day 1, 18:40', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(tries()).toBe(2);
    await c.checkup('chat-1', 'You asked for a check-up'); await c.waitForJobs();
    expect(tries()).toBe(4);
  });
});

describe('talking to Grimoire', () => {
  const slower = (input: any) => {
    const notebook = structuredClone(input.notebook);
    notebook.threads[1].speed = 'steady'; notebook.threads[1].steps[0].afterHours = 8;
    notebook.beats[0].status = 'dropped';
    return { ask: false, reply: 'Got it. I will let things breathe for a while.', notebook, note: input.keep ? 'Keep the pace slow.' : '' };
  };
  const setup = (talk: (input: any) => unknown) => ready(host(), model({ create: created, checkup: input => ({ notebook: input.notebook, tracker: null }), talk }));

  test('acts on a clear message: changes the plans and says what changed in shapes only', async () => {
    const { m, c } = await setup(slower);
    await c.talk('chat-1', 'This is moving too fast.', false); await c.waitForJobs();
    const sent = m.calls.find(x => x.task === 'grimoire-talk-v1')!;
    expect(sent.input.exchange).toEqual([{ from: 'you', text: 'This is moving too fast.' }]);
    expect(sent.messages[0].content).toContain('no spoilers');
    const view = (await c.view('chat-1'))!;
    const answer = view.talk.at(-1)!;
    expect(answer.from).toBe('grimoire');
    expect(answer.changes).toEqual(['Slowed 1 storyline', 'Moved 1 storyline further out', 'Set aside 1 planned moment']);
    expect(view.notebook!.threads[1].speed).toBe('steady');
    expect(view.summary).toBe('Last update: Changed after you talked to Grimoire');
    expect(view.canUndo).toBe(true);
    expect(view.notes).toEqual([]);
  });
  test('asks back only when unsure, then acts on the answer with the whole exchange', async () => {
    let turn = 0;
    const { m, c } = await setup(input => (turn++ === 0 ? { ask: true, reply: 'Slower overall, or just the storm?', notebook: null, note: '' } : slower(input)));
    await c.talk('chat-1', 'Change things.', false); await c.waitForJobs();
    let view = (await c.view('chat-1'))!;
    expect(view.talk.at(-1)).toMatchObject({ from: 'grimoire', asked: true });
    expect(view.canUndo).toBe(false);
    expect(view.notebook!.threads[1].speed).toBe('urgent');
    await c.talk('chat-1', 'Overall.', false); await c.waitForJobs();
    const second = m.calls.filter(x => x.task === 'grimoire-talk-v1')[1];
    expect(second.input.exchange.map((l: any) => l.from)).toEqual(['you', 'grimoire', 'you']);
    view = (await c.view('chat-1'))!;
    expect(view.notebook!.threads[1].speed).toBe('steady');
    // A new message after that starts a fresh exchange.
    await c.talk('chat-1', 'Thanks.', false); await c.waitForJobs();
    expect(m.calls.filter(x => x.task === 'grimoire-talk-v1')[2].input.exchange).toHaveLength(1);
  });
  test('keep pins a note that steers check-ups and the narrator note; removing it stops that', async () => {
    const { h, m, c } = await setup(slower);
    await c.talk('chat-1', 'Keep it slow from now on.', true); await c.waitForJobs();
    let view = (await c.view('chat-1'))!;
    expect(view.notes.map(n => n.text)).toEqual(['Keep the pace slow.']);
    expect(await c.noteFor('chat-1')).toContain("The player's standing wishes for this story (they outrank the plans below): Keep the pace slow.");
    h.add('user', 'I wait.'); h.add('assistant', `Mira waits too.${tracker('Day 1, 18:40', 'The ferry')}`);
    await c.checkup('chat-1', 'You asked for a check-up'); await c.waitForJobs();
    const checkup = m.calls.filter(x => x.task === 'grimoire-checkup-v1').at(-1)!;
    expect(checkup.input.notes).toEqual(['Keep the pace slow.']);
    expect(checkup.messages[0].content).toContain('standing wishes from the player');
    await c.unpin('chat-1', view.notes[0].id);
    view = (await c.view('chat-1'))!;
    expect(view.notes).toEqual([]);
    expect(await c.noteFor('chat-1')).not.toContain('standing wishes');
  });
  test('undo puts the plans back and unpins the note, only while nothing came after', async () => {
    const { h, c } = await setup(slower);
    await c.talk('chat-1', 'Slow down.', true); await c.waitForJobs();
    await c.undoTalk('chat-1');
    let view = (await c.view('chat-1'))!;
    expect(view.notebook!.threads[1].speed).toBe('urgent');
    expect(view.notes).toEqual([]);
    expect(view.canUndo).toBe(false);
    await expect(c.undoTalk('chat-1')).rejects.toThrow('nothing to undo');
    await c.talk('chat-1', 'Slow down.', false); await c.waitForJobs();
    h.add('user', 'I wait.'); h.add('assistant', `Mira waits too.${tracker('Day 1, 18:40', 'The ferry')}`);
    await c.checkup('chat-1', 'You asked for a check-up'); await c.waitForJobs();
    view = (await c.view('chat-1'))!;
    expect(view.canUndo).toBe(false);
  });
  test('a thread left out is kept, and a broken answer changes nothing', async () => {
    const { c } = await setup(input => { const notebook = structuredClone(input.notebook); notebook.threads = notebook.threads.slice(1); return { ask: false, reply: 'Done.', notebook, note: '' }; });
    await c.talk('chat-1', 'Forget the ring.', false); await c.waitForJobs();
    let view = (await c.view('chat-1'))!;
    expect(view.notebook!.threads).toHaveLength(2);
    expect(view.talk.at(-1)).toMatchObject({ from: 'grimoire', changes: [] });
    expect(view.canUndo).toBe(false);
    const { c: other } = await setup(() => ({ ask: false, reply: '', notebook: null }));
    await other.talk('chat-1', 'Hello?', false); await other.waitForJobs();
    view = (await other.view('chat-1'))!;
    expect(view.job).toMatchObject({ kind: 'talk', status: 'failed', label: 'Grimoire could not answer' });
    expect(view.talk.map(l => l.from)).toEqual(['you']);
  });
  test('empty and overlong messages are refused before any request', async () => {
    const { m, c } = await setup(slower);
    await expect(c.talk('chat-1', '   ', false)).rejects.toThrow('Write something');
    await expect(c.talk('chat-1', 'x'.repeat(1001), false)).rejects.toThrow('under 1000');
    expect(m.calls.filter(x => x.task === 'grimoire-talk-v1')).toHaveLength(0);
  });
});

describe('out-of-character talk in the chat', () => {
  test('gets no story note, no quick check, and does not count as a story reply', async () => {
    const decide = (input: any) => ({ model: 'jev', answers: Object.fromEntries(Object.keys(input.questions).map(k => [k, input.questions[k].type === 'noul' ? { type: 'noul', noul: 0.1 } : { type: 'choice', choice: 'calm', probabilities: { calm: 0.9 }, confidence: 0.9 }])) });
    const h = host({ decide });
    const { c } = await ready(h);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 3, quick: { enabled: true, connectionId: '', model: '' } }, {});
    const before = (await c.view('chat-1'))!.repliesSinceCheck;
    h.add('user', '[ooc]: is the pacing ok?');
    expect(await c.noteFor('chat-1')).toBe('');
    const prompt = [{ role: 'user' as const, content: '[ooc]: is the pacing ok?' }];
    expect(await c.intercept(prompt, { chatId: 'chat-1', generationType: 'normal' })).toBe(prompt);
    h.add('assistant', 'Sure, it is fine.');
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(h.decisionCalls).toHaveLength(0);
    expect((await c.view('chat-1'))!.repliesSinceCheck).toBe(before);
    // A story message with an aside is a story message.
    h.add('user', 'I wave. (ooc: thanks)');
    expect(await c.noteFor('chat-1')).toContain('Grimoire: my private notes');
    h.add('assistant', `Mira waves back.${tracker('Day 1, 18:30', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(h.decisionCalls).toHaveLength(1);
    expect(h.decisionCalls[0].state.playerMessage).toBe('I wave.');
  });
});

describe('getting a stalled story moving', () => {
  const setup = (talk: (input: any) => unknown) => ready(host(), model({ create: created, checkup: input => ({ notebook: input.notebook, tracker: null }), talk }));
  /** Oswin acts on his want: the ring storyline's next sign comes now. */
  const oswinMoves = (input: any) => {
    const notebook = structuredClone(input.notebook);
    notebook.threads[0].steps[0] = { ...notebook.threads[0].steps[0], text: 'Oswin sends a boy with a polite note asking the player to visit the harbor office.', sign: 'A boy waits by the ferry with a sealed note.' };
    return { reply: 'Ignored for a push.', notebook, push: { thread: 'stolen-ring', from: { kind: 'person', ref: 'harbor-master' } } };
  };
  test('a button press ties the push to the story, makes its sign due now, and says nothing about what it is', async () => {
    const { m, c } = await setup(oswinMoves);
    expect(await c.noteFor('chat-1')).not.toContain('A boy waits by the ferry');
    await c.push('chat-1', 'person'); await c.waitForJobs();
    const sent = m.calls.find(x => x.task === 'grimoire-talk-v1')!;
    expect(sent.input.push).toBe('person');
    expect(sent.messages[0].content).toContain('Grow it out of something already established');
    const view = (await c.view('chat-1'))!;
    expect(view.talk.map(l => l.text)).toEqual(['Get things moving: someone makes a move', 'Something is in motion. Watch for it over the next few replies.']);
    // The storm is already urgent, so the push builds at a steady pace; its sign still comes now.
    expect(view.notebook!.threads[0]).toMatchObject({ speed: 'steady', steps: [{ afterHours: 0, status: 'waiting' }, {}, {}] });
    expect(view.summary).toBe('Last update: You asked to get things moving');
    expect(await c.noteFor('chat-1')).toContain('A boy waits by the ferry');
    expect(view.canUndo).toBe(true);
    await c.undoTalk('chat-1');
    expect(await c.noteFor('chat-1')).not.toContain('A boy waits by the ferry');
  });
  test('a push from nowhere is sent back, and a second one leaves the story alone', async () => {
    const { m, c } = await setup(input => { const notebook = structuredClone(input.notebook);
      notebook.people.push({ id: 'stranger', name: 'A stranger', aliases: [], role: 'drifter', wants: 'trouble', doing: 'arriving', hint: '', met: false, status: 'active' });
      notebook.threads.push({ id: 'meteor', title: 'A meteor', speed: 'urgent', why: 'it falls', hint: 'the sky glows', people: ['stranger'], status: 'open', closedReason: '', ifFollowed: '', ifIgnored: '', steps: [{ id: 'glow', text: 'The sky glows.', sign: 'A light in the sky.', afterHours: 3, status: 'waiting' }] });
      return { notebook, push: { thread: 'meteor', from: { kind: 'person', ref: 'stranger' } } }; });
    await c.push('chat-1', 'surprise'); await c.waitForJobs();
    const tries = m.calls.filter(x => x.task === 'grimoire-talk-v1');
    expect(tries).toHaveLength(2);
    expect(tries[1].messages.at(-1)!.content).toContain('already in the notebook');
    const view = (await c.view('chat-1'))!;
    expect(view.job).toMatchObject({ status: 'failed', label: 'Grimoire could not answer' });
    expect(view.job!.error).toContain('wasn’t tied to anything already in the story');
    expect(view.notebook!.threads.map(t => t.id)).toEqual(['stolen-ring', 'storm']);
  });
  test('each kind only grows from what fits it', async () => {
    const { c } = await setup(input => ({ notebook: input.notebook, push: { thread: 'storm', from: { kind: 'event', ref: '0' } } }));
    await c.push('chat-1', 'person'); await c.waitForJobs();
    expect((await c.view('chat-1'))!.job).toMatchObject({ status: 'failed' });
    const { c: other } = await setup(input => ({ notebook: input.notebook, push: { thread: 'storm', from: { kind: 'truth', ref: '0' } } }));
    await other.push('chat-1', 'secret'); await other.waitForJobs();
    const view = (await other.view('chat-1'))!;
    expect(view.job).toMatchObject({ status: 'complete' });
    expect(view.notebook!.threads[1].steps[0].afterHours).toBe(0);
  });
  test('a new chapter starts the arc over and can open after a jump in time, which undo takes back', async () => {
    const { c } = await setup(input => { const notebook = structuredClone(input.notebook);
      notebook.arc = { shape: 'kishotenketsu', stage: 'ki', turn: '' };
      notebook.threads[1] = { ...notebook.threads[1], status: 'closed', closedReason: 'The storm passed.' };
      notebook.threads.push({ id: 'ferry-repairs', title: 'Ferry repairs', speed: 'steady', why: 'the chain is worn', hint: 'the ferry needs work', people: ['mira'], status: 'open', closedReason: '', ifFollowed: '', ifIgnored: '', steps: [{ id: 'chain-slips', text: 'The chain slips.', sign: 'A grinding sound from the winch.', afterHours: 5, status: 'waiting' }] });
      return { notebook, push: { thread: 'ferry-repairs', from: { kind: 'person', ref: 'mira' } }, skipHours: 48 }; });
    await c.push('chat-1', 'chapter'); await c.waitForJobs();
    let view = (await c.view('chat-1'))!;
    expect(view.talk.at(-1)!.text).toBe('A new chapter is set. It starts with the next reply, about 2 days later.');
    expect(view.skipHours).toBe(48);
    expect(view.notebook!.arc.stage).toBe('ki');
    expect(await c.noteFor('chat-1')).toContain('A grinding sound from the winch');
    await c.undoTalk('chat-1');
    view = (await c.view('chat-1'))!;
    expect(view.skipHours).toBe(0);
    expect(view.notebook!.threads.map(t => t.id)).toEqual(['stolen-ring', 'storm']);
  });
  test('telling Grimoire you are bored does the same, with the same spoiler-free answer', async () => {
    const { c } = await setup(input => ({ ...oswinMoves(input), reply: 'Oswin will send for you!', pushKind: 'person' }));
    await c.talk('chat-1', 'I am bored, this has stalled.', false); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.talk.at(-1)!.text).toBe('Something is in motion. Watch for it over the next few replies.');
    expect(view.notebook!.threads[0].steps[0].afterHours).toBe(0);
  });
});

describe('secrets that came out, in the chat', () => {
  test('a check-up moves it out, the spoiler notebook shows when, and the secret button won’t pick from it', async () => {
    const truth = 'The harbor master took the ring to pay a gambling debt.';
    const { h, c } = await ready(host(), model({ create: created, checkup: input => ({ notebook: { ...input.notebook, story: { ...input.notebook.story, hiddenTruth: [], cameOut: [truth] }, seeds: input.notebook.seeds.map((s: any) => ({ ...s, status: 'paid' })) }, tracker: null }) }));
    h.add('user', 'I show Mira the debt letter.'); h.add('assistant', `Mira reads it twice.${tracker('Day 1, 18:40', 'The ferry')}`);
    await c.checkup('chat-1', 'You asked for a check-up'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.notebook!.story.hiddenTruth).toEqual([]);
    expect(view.notebook!.story.cameOut).toEqual([{ text: truth, atReply: 3 }]);
    await expect(c.push('chat-1', 'secret')).rejects.toThrow('Every secret in this story has already come out');
  });
});

describe('your ideas for the story', () => {
  test('ideas at the start shape the first notebook, and kept ones become pinned notes', async () => {
    const h = host();
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 3 }, {});
    const m = model({ create: input => ({ ...created(), notes: input.ideas ? ['Keep a slow-burn romance with Mira.'] : [] }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}, 'slow burn with Mira, and a storm that strands us', true); await c.waitForJobs();
    const sent = m.calls[0];
    expect(sent.input.ideas).toBe('slow burn with Mira, and a storm that strands us');
    expect(sent.messages[0].content).toContain('shared ideas for it in "ideas"');
    expect(sent.messages[0].content).toContain('"notes"');
    expect((await c.view('chat-1'))!.notes.map(n => n.text)).toEqual(['Keep a slow-burn romance with Mira.']);
  });
  test('without ideas nothing changes, and ideas without keep pin nothing', async () => {
    const { m, c } = await ready();
    expect(m.calls[0].input.ideas).toBeUndefined();
    expect(m.calls[0].messages[0].content).not.toContain('"ideas"');
    expect((await c.view('chat-1'))!.notes).toEqual([]);
  });
  test('asking for ideas gets pitches and keeps the conversation open for your pick', async () => {
    let turn = 0;
    const { m, c } = await ready(host(), model({ create: created, talk: input => turn++ === 0
      ? { ask: true, reply: '1. Someone from your past turns up. 2. The ferry gets a strange passenger. 3. Mira asks a favor.', notebook: null }
      : { ask: false, reply: 'Going with the favor.', notebook: input.notebook } }));
    await c.talk('chat-1', 'Any ideas for Mira?', false); await c.waitForJobs();
    expect(m.calls.find(x => x.task === 'grimoire-talk-v1')!.messages[0].content).toContain('Only when they ask for ideas');
    expect((await c.view('chat-1'))!.talk.at(-1)).toMatchObject({ from: 'grimoire', asked: true });
    await c.talk('chat-1', 'The third one.', false); await c.waitForJobs();
    expect(m.calls.filter(x => x.task === 'grimoire-talk-v1')[1].input.exchange).toHaveLength(3);
  });
});

describe('pacing that stays on plan', () => {
  test('a second emergency is sent back once, then slowed by code if it comes back', async () => {
    const { h, m, c } = await ready(host(), model({ create: created, checkup: input => ({ notebook: { ...input.notebook, threads: input.notebook.threads.map((t: any) => t.id === 'stolen-ring' ? { ...t, speed: 'urgent' } : t) }, tracker: null }) }));
    h.add('user', 'I wait.'); h.add('assistant', `Mira waits.${tracker('Day 1, 18:30', 'The ferry')}`);
    await c.checkup('chat-1', 'You asked for a check-up'); await c.waitForJobs();
    const tries = m.calls.filter(x => x.task === 'grimoire-checkup-v1');
    expect(tries.at(-1)!.messages.at(-1)!.content).toContain('Only one storyline may be urgent');
    const view = (await c.view('chat-1'))!;
    expect(view.job).toMatchObject({ status: 'complete' });
    expect(view.notebook!.threads.map(t => t.speed)).toEqual(['steady', 'urgent']);
  });
  test('running ahead three times asks for a re-plan, which the next check-up carries out', async () => {
    let early = true;
    const { h, m, c } = await ready(host(), model({ create: created, checkup: input => ({ notebook: early ? { ...input.notebook, threads: input.notebook.threads.map((t: any) => t.id === 'stolen-ring' ? { ...t, steps: t.steps.map((s: any) => ({ ...s, status: 'shown' })) } : t) } : input.notebook, tracker: null }) }));
    h.add('user', 'I wait.'); h.add('assistant', `Mira waits.${tracker('Day 1, 18:30', 'The ferry')}`);
    await c.checkup('chat-1', 'You asked for a check-up'); await c.waitForJobs();
    early = false;
    h.add('user', 'I wait more.'); h.add('assistant', `Still waiting.${tracker('Day 1, 18:40', 'The ferry')}`);
    await c.checkup('chat-1', 'You asked for a check-up'); await c.waitForJobs();
    const last = m.calls.filter(x => x.task === 'grimoire-checkup-v1').at(-1)!;
    expect(last.input.replan).toBe(true);
    expect(last.messages[0].content).toContain('running ahead of its plan');
    expect(last.input.part).toMatchObject({ length: 60 });
    h.add('user', 'Again.'); h.add('assistant', `Again.${tracker('Day 1, 18:50', 'The ferry')}`);
    await c.checkup('chat-1', 'You asked for a check-up'); await c.waitForJobs();
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1').at(-1)!.input.replan).toBe(false);
  });
});

test('only a profile actually supplied for this person replaces the matching reminder', async () => {
  const { c, h } = await ready();
  const voice = sampleNotebook().people[0].voice;
  h.add('user', 'I wait.');
  const note = async (role: 'user' | 'system', content: string) => {
    const sent: any = await c.intercept([{ role, content }, { role: 'user', content: 'I wait.' }], { chatId: 'chat-1', generationType: 'normal' });
    expect(sent.messages[0].content).toBe(content);
    return sent.messages.at(-1).content as string;
  };
  for (const planner of ['grimoire', 'preset', 'sandbox']) {
    await c.setPlanner('chat-1', planner);
    expect(await note('system', 'Mira. Voice: ' + voice)).not.toContain(voice);
    expect(await note('system', 'Mira. Voice: ' + voice)).toContain('to keep the ferry running');
    expect(await note('system', 'Mira.\n\nCole. Voice: ' + voice)).toContain(voice);
    expect(await note('system', 'Miranda. Voice: ' + voice)).toContain(voice);
    expect(await note('user', 'Mira. Voice: ' + voice)).toContain(voice);
    expect(await note('system', 'Mira. Voice: ' + voice.slice(0, 56))).toContain(voice);
  }
});

describe('intimate scenes', () => {
  const noul = (p: number) => ({ type: 'noul', noul: p });
  async function setup(intimate: () => number, settings: Record<string, unknown> = {}) {
    const h = host({ decide: (input: any) => ({ model: 'jev', answers: Object.fromEntries(Object.keys(input.questions).map(k => [k, input.questions[k].type === 'noul' ? noul(k === 'intimate' ? intimate() : k.startsWith('fits_') ? 0.9 : 0.1) : { type: 'choice', choice: 'peak', probabilities: { peak: 0.9 }, confidence: 0.9 }])) }) });
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 50, quick: { enabled: true, connectionId: '', model: '' }, ...settings }, {});
    const m = model({ create: created, checkup: input => ({ notebook: input.notebook, tracker: null }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    await c.setPace('chat-1', 'fast');
    return { h, c };
  }
  const reply = async (h: any, c: any, n: number) => { h.add('user', `Move ${n}.`); h.add('assistant', `Reply ${n}.${tracker('Day 1, 18:01', 'The ferry')}`); await c.afterReply('chat-1', 'normal'); await c.waitForJobs(); };
  for (const planner of ['grimoire', 'preset', 'sandbox']) for (const mode of ['allow', 'protect']) {
    test(`${planner} / ${mode}: the new action wins, even before the next check`, async () => {
      const { h, c } = await setup(() => .95, { intimate: mode });
      if (planner !== 'grimoire') await c.setPlanner('chat-1', planner);
      await c.setGoon('chat-1', true);
      await reply(h, c, 1);
      const calls = h.decisionCalls.length;
      const turn = h.add('user', '“No, I’m done for tonight.”');
      const note = async (content: string) => {
        turn.content = content;
        const out: any = await c.intercept([{ role: 'user', content }, { role: 'assistant', content: 'Prefill' }],
          { chatId: 'chat-1', generationType: 'normal' });
        expect(out.messages.at(-2).role).toBe('system');
        return out.messages.at(-2).content as string;
      };
      const decline = await note(turn.content);
      expect(decline).toContain('Drop the old offer');
      expect(decline).toContain('OOC directions come first');
      expect(decline).not.toMatch(/intimate scene|main event|What I bring in now/);
      const coffee = await note('I start making coffee.');
      expect(coffee).toContain('Follow the new activity');
      expect(coffee).not.toContain('intimate scene');
      const nearby = await note('I go to the bathroom to wash up.');
      expect(nearby).toContain('Last seen in the previous room');
      expect(nearby).toContain('Mira');
      expect(nearby).toContain('plausible timing');
      expect(nearby).not.toMatch(/People here|intimate scene|patching the chain/);
      expect(await note('I drive home.')).not.toContain('Mira');
      // An edit or retry must not turn a temporary hold into a cooldown.
      const renewed = await note('I lean back in for another kiss.');
      expect(renewed).not.toMatch(/Drop the old offer|Follow the new activity/);
      if (planner !== 'preset') expect(renewed).toContain('intimate scene');
      expect(h.decisionCalls).toHaveLength(calls);
      // A different accepted reply cannot inherit the old classification.
      h.messages.at(-2)!.content = 'Mira sorts the bills.' + tracker('Day 1, 18:01', 'The ferry');
      expect(await note('I sit beside her.')).not.toContain('intimate scene');
    });
  }
  test('a neutral turn after a protected scene and later initiative work with Goon off', async () => {
    let on = .95;
    const { h, c } = await setup(() => on);
    await reply(h, c, 1);
    h.add('user', 'I say, "No, I’m done for tonight."');
    expect(await c.noteFor('chat-1')).not.toContain('intimate scene');
    on = .05;
    h.add('assistant', 'Mira sorts the bills.' + tracker('Day 1, 18:05', 'The ferry'));
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    h.add('user', 'I make coffee.');
    expect(await c.noteFor('chat-1')).not.toMatch(/intimate scene|Follow the new activity/);
    h.add('assistant', 'Mira puts the kettle away.' + tracker('Day 1, 18:10', 'The ferry'));
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    on = .95;
    h.add('user', 'I lean in for a kiss.');
    h.add('assistant', 'Mira leans in too.' + tracker('Day 1, 18:15', 'The ferry'));
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    h.add('user', 'I stay close.');
    expect(await c.noteFor('chat-1')).toContain('an intimate scene is under way');
    expect(h.decisionCalls).toHaveLength(4);
  });
  test('keep the story out until they end, and their replies do not move storylines along', async () => {
    let on = 0.9;
    const { h, c } = await setup(() => on);
    for (let i = 0; i < 4; i++) await reply(h, c, i);
    h.add('user', 'Still going.');
    const note = await c.noteFor('chat-1');
    expect(note).toContain('an intimate scene is under way');
    expect(note).not.toContain('Pace: fast');
    expect(note).not.toContain('Developments I can bring in');
    const view = (await c.view('chat-1'))!;
    expect(view.skipOffer).toBeNull();
    // Four replies went by, but none counted: the urgent storm (due after 2 replies on Fast) hasn't been pushed in by reply count.
    expect(view.quickLog.slice(-4).map((q: any) => q.reply)).toEqual([2, 2, 2, 2]);
    on = 0.1;
    h.messages.pop();
    await reply(h, c, 9);
    h.add('user', 'After.');
    expect(await c.noteFor('chat-1')).not.toContain('intimate scene');
  });
  test('can let the story carry on instead, with their replies counting', async () => {
    const { h, c } = await setup(() => 0.9, { intimate: 'allow' });
    for (let i = 0; i < 3; i++) await reply(h, c, i);
    h.add('user', 'Still going.');
    expect(await c.noteFor('chat-1')).not.toContain('intimate scene');
    const view = (await c.view('chat-1'))!;
    expect(view.quickLog.slice(-3).map((q: any) => q.reply)).toEqual([2, 3, 4]);
  });
  test('in Goon Mode the scenes are the story: kept whole, but their replies count', async () => {
    const { h, c } = await setup(() => 0.9);
    await c.setGoon('chat-1', true);
    for (let i = 0; i < 3; i++) await reply(h, c, i);
    h.add('user', 'Still going.');
    const note = await c.noteFor('chat-1');
    expect(note).toContain('in this story it is the main event');
    expect(note).not.toContain('Developments I can bring in');
    expect((await c.view('chat-1'))!.quickLog.slice(-3).map((q: any) => q.reply)).toEqual([2, 3, 4]);
  });
  test('in Goon Mode, letting the story carry on lets in only what belongs in the scene', async () => {
    const { h, c } = await setup(() => 0.9, { intimate: 'allow' });
    await c.setGoon('chat-1', true);
    await reply(h, c, 1);
    h.add('user', 'Still going.');
    const note = await c.noteFor('chat-1');
    expect(note).toContain('only if it belongs inside the scene');
    // The main storyline waits for the scene to end: a plan to bring it in now would contradict the line above.
    expect(note).not.toContain('What I bring in now');
    expect(note).not.toContain('My plan for this reply');
  });
});

describe('talk speed and stopping', () => {
  test('an answer listing only what changes is laid over the notebook', async () => {
    const { c } = await ready(host(), model({ create: created, talk: input => ({ reply: 'Slowing the storm.', changes: { threads: [{ ...input.notebook.threads[1], speed: 'steady', steps: input.notebook.threads[1].steps.map((s: any) => ({ ...s, afterHours: 9 })) }] } }) }));
    await c.talk('chat-1', 'Less weather drama.', false); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.notebook!.threads.map(t => t.speed)).toEqual(['steady', 'steady']);
    expect(view.notebook!.people).toHaveLength(5);
    expect(view.talk.at(-1)!.changes).toContain('Slowed 1 storyline');
    const sent = await (async () => (await ready(host(), model({ create: created, talk: () => ({ reply: 'ok', changes: null }) }))))();
    await sent.c.talk('chat-1', 'Hi.', false); await sent.c.waitForJobs();
    expect(sent.m.calls.find(x => x.task === 'grimoire-talk-v1')!.messages[0].content).toContain('"changes" lists only what changes');
  });
  test('Stop drops the request and changes nothing', async () => {
    const h = host();
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 3 }, {});
    let talking = false;
    const ask = async (messages: Message[], signal?: AbortSignal) => {
      const input = JSON.parse(messages[1].content);
      if (input.task !== 'grimoire-talk-v1') return JSON.stringify(created());
      talking = true;
      return new Promise<string>((_, reject) => signal?.addEventListener('abort', () => reject(new ModelError('CANCELLED', 'The request was cancelled.'))));
    };
    const c = new NotebookController(h.api, undefined, () => {}, ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    await c.talk('chat-1', 'Change things.', false);
    while (!talking) await new Promise(r => setTimeout(r, 1));
    expect((await c.view('chat-1'))!.job).toMatchObject({ kind: 'talk', status: 'running' });
    await c.cancel('chat-1'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.job).toMatchObject({ status: 'failed', label: 'Stopped', error: 'Nothing was changed.' });
    expect(view.notebook!.threads[1].speed).toBe('urgent');
  });
});

describe('talk asks what kind when a request is open-ended', () => {
  test('the prompt asks for options on open requests, and after two questions it must act', async () => {
    const { m, c } = await ready(host(), model({ create: created, talk: () => ({ ask: true, reply: 'What kind: A, B, or C? Or something else?', changes: null }) }));
    await c.talk('chat-1', 'Add some conflict.', false); await c.waitForJobs();
    expect(m.calls.find(x => x.task === 'grimoire-talk-v1')!.messages[0].content).toContain('offers two or three concrete kinds');
    await c.talk('chat-1', 'Hmm, not sure.', false); await c.waitForJobs();
    await c.talk('chat-1', 'Something with my friends.', false); await c.waitForJobs();
    const third = m.calls.filter(x => x.task === 'grimoire-talk-v1')[2];
    expect(third.input.mustAct).toBe(true);
    expect(third.messages[0].content).toContain('Do not ask again');
    // A third question is treated as an answer, so the conversation closes.
    expect((await c.view('chat-1'))!.talk.at(-1)!.asked).toBeUndefined();
  });
});

describe('big setting lorebooks', () => {
  /** A card book with a short rule, plus a chat book of 150 entries, more than one page. */
  function world(h: ReturnType<typeof host>, activated: string[] = []) {
    const big = Array.from({ length: 150 }, (_, i) => ({ id: `e${i}`, comment: `Place ${i}`, key: [`Place${i}`], content: `About place ${i}.`, constant: false }));
    big[120] = { id: 'e120', comment: 'Oswin’s guild', key: ['Oswin'], content: 'The guild Oswin answers to.', constant: false };
    big[7] = { id: 'e7', comment: 'The far bank', key: ['far bank', 'ferry'], content: 'A muddy landing.', constant: false };
    const api = h.api as any;
    const chats = api.chats.get;
    api.chats.get = async (id: string) => { const chat = await chats(id); return chat ? { ...chat, metadata: { chat_world_book_ids: ['world'] } } : null; };
    api.world_books = {
      entries: { list: async (book: string, o: { limit: number; offset?: number }) => {
        const all = book === 'world' ? big : [{ id: 'rule', comment: 'Low Water', content: 'A river town.', constant: true }];
        return { data: all.slice(o.offset ?? 0, (o.offset ?? 0) + o.limit), total: all.length };
      } },
      getActivated: async () => activated.map(id => ({ id, comment: '', keys: [], source: 'keyword' })),
    };
  }
  test('the first notebook reads the chat’s lorebook too, past the first page, and widely', async () => {
    const h = host(); world(h);
    const { m } = await ready(h);
    const lore = m.calls[0].input.lore;
    expect(lore.rules).toEqual(['Low Water: A river town.']);
    // What the card and chat mention comes first; a small book then fits in full, so nothing is left for the index.
    expect(lore.entries[0]).toBe('The far bank: A muddy landing.');
    expect(lore.entries).toContain('Place 149: About place 149.');
    expect(lore.entries).toHaveLength(150);
    expect(lore.index).toEqual([]);
    expect(m.calls[0].messages[0].content).toContain('this world\'s canon');
  });
  test('check-ups read what is in play and what the plans head toward', async () => {
    const h = host(); world(h, ['e7']);
    const { m, c } = await ready(h);
    await c.checkup('chat-1', 'test'); await c.waitForJobs();
    const lore = m.calls.find(x => x.task === 'grimoire-checkup-v1')!.input.lore;
    // In play for the narrator first, then what the notebook's plans mention (Oswin is in a storyline).
    expect(lore.entries).toEqual(['The far bank: A muddy landing.', 'Oswin’s guild: The guild Oswin answers to.']);
    expect(lore.index).not.toContain('Oswin’s guild');
    expect(lore.index.length + lore.more).toBe(148);
    expect(m.calls.find(x => x.task === 'grimoire-checkup-v1')!.messages[0].content).toContain('Mysteries the player goes after get answers');
  });
  test('without a lorebook, nothing about lore is said', async () => {
    const h = host(); (h.api as any).world_books = { entries: { list: async () => ({ data: [], total: 0 }) } };
    const { m, c } = await ready(h);
    await c.checkup('chat-1', 'test'); await c.waitForJobs();
    for (const call of m.calls) expect(call.messages[0].content).not.toContain('canon');
  });
});

describe('Grimoire leads the story', () => {
  test('the first notebook opens its main storyline at once, in the shape you chose', async () => {
    const h = host();
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 8 }, {});
    // The model ignores the chosen shape twice; code puts it right.
    const m = model({ create: () => ({ notebook: { ...sampleNotebook(), arc: { shape: 'conflict', stage: 'setup', turn: '', main: 'stolen-ring' } }, tracker: recipe }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', { tone: 'balanced', twist: true, shape: 'kishotenketsu', lockShape: true }); await c.waitForJobs();
    expect(m.calls).toHaveLength(2);
    expect(m.calls[0].messages[0].content).toContain('Shape: the player chose "kishotenketsu" for this first part of the story; set arc.shape to it (every part of this story will use it).');
    expect(m.calls[0].messages[0].content).toContain('Grimoire leads the story');
    const nb = (await c.view('chat-1'))!.notebook!;
    expect(nb.arc).toMatchObject({ shape: 'kishotenketsu', stage: 'ki', main: 'stolen-ring', opening: 'story' });
    expect(nb.threads[0].steps[0].afterHours).toBe(0);
    const text = await c.noteFor('chat-1');
    expect(text).toContain('What I bring in now:\n- The stolen ring: A shout from the manor on the hill.');
  });
  test('a kept shape holds at check-ups, and a new part opens with its own main storyline', async () => {
    const newPart = (input: any) => {
      const notebook = structuredClone(input.notebook);
      notebook.threads[0].status = 'closed'; notebook.threads[0].closedReason = 'The ring went home.';
      notebook.threads.push({ id: 'the-letter', title: 'The letter', speed: 'steady', why: 'Mira’s sister writes after years.', hint: 'news from far away', people: ['mira'], status: 'open', closedReason: '', ifFollowed: '', ifIgnored: '',
        steps: [{ id: 'letter-arrives', text: 'A letter arrives.', sign: 'A courier asks for Mira.', afterHours: 30, status: 'waiting' }, { id: 'visit', text: 'The sister visits.', sign: 'A boat with a red sail.', afterHours: 48, status: 'waiting' }] });
      // A new part, but in the other shape: sent back, then put right by code.
      notebook.arc = { shape: 'conflict', stage: 'setup', turn: '', main: 'the-letter' };
      return { notebook, tracker: null };
    };
    const h = host();
    const m = model({ create: () => ({ notebook: { ...sampleNotebook(), arc: { shape: 'kishotenketsu', stage: 'ketsu', turn: '', main: 'stolen-ring' } }, tracker: recipe }), checkup: newPart });
    const { c } = await ready(h, m);
    await c.setShape('chat-1', 'kishotenketsu', true);
    await c.checkup('chat-1', 'test'); await c.waitForJobs();
    const checkups = m.calls.filter(x => x.task === 'grimoire-checkup-v1');
    expect(checkups[0].messages[0].content).toContain('Keep arc.shape "kishotenketsu"');
    expect(checkups).toHaveLength(2);
    const nb = (await c.view('chat-1'))!.notebook!;
    expect(nb.arc).toMatchObject({ shape: 'kishotenketsu', stage: 'ki', main: 'the-letter', opening: 'chapter' });
    expect(nb.threads.find(t => t.id === 'the-letter')!.steps[0].afterHours).toBe(0);
    expect(await c.noteFor('chat-1')).toContain('The main storyline is The letter');
    // Letting Grimoire choose again.
    await c.setShape('chat-1', 'auto', false);
    expect((await c.view('chat-1'))!.preferences).toMatchObject({ shape: 'kishotenketsu', lockShape: false });
  });
});

describe('lore found by meaning', () => {
  const book = [
    { id: 'rule', comment: 'Core – Rules', content: 'A river world.', constant: true },
    { id: 'storms', comment: 'Weather – Storms on the River', content: 'A storm will close the river crossing for days; ferries stop and the banks flood.', key: [] },
    { id: 'stews', comment: 'Food – Stews', content: 'Thick stews with bread are served at every inn.', key: [] },
    { id: 'songs', comment: 'Culture – Songs', content: 'Bargemen sing work songs while poling upstream.', key: [] },
  ];
  function withBook(embed: (input: any) => Promise<any>) {
    const h = host({ granted: ['generation', 'interceptor', 'chats', 'chat_mutation', 'characters', 'personas', 'world_books', 'decisions', 'embeddings'] });
    const api = h.api as any;
    api.host.capabilities['embeddings-v1'] = 1;
    api.world_books = { entries: { list: async () => ({ data: book, total: book.length }) } };
    api.embeddings = { embed };
    return h;
  }
  test('a check-up reads the entries closest to its storylines, even without keywords', async () => {
    const fake = fakeEmbed();
    const h = withBook(async (input: any) => { const r = await fake.embed(input.texts, input.input_type); return { embeddings: r.vectors, connection_id: 'qwen', model: r.model, dimensions: 64 }; });
    const { m, c } = await ready(h);
    await c.checkup('chat-1', 'test'); await c.waitForJobs();
    const lore = m.calls.find(x => x.task === 'grimoire-checkup-v1')!.input.lore;
    expect(lore.entries[0]).toContain('Storms on the River');
    // The book was embedded once, at the first notebook; the check-up only embedded its questions.
    expect(fake.calls.filter(x => x.kind === 'passage')).toEqual([{ kind: 'passage', count: 3 }]);
  });
  test('when embeddings fail, lore still comes in by keywords and chapter names', async () => {
    const h = withBook(async () => { throw new Error('Embeddings are off'); });
    const { m } = await ready(h);
    const lore = m.calls[0].input.lore;
    expect(lore.rules).toEqual(['Core – Rules: A river world.']);
    expect(lore.entries).toHaveLength(3);
  });
});

describe('narrator cards', () => {
  test('a card that is a narrator or a world is the voice of the story, not a person in it', async () => {
    const { m } = await ready();
    expect(m.calls[0].messages[0].content).toContain('That card is the voice that runs the story, not a character in it: never add it to people');
  });
});

describe('people with depth', () => {
  const ideas = 'A slow burn with someone at the docks. I would like to meet Tamsin, a retired smuggler who now mends nets, laughs too loudly, and still owes money to the wrong people. ' + 'More notes. '.repeat(100);
  const withTamsin = () => {
    const n: any = sampleNotebook();
    n.people.push({ id: 'tamsin', name: 'Tamsin', aliases: [], role: 'net mender', wants: 'to clear her old debt quietly', doing: 'mending nets at dawn', hint: 'warm, loud, deflects with jokes', voice: 'Long run-on sentences.', depth: 'Generous to strangers, ruthless about money.', sheet: 'Grew up on the river barges; left smuggling after a friend drowned.', met: false, status: 'active' });
    n.people[1].sheet = 'Fought in three wars and hates talking about any of them.';
    return { notebook: n, tracker: recipe, playerPeople: [{ person: 'tamsin', from: 'Tamsin, a retired smuggler who now mends nets, laughs too loudly, and still owes money to the wrong people.' }, { person: 'mira', from: 'Mira is secretly a queen.' }] };
  };
  test('someone you describe keeps your words; words you never wrote are not kept', async () => {
    const h = host();
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 8 }, {});
    const m = model({ create: withTamsin, checkup: (input: any) => {
      const notebook = structuredClone(input.notebook);
      const tamsin = notebook.people.find((p: any) => p.id === 'tamsin');
      tamsin.own = 'Changed by the model.'; tamsin.sheet = '';
      return { notebook, tracker: null };
    } });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    expect(ideas.length).toBeGreaterThan(1000);
    await c.create('chat-1', {}, ideas); await c.waitForJobs();
    expect(m.calls[0].messages[0].content).toContain('"playerPeople"');
    let nb = (await c.view('chat-1'))!.notebook!;
    expect(nb.people.find(p => p.id === 'tamsin')!.own).toBe('Tamsin, a retired smuggler who now mends nets, laughs too loudly, and still owes money to the wrong people.');
    expect(nb.people.find(p => p.id === 'mira')!.own).toBe('');
    // A check-up can't change your words, and leaving a sheet out keeps it.
    await c.checkup('chat-1', 'test'); await c.waitForJobs();
    nb = (await c.view('chat-1'))!.notebook!;
    expect(nb.people.find(p => p.id === 'tamsin')).toMatchObject({ own: expect.stringContaining('retired smuggler'), sheet: expect.stringContaining('river barges') });
    // The narrator gets the full sheet when she's in the scene, and not otherwise.
    h.add('user', 'I find Tamsin by the nets.'); h.add('assistant', `Tamsin waves.${tracker('Day 1, 18:10', 'The docks').replace('Present: Mira', 'Present: Mira, Tamsin')}`);
    const text = await c.noteFor('chat-1');
    expect(text).toContain('Who they are, in full');
    expect(text).toContain('Tamsin: Tamsin, a retired smuggler');
    expect(text).toContain('Grew up on the river barges');
    expect(text).toContain('More than their role: Generous to strangers, ruthless about money.');
    expect(text).not.toContain('three wars');
  });
});

describe('blank and narrator cards', () => {
  test('with no greeting on the card, the narrator’s opening teaches the tracker, even inside a scene card', async () => {
    const h = host();
    (h.api as any).characters.get = async () => ({ id: 'card', name: 'Glimmerland', description: '{{char}} is the narrator.', personality: '', scenario: '', first_mes: '', alternate_greetings: [], world_book_ids: [] });
    const card = (time: string, place: string) => `\n<scenecard><sc-scene><time>${time}</time><location>${place}</location><mood>calm</mood></sc-scene></scenecard>`;
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 8 }, {});
    const m = model({ create: () => ({ notebook: sampleNotebook(), tracker: { fields: [], note: '' } }), checkup: (input: any) => ({ notebook: input.notebook, tracker: null }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    h.add('assistant', `The docks wake up.${card('Day 1, Morning Shift', 'Brackport docks')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.checks.map(x => [x.name, x.status])).toEqual([['datetime', 'verified'], ['location', 'verified']]);
    // Found for free, so no check-up was spent looking for it.
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1')).toHaveLength(0);
  });
});

describe('when the story runs out', () => {
  const allClosed = (input: any) => {
    const notebook = structuredClone(input.notebook);
    for (const t of notebook.threads) { t.status = 'closed'; t.closedReason = 'It played out.'; }
    return { notebook, tracker: null };
  };
  test('a check-up that leaves nothing to happen is asked to open the next part, then the panel offers a new chapter', async () => {
    const m = model({ create: created, checkup: allClosed });
    const { c } = await ready(host(), m);
    await c.checkup('chat-1', 'test'); await c.waitForJobs();
    const checkups = m.calls.filter(x => x.task === 'grimoire-checkup-v1');
    expect(checkups).toHaveLength(2);
    expect(checkups[1].messages.at(-1)!.content).toContain('This part of the story has run out');
    expect((await c.view('chat-1'))!.spent).toBe(true);
  });
  test('opening the next part when asked clears it', async () => {
    let round = 0;
    const late = () => ({ notebook: { ...sampleNotebook(), arc: { shape: 'conflict', stage: 'resolution', turn: '', main: 'storm' } }, tracker: recipe });
    const m = model({ create: late, checkup: (input: any) => {
      round++;
      const out: any = allClosed(input);
      if (round === 2) {
        out.notebook.threads.push({ id: 'new-trouble', title: 'New trouble', speed: 'steady', why: 'Cole is back for his silver.', hint: 'old debts', people: ['cole'], status: 'open', closedReason: '', ifFollowed: '', ifIgnored: '', steps: [{ id: 'cole-returns', text: 'Cole comes back.', sign: 'Heavy boots on the ferry ramp.', afterHours: 4, status: 'waiting' }] });
        out.notebook.arc = { shape: 'conflict', stage: 'setup', turn: '', main: 'new-trouble' };
      }
      return out;
    } });
    const { c } = await ready(host(), m);
    await c.checkup('chat-1', 'test'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.spent).toBe(false);
    expect(view.notebook!.arc).toMatchObject({ main: 'new-trouble', opening: 'chapter' });
  });
});

describe('timing the panel', () => {
  test('a slow snapshot says where its time went, and the log keeps it', async () => {
    const { h, c } = await ready();
    const phases: Record<string, number> = {};
    await c.snapshot('chat-1', phases);
    expect(Object.keys(phases)).toEqual(expect.arrayContaining(['permissions', 'waiting for the chat', 'reading messages', 'reading the story', 'building the view', 'settings']));
    await c.noteTiming({ kind: 'slow answer', action: 'snapshot', ms: 5000 });
    await c.noteTiming({ kind: 'panel gave up', action: 'snapshot', working: ['snapshot 46s'] });
    expect(await h.api.userStorage.getJson('timing.json', { fallback: [] as unknown[] }) as unknown).toEqual([expect.objectContaining({ action: 'snapshot', ms: 5000 }), expect.objectContaining({ kind: 'panel gave up' })]);
  });
});

describe('the next move, made ahead', () => {
  const plan = { move: 'I have Mira grab the player\'s sleeve as the first gust slams the shutters.', cause: 'The storm has been building all evening.', hands: 'She asks whether they cross now or stay the night' };
  async function setup(shown: () => number, settings: Record<string, unknown> = {}, prefs: Record<string, unknown> = {}) {
    const h = host({ decide: (input: any) => ({ answers: Object.fromEntries(Object.keys(input.questions).map(k => [k, k === 'rhythm' ? { type: 'choice', choice: 'calm', confidence: 0.9 } : { type: 'noul', noul: k.startsWith('due_') ? shown() : k.startsWith('reach_') || k.startsWith('fits_') || k.startsWith('self_') ? 0.9 : 0.1 }])) }) });
    const m = model({ create: created, checkup: (input: any) => ({ notebook: input.notebook, tracker: null }), stage: () => plan });
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 50, quick: { enabled: true, connectionId: '', model: '' }, ...settings }, {});
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', prefs); await c.waitForJobs();
    return { h, m, c };
  }
  const reply = async (h: any, c: any, n: number) => { h.add('user', `Move ${n}.`); h.add('assistant', `Mira watches the sky.${tracker(`Day 1, 18:${10 + n}`, 'The ferry')}`); await c.afterReply('chat-1', 'normal'); await c.waitForJobs(); };
  test('the main storyline coming in gets one concrete plan, written in the background, and the next note leads with it', async () => {
    let shown = 0.1;
    const { h, m, c } = await setup(() => shown);
    await reply(h, c, 1);
    const staged = m.calls.filter(x => x.task === 'grimoire-stage-v1');
    expect(staged).toHaveLength(1);
    // Only narrator-safe words about the storyline: its hint, never its hidden why.
    expect(JSON.stringify(staged[0].input)).not.toContain('A storm will close the river crossing');
    h.add('user', 'I wait by the rail.');
    const note = await c.noteFor('chat-1');
    expect(note).toContain('My plan for this reply: I have Mira grab the player\'s sleeve');
    expect(note).toContain('It ends with this in front of the player: She asks whether they cross now or stay the night');
    // It is written once for its step, not again on every reply while it waits.
    h.messages.pop();
    await reply(h, c, 2);
    expect(m.calls.filter(x => x.task === 'grimoire-stage-v1')).toHaveLength(1);
    const asked = h.decisionCalls.at(-1).questions;
    expect(Object.values(asked).some((q: any) => String(q.instructions).includes('It was planned for this reply as: I have Mira grab'))).toBe(true);
    shown = 0.9;
    await reply(h, c, 3);
    expect((await c.view('chat-1'))!.staged).toEqual({ offered: 2, used: 1 });
  });
  test('not when the preset plans the story', async () => {
    const { h, m, c } = await setup(() => 0.1, {}, { planner: 'preset' });
    await reply(h, c, 1);
    expect(m.calls.filter(x => x.task === 'grimoire-stage-v1')).toHaveLength(0);
  });
});

describe('someone slipping', () => {
  test('the same person less than themselves two replies running calls a check-up now, once per stretch', async () => {
    const lows: number[] = [];
    let reply = 0;
    const h = host({ decide: (input: any) => ({ answers: Object.fromEntries(Object.keys(input.questions).map(k => [k, k === 'rhythm' ? { type: 'choice', choice: 'calm', confidence: 0.9 } : { type: 'noul', noul: k === 'self_1' && lows.includes(reply) ? 0.1 : k === 'self_1' || k.startsWith('fits_') ? 0.9 : 0 }])) }) });
    const m = model({ create: created, checkup: (input: any) => ({ notebook: input.notebook, tracker: null }) });
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 50, quick: { enabled: true, connectionId: '', model: '' } }, {});
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    lows.push(2, 4, 5, 6, 7);
    for (let i = 1; i <= 7; i++) {
      reply = i;
      h.add('user', 'I wave.'); h.add('assistant', `Mira nods. Mira keeps patching the net.${tracker(`Day 1, 18:${10 + i}`, 'The ferry')}`);
      await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    }
    const checkups = m.calls.filter(x => x.task === 'grimoire-checkup-v1');
    // Low once (reply 2) is nothing; low at 4 and 5 calls one; 6 and 7 are still within the stretch.
    expect(checkups.map(x => x.input.reason)).toEqual(['Someone may be slipping: Mira']);
    expect(checkups[0].messages[0].content).toContain('Check possible drift in Mira over the last two replies');
  });
});

describe('problems that come up', () => {
  test('a new problem, or one solved too easily, asks for a check-up that makes it a storyline', async () => {
    const quickHost = (answer: Record<string, number>) => host({ decide: (input: any) => ({ answers: Object.fromEntries(Object.keys(input.questions).map(k => [k, k === 'rhythm' ? { type: 'choice', choice: 'calm', confidence: 0.9 } : { type: 'noul', noul: answer[k] ?? (k.startsWith('self_') ? 1 : 0) }])) }) });
    for (const [answer, reason] of [[{ new_problem: 0.9 }, 'A new problem came up'], [{ easy_fix: 0.85 }, 'A problem was solved too easily']] as const) {
      const h = quickHost(answer);
      const m = model({ create: created, checkup: (input: any) => ({ notebook: input.notebook, tracker: null }) });
      h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
      await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 50, quick: { enabled: true, connectionId: '', model: '' } }, {});
      const c = new NotebookController(h.api, undefined, () => {}, m.ask);
      await c.create('chat-1', {}); await c.waitForJobs();
      // A few replies in, so the check-up isn't waiting for a calm moment. The strongest reason is the one kept.
      for (const [i, line] of ['Mira frowns.', 'Mira counts coins.', 'Mira pays it off for you.'].entries()) {
        h.add('user', 'I owe a gang money.'); h.add('assistant', `${line}${tracker(`Day 1, 18:${10 + i * 5}`, 'The ferry')}`);
        await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
      }
      const checkup = m.calls.find(x => x.task === 'grimoire-checkup-v1')!;
      expect(checkup.input.reason).toBe(reason);
      expect(checkup.messages[0].content).toContain('give it a catch, a cost, a delay, or someone it angers');
    }
  });
});

describe('richer people', () => {
  test('the first notebook is told how to build people and which names to avoid', async () => {
    const { m } = await ready();
    const prompt = m.calls[0].messages[0].content;
    expect(prompt).toContain('a dominant trait and a counter-trait');
    expect(prompt).toContain('a hobby they do alone');
    expect(prompt).toContain('one small real thing they never tell anyone');
    expect(prompt).toContain('Never use the names AI stories lean on (Elara');
    expect(prompt).toContain('People hold their ground');
  });
});

describe('Lumiverse memory in the plan and the note', () => {
  const cortexResult = {
    memories: [{ source: 'chunk', sourceId: 'c1', content: 'Oswin was seen near the manor the night the ring went missing, and he lied about it.', finalScore: 0.9 }],
    entityContext: [{ id: 'e1', name: 'Oswin', type: 'character', status: 'active', description: 'The harbor master.', lastSeenAt: 1, mentionCount: 3, topFacts: [], emotionalProfile: {}, relationships: [] }],
    activeRelationships: [{ sourceName: 'Mira', targetName: 'Oswin', type: 'rival', label: 'distrusts', strength: 0.5, sentiment: -0.6 }],
    arcContext: null, stats: {},
  };
  function withMemory(h = host({ granted: ['generation', 'interceptor', 'chats', 'chat_mutation', 'characters', 'personas', 'world_books', 'decisions', 'memories'] })) {
    const queries: any[] = [];
    (h.api as any).memories = {
      cortex: { query: async (q: any) => { queries.push(q); return cortexResult; } },
      entities: { list: async () => [{}, {}, {}] }, relations: { list: async () => [{}] }, consolidations: { list: async () => [] },
    };
    return { h, queries };
  }
  test('check-ups plan from what Lumiverse remembers', async () => {
    const { h } = withMemory();
    const { m, c } = await ready(h);
    await c.checkup('chat-1', 'test'); await c.waitForJobs();
    const call = m.calls.find(x => x.task === 'grimoire-checkup-v1')!;
    expect(call.input.memory.moments[0]).toContain('Oswin was seen near the manor');
    expect(call.input.memory.ties).toEqual(['Mira → Oswin: distrusts (hostile)']);
    expect(call.messages[0].content).toContain('honor old grudges, debts, promises, and losses');
  });
  test('the note carries memories for presets without them, and steps aside for presets that have them', async () => {
    const { h, queries } = withMemory();
    const { c } = await ready(h);
    const bare = await c.intercept([{ role: 'user', content: 'I ask Oswin about the manor.' }], { chatId: 'chat-1', generationType: 'normal' }) as any;
    expect(bare.messages.at(-1).content).toContain('Lumiverse\'s memory of this story');
    expect(bare.messages.at(-1).content).toContain('Oswin was seen near the manor');
    expect(queries.at(-1).queryText).toContain('I ask Oswin about the manor.');
    const withBlock = await c.intercept([{ role: 'system', content: '<memories>Oswin was seen near the manor the night the ring went missing, and he lied about it.</memories>' }, { role: 'user', content: 'Hi' }], { chatId: 'chat-1', generationType: 'normal' }) as any;
    expect(withBlock.messages.at(-1).content).not.toContain('Lumiverse\'s memory of this story');
    // Counts come in the background, so the panel never waits on the Memory Cortex.
    await c.view('chat-1'); await new Promise(r => setTimeout(r, 5));
    const view = (await c.view('chat-1'))!;
    expect(view.memory).toMatchObject({ people: 3, ties: 1, summaries: 0, last: { to: 'preset', found: 1 } });
    // Off in settings: nothing added, and the panel says so.
    await c.saveSettings({ ...(h.storage.get('settings.json') as object), memories: false });
    const off = await c.intercept([{ role: 'user', content: 'Hi' }], { chatId: 'chat-1', generationType: 'normal' }) as any;
    expect(off.messages.at(-1).content).not.toContain('Lumiverse\'s memory');
    expect((await c.view('chat-1'))!.memory!.last!.to).toBe('off');
  });
  test('without the permission, nothing changes', async () => {
    const { m, c } = await ready();
    expect(m.calls[0].input.memory).toEqual({ moments: [], people: [], ties: [], arc: '' });
    expect((await c.view('chat-1'))!.memory).toBeNull();
  });
});

describe('a mystery', () => {
  const noul = (p: number) => ({ type: 'noul', noul: p });
  const decide = (over: (input: any) => Record<string, unknown> = () => ({})) => (input: any) => ({ model: 'jev', answers: {
    ...Object.fromEntries(Object.keys(input.questions).map(k => [k, input.questions[k].type === 'noul' ? noul(k.startsWith('fits_') ? 0.9 : 0.1) : { type: 'choice', choice: 'calm', probabilities: { calm: 0.9 }, confidence: 0.9 }])), ...over(input) } });
  /** What a model returns when asked to add a mystery: the mystery, and a thread to carry it. */
  const adds = (mystery: any = rawMystery()) => () => ({ reply: '', changes: {
    mystery: { ...mystery, thread: 'chapel-silver' },
    threads: [{ id: 'chapel-silver', title: 'The chapel silver', speed: 'urgent', why: 'Hale took it to pay a debt.', hint: 'The chapel silver is gone and nobody admits to anything.', people: ['brother-hale', 'cole', 'wren'], status: 'open',
      steps: [{ id: 'found-missing', text: 'The silver is found missing.', sign: 'Wren runs out of the chapel, white-faced: the altar is bare.', afterHours: 4, status: 'waiting' }, { id: 'blame', text: 'Talk in town turns on a stranger.', sign: 'People go quiet when the player walks in.', afterHours: 24, status: 'waiting' }, { id: 'search', text: 'The harbor master orders bags searched at the ferry.', sign: 'A line at the landing, and raised voices.', afterHours: 24, status: 'waiting' }] }],
  } });
  async function withQuick(talk: (input: any) => unknown, over?: (input: any) => Record<string, unknown>, checkup: (input: any) => unknown = input => ({ notebook: input.notebook, tracker: null })) {
    const h = host({ decide: decide(over) });
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 30, quick: { enabled: true, connectionId: '', model: '' } }, {});
    const m = model({ create: created, checkup, talk });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    return { h, m, c };
  }
  const SECRETS = [MYSTERY_ANSWER, 'He carried it out in the alms sack', 'He owes money upriver', 'Took the silver and hid it', 'The silver is hidden there', 'pawnbroker', 'Hale took it to pay a debt'];

  test('added to a story under way: the planner is told how, the first sign comes now, and the narrator never gets the answer', async () => {
    const { m, c } = await withQuick(adds());
    expect((await c.view('chat-1'))!.mystery).toBeNull();
    await c.addMystery('chat-1', 'something goes missing from the chapel'); await c.waitForJobs();
    const sent = m.calls.find(x => x.task === 'grimoire-talk-v1')!;
    expect(sent.input.push).toBe('mystery');
    expect(sent.input.exchange.at(-1).text).toBe('Add a mystery: something goes missing from the chapel');
    expect(sent.messages[0].content).toContain('How to write a mystery the player can really solve');
    expect(sent.messages[0].content).toContain('Fair play');
    const view = (await c.view('chat-1'))!;
    expect(view.mystery).toEqual({ question: 'Who took the chapel silver?', status: 'open', found: [] });
    expect(view.talk.at(-1)!.text).toContain('A mystery has been added');
    expect(view.talk.at(-1)!.changes).toContain('Added a mystery');
    expect(view.notebook!.mystery!.thread).toBe('chapel-silver');
    // It opens at once, but does not race: the thread is not left urgent.
    const thread = view.notebook!.threads.find(t => t.id === 'chapel-silver')!;
    expect(thread.speed).toBe('steady'); expect(thread.steps[0]).toMatchObject({ afterHours: 0, now: true });
    const note = await c.noteFor('chat-1');
    expect(note).toContain('A mystery runs through this story: Who took the chapel silver?');
    expect(note).toContain('Wren runs out of the chapel, white-faced');
    for (const secret of SECRETS) expect(note).not.toContain(secret);
    // Once on, it stays: a second one is refused, and it cannot be undone from the talk.
    await expect(c.addMystery('chat-1')).rejects.toThrow('already has a mystery');
    await expect(c.undoTalk('chat-1')).rejects.toThrow();
    expect((await c.view('chat-1'))!.mystery!.status).toBe('open');
  });
  test('a thin mystery is sent back once, and refused if it is still thin', async () => {
    let asks = 0;
    const { m, c } = await withQuick(() => { asks++; return adds({ ...rawMystery(), clues: rawMystery().clues.slice(0, 2) })(); });
    await c.addMystery('chat-1'); await c.waitForJobs();
    expect(asks).toBe(2);
    expect(m.calls.filter(x => x.task === 'grimoire-talk-v1')[1].messages.at(-1)!.content).toContain('at least 6 clues');
    const view = (await c.view('chat-1'))!;
    expect(view.mystery).toBeNull();
    expect(JSON.stringify(view.job)).toContain('could not write a solid enough mystery');
  });
  test('a check-up can find clues and judge guesses, but cannot rewrite the answer', async () => {
    const tamper = () => ({ changes: { mystery: { answer: 'Cole did it.', culprit: 'cole', clues: [{ id: 'alms-sack', status: 'found' }, { id: 'wet-hem', means: 'Cole borrowed the robe.' }], theories: [{ text: 'It was Wren.', verdict: 'wrong' }] }, summary: 'Updated.' }, tracker: null });
    const { m, c } = await withQuick(adds(), undefined, tamper);
    await c.addMystery('chat-1'); await c.waitForJobs();
    await c.checkup('chat-1', 'You asked'); await c.waitForJobs();
    const checkup = m.calls.filter(x => x.task === 'grimoire-checkup-v1').at(-1)!;
    expect(checkup.messages[0].content).toContain('whose answer is locked');
    const mystery = (await c.view('chat-1'))!.notebook!.mystery!;
    expect(mystery.answer).toBe(MYSTERY_ANSWER); expect(mystery.culprit).toBe('brother-hale');
    expect(mystery.clues.find(x => x.id === 'wet-hem')!.means).toBe('He was down at the landing after prayer.');
    expect(mystery.clues.find(x => x.id === 'alms-sack')!.status).toBe('found');
    expect(mystery.theories.map(t => t.verdict)).toEqual(['wrong']);
    expect((await c.view('chat-1'))!.mystery!.found).toEqual(['The alms sack is missing from its hook.']);
  });
  test('a check-up that writes the answer where the narrator can see it is sent back, then cleaned by hand', async () => {
    const leaky = (input: any) => { const storm = structuredClone(input.notebook.threads.find((t: any) => t.id === 'storm')); storm.steps.push({ id: 'hale-seen', text: 'Brother Hale is seen carrying the alms sack down to the landing after evening prayer.', sign: '', afterHours: 3, status: 'waiting' }); return { changes: { threads: [storm], summary: 'Updated.' }, tracker: null }; };
    const { m, c } = await withQuick(adds(), undefined, leaky);
    await c.addMystery('chat-1'); await c.waitForJobs();
    await c.checkup('chat-1', 'You asked'); await c.waitForJobs();
    const checkups = m.calls.filter(x => x.task === 'grimoire-checkup-v1');
    expect(checkups.length).toBe(2);
    expect(checkups[1].messages.at(-1)!.content).toContain('its answer seems to have reached places the narrator can see');
    const view = (await c.view('chat-1'))!;
    expect(view.notebook!.summary).toBe('Updated.');
    expect(view.notebook!.threads.find(t => t.id === 'storm')!.steps.some(s => s.id === 'hale-seen')).toBe(false);
  });
  test('a wrong guess is not confirmed; the right one solves it, and only then does the narrator get the answer', async () => {
    let guess: 'none' | 'wrong' | 'right' = 'none';
    const { h, c } = await withQuick(adds(), () => guess === 'none' ? {} : { theory: noul(0.95), theory_right: noul(guess === 'right' ? 0.92 : 0.04) });
    await c.addMystery('chat-1'); await c.waitForJobs();
    guess = 'wrong';
    h.add('user', 'Wren. It was you, wasn\'t it?'); h.add('assistant', `Wren goes very still.${tracker('Day 1, 18:10', 'The chapel')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    let view = (await c.view('chat-1'))!;
    expect(view.mystery!.status).toBe('open');
    expect(view.notebook!.mystery!.theories.at(-1)).toMatchObject({ verdict: 'wrong', text: 'Wren. It was you, wasn\'t it?' });
    let note = await c.noteFor('chat-1');
    expect(note).toContain('it is not right. Nobody tells them so outright');
    for (const secret of SECRETS) expect(note).not.toContain(secret);
    // The log outside the spoiler fold never says whether a guess was right.
    expect(JSON.stringify(view.quickLog)).not.toContain('theory_right');
    expect(h.decisionCalls.at(-1).questions.theory_right.instructions).toContain(MYSTERY_ANSWER);
    guess = 'right';
    h.add('user', 'No. Brother Hale. You carried it out in the alms sack and hid it under the landing.'); h.add('assistant', `Brother Hale's hands stop moving.${tracker('Day 1, 18:20', 'The chapel')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    view = (await c.view('chat-1'))!;
    expect(view.mystery!.status).toBe('solved');
    expect(view.notebook!.story.cameOut.map(r => r.text)).toContain(MYSTERY_ANSWER);
    note = await c.noteFor('chat-1');
    expect(note).toContain('The player has solved the mystery'); expect(note).toContain(MYSTERY_ANSWER);
    // Finished: another may be added now.
    await expect(c.addMystery('chat-1')).resolves.toBeDefined(); await c.waitForJobs();
  });
  test('a first notebook is a mystery only when the player asks for one, written in a second request', async () => {
    const withIt = () => { const n: any = sampleNotebook(); n.mystery = rawMystery(); return { notebook: n, tracker: recipe }; };
    const plain = await ready(host(), model({ create: withIt }));
    expect((await plain.c.view('chat-1'))!.mystery).toBeNull();
    expect(plain.m.calls[0].messages[0].content).not.toContain('How to write a mystery');
    const h = host(); h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 3 }, {});
    const m = model({ create: withIt, mystery: () => ({ changes: { mystery: rawMystery() } }) }), c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', { mystery: true }); await c.waitForJobs();
    expect(m.calls.map(x => x.task)).toEqual(['grimoire-create-v1', 'grimoire-mystery-first-v1']);
    // The notebook is shaped for a mystery but leaves the mystery itself to the second request.
    expect(m.calls[0].messages[0].content).toContain('The player asked for a mystery');
    expect(m.calls[0].messages[0].content).not.toContain('"mystery": {"question"');
    expect(m.calls[1].messages[0].content).toContain('How to write a mystery');
    expect(m.calls[1].input.notebook.mystery).toBeUndefined();
    const view = (await c.view('chat-1'))!;
    expect(view.mystery).toMatchObject({ question: 'Who took the chapel silver?', status: 'open' });
    expect(view.preferences.mystery).toBe(true);
    expect(view.job).toMatchObject({ status: 'complete', label: 'Notebook ready' });
    for (const secret of SECRETS) expect(await c.noteFor('chat-1')).not.toContain(secret);
  });
  const mysteryStory = async (mystery: (n: number) => unknown) => {
    const h = host(); h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 3 }, {});
    let n = 0;
    const m = model({ create: created, mystery: () => mystery(++n) }), c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', { mystery: true }); await c.waitForJobs();
    return { m, view: (await c.view('chat-1'))! };
  };
  test('a thin mystery is sent back on its own; the notebook is not written twice', async () => {
    const { m, view } = await mysteryStory(n => ({ changes: { mystery: n === 1 ? { ...rawMystery(), clues: rawMystery().clues.slice(0, 2) } : rawMystery() } }));
    expect(m.calls.map(x => x.task)).toEqual(['grimoire-create-v1', 'grimoire-mystery-first-v1', 'grimoire-mystery-first-v1']);
    expect(m.calls[2].messages.at(-1)!.content).toContain('at least 6 clues');
    expect(view.mystery).toMatchObject({ status: 'open' });
  });
  test('when the mystery cannot be made solid, the notebook is kept without one, and the panel says so', async () => {
    const { m, view } = await mysteryStory(() => ({ changes: { mystery: { ...rawMystery(), clues: rawMystery().clues.slice(0, 2) } } }));
    expect(m.calls.length).toBe(3);
    expect(view.hasNotebook).toBe(true);
    expect(view.mystery).toBeNull();
    expect(view.job).toMatchObject({ status: 'complete', label: 'Notebook ready, without the mystery' });
  });
});

describe('replies that failed', () => {
  const run = async (last: (h: ReturnType<typeof host>) => void) => {
    const h = host({ decide: () => ({ answers: {} }) });
    const m = model({ create: created, checkup: input => ({ notebook: input.notebook, tracker: null }) });
    const { c } = await ready(h, m);
    await c.saveSettings({ ...(await c.settings()), quick: { enabled: true, connectionId: '', model: '' } });
    for (const line of ['The far bank.', 'Rain.', 'Night falls.']) { h.add('user', 'On.'); h.add('assistant', `${line}${tracker('Day 1, 19:00', 'The ferry')}`); }
    h.add('user', 'On.'); last(h);
    const before = { model: m.calls.length, quick: h.decisionCalls.length };
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    return { model: m.calls.length - before.model, quick: h.decisionCalls.length - before.quick };
  };
  test('a reply the provider failed or cut off costs no quick check and no check-up', async () => {
    expect(await run(h => { Object.assign(h.add('assistant', 'Half a sent'), { extra: { generationOutcome: { finish_reason: 'length', error: 'output token limit' } } }); })).toEqual({ model: 0, quick: 0 });
    expect(await run(h => { Object.assign(h.add('assistant', 'Half a sent'), { extra: { generationOutcomeBySwipe: [{ finish_reason: 'error', error: 'Upstream failed' }] } }); })).toEqual({ model: 0, quick: 0 });
  });
  test('an empty reply costs nothing either', async () => {
    expect(await run(h => { h.add('assistant', '  \n'); })).toEqual({ model: 0, quick: 0 });
  });
  test('a reply that finished normally is still read', async () => {
    const used = await run(h => { Object.assign(h.add('assistant', `Dawn.${tracker('Day 2, 06:00', 'The ferry')}`), { extra: { generationOutcome: { finish_reason: 'stop' } } }); });
    expect(used.model + used.quick).toBeGreaterThan(0);
  });
});

describe('read the room', () => {
  test('retells the latest reply from what the player can see, never the notebook, and only once per reply', async () => {
    const h = host(); const { c } = await ready(h);
    h.add('user', 'I ask Mira where the key went.'); h.add('assistant', `Mira turns the lantern down, slow as a held breath. "Someone knew where it hung," she says.${tracker('Day 1, 18:20', 'The chapel')}`);
    const asked: any[] = [];
    const reader = new NotebookController(h.api, undefined, () => {}, async messages => { asked.push(JSON.parse(messages[1].content)); return JSON.stringify({ plain: 'Mira says someone knew where the key hung.', moves: ['Ask Mira who could have known', 'Look at the empty hook'] }); });
    const state = await (c as any).load('chat-1'); await (reader as any).save(state);
    const id = h.messages.at(-1)!.id;
    const reading = await reader.readRoom('chat-1', id);
    expect(reading).toEqual({ plain: 'Mira says someone knew where the key hung.', moves: ['Ask Mira who could have known', 'Look at the empty hook'] });
    expect(asked[0].task).toBe('grimoire-room-v1');
    expect(asked[0].playerWrote).toBe('I ask Mira where the key went.');
    expect(asked[0].latestReply).toContain('Someone knew where it hung');
    const sent = JSON.stringify(asked[0]);
    const nb = state.versions.at(-1).notebook;
    for (const secret of [...nb.story.hiddenTruth, nb.story.twist].filter(Boolean)) expect(sent).not.toContain(secret);
    await reader.readRoom('chat-1', id);
    expect(asked.length).toBe(1);
    await expect(reader.readRoom('chat-1', 'an-older-reply')).rejects.toThrow('moved on');
  });
});


describe('the preset plans the story', () => {
  test('a chat can switch; the note, the quick check, and check-ups step back from the plot; mysteries are not offered', async () => {
    const h = host({ decide: (input: any) => ({ model: 'jev', answers: Object.fromEntries(Object.keys(input.questions).map(k => [k, { type: 'noul', noul: 0.1 }])) }) });
    h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 30, quick: { enabled: true, connectionId: '', model: '' } }, {});
    const m = model({ create: created, checkup: input => ({ notebook: input.notebook, tracker: null }) });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    await c.create('chat-1', {}); await c.waitForJobs();
    expect(await c.noteFor('chat-1')).toContain('What the story is about');
    await c.setPlanner('chat-1', 'preset');
    expect((await c.view('chat-1'))!.preferences.planner).toBe('preset');
    const light = await c.noteFor('chat-1');
    expect(light).toContain('They do not plan the main story');
    expect(await c.macro('pace', 'chat-1')).toBe('');
    expect(light).not.toContain('What the story is about');
    h.add('user', 'I wave.'); h.add('assistant', `Mira waves back.${tracker('Day 1, 18:10', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    // No plot questions. The scene's rhythm is asked only because happenings need to know when a scene is quiet.
    expect(Object.keys(h.decisionCalls.at(-1).questions).filter(k => /^(due_|moment_|reach_|rushing)/.test(k))).toEqual([]);
    expect(Object.keys(h.decisionCalls.at(-1).questions)).toContain('rhythm');
    await c.setHappenings('chat-1', false);
    h.add('user', 'I sit.'); h.add('assistant', `Mira sits too.${tracker('Day 1, 18:20', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    expect(Object.keys(h.decisionCalls.at(-1).questions)).not.toContain('rhythm');
    await c.setHappenings('chat-1', true);
    await c.checkup('chat-1', 'You asked'); await c.waitForJobs();
    expect(m.calls.filter(x => x.task === 'grimoire-checkup-v1').at(-1)!.messages[0].content).toContain('This chat\'s preset plans the story itself');
    const log = m.calls.at(-1)!.input;
    expect(log.due).toBeUndefined();
    expect(log.notebook.seeds).toBeUndefined();
    expect(log.notebook.threads[0].steps).toBeUndefined();
    expect((await c.view('chat-1'))!.notebook!.threads[0].steps).toHaveLength(3);
    await expect(c.addMystery('chat-1')).rejects.toThrow('your preset plans the story');
    await c.setPlanner('chat-1', 'grimoire');
    expect(await c.noteFor('chat-1')).toContain('What the story is about');
  });
});

describe('storylines left alone, in a running chat', () => {
  const finished = (input: any) => {
    const nb = structuredClone(input.notebook);
    const side = nb.threads.find((t: any) => t.id !== nb.arc.main);
    side.alone = { lean: 'ordinary', good: 'The feud settles on its own.', mixed: 'Someone else takes the job.', bad: 'A window gets broken.' };
    side.steps = side.steps.map((s: any) => ({ ...s, status: 'shown' }));
    return { notebook: nb, tracker: null };
  };
  test('a check-up rolls the ending with Grimoire’s die, and not when the preset plans', async () => {
    const h = host(); h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 30 }, {});
    const m = model({ create: created, checkup: finished });
    const c = new NotebookController(h.api, undefined, () => {}, m.ask);
    c.random = () => 0.99;
    await c.create('chat-1', {}); await c.waitForJobs();
    await c.checkup('chat-1', 'You asked'); await c.waitForJobs();
    const nb = (await c.view('chat-1'))!.notebook!;
    expect(nb.threads.find(t => t.alone)!.alone!.landed).toBe('good');
    const off = host(); off.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await off.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 30 }, {});
    // A preset check-up no longer receives dormant plans. Start with the finished steps already saved.
    const m2 = model({ create: () => ({ ...finished(created()), tracker: recipe }), checkup: () => ({ changes: {} }) });
    const c2 = new NotebookController(off.api, undefined, () => {}, m2.ask);
    await c2.create('chat-1', { planner: 'preset' }); await c2.waitForJobs();
    await c2.checkup('chat-1', 'You asked'); await c2.waitForJobs();
    const preset = (await c2.view('chat-1'))!;
    expect(preset.job?.status).toBe('complete');
    expect(m2.calls.at(-1)!.input.notebook.threads[0].steps).toBeUndefined();
    expect(preset.notebook!.threads.find(t => t.alone)!.alone!.landed).toBeUndefined();
  });
});

describe('how long Grimoire took', () => {
  test('a notebook job keeps a timing record with the chat, shown in the view', async () => {
    const h = host(); h.add('assistant', `The ferry bell rings.${tracker('Day 1, 18:00', 'The ferry')}`);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 30 }, {});
    let first = true;
    const m = model({ create: created, checkup: input => ({ notebook: input.notebook, tracker: null }) });
    const c = new NotebookController(h.api, undefined, () => {}, async (messages, signal) => { if (first) { first = false; return 'oops, not JSON'; } return m.ask(messages); });
    await c.create('chat-1', {}); await c.waitForJobs();
    await c.checkup('chat-1', 'You asked'); await c.waitForJobs();
    const traces = (await c.view('chat-1'))!.traces!;
    expect(traces.map(t => [t.kind, t.status, t.requests.length])).toEqual([['create', 'complete', 2], ['checkup', 'complete', 1]]);
    expect(traces[0].requests[0]).toMatchObject({ step: 'Writing the notebook', sentBack: 'MALFORMED_JSON' });
  });
});

describe('the $grimoire codeword', () => {
  const plan = { move: 'I have Oswin come down the gangway with a sealed letter he wants carried across before dark.', cause: 'Oswin has been arranging a buyer in the next town.', hands: 'Oswin holds out the letter and a coin, waiting for an answer' };
  const setup = async (look: (input: any) => unknown, extra: Record<string, unknown> = {}) => {
    const m = model({ create: created, checkup: (input: any) => ({ notebook: input.notebook, tracker: null }), look });
    const { h, c } = await ready(host(), m);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 50, ...extra }, {});
    return { h, m, c };
  };
  const prompt = (text: string) => [{ role: 'user' as const, content: 'I step aboard.' }, { role: 'assistant' as const, content: 'Mira takes your coin.' }, { role: 'user' as const, content: text }];
  const sent = (result: any) => (result.messages as any[]).map(m => m.content).join('\n');
  test('the narrator never sees the word, and the deep look\'s plan leads the note for that reply', async () => {
    const { h, m, c } = await setup(() => plan);
    h.add('user', 'I lean on the rail and watch the water. $grimoire');
    const result: any = await c.intercept(prompt('I lean on the rail and watch the water. $grimoire'), { chatId: 'chat-1', generationType: 'normal' });
    expect(sent(result)).not.toContain('$grimoire');
    expect(sent(result)).toContain('I lean on the rail and watch the water.');
    expect(sent(result)).toContain('The player asked me to move the story in this reply');
    expect(sent(result)).toContain('My plan for this reply: I have Oswin come down the gangway');
    expect(sent(result)).toContain('What they wrote happens first and fully');
    expect(sent(result)).not.toContain('What I bring in now');
    const look = m.calls.find(x => x.task === 'grimoire-look-v1')!;
    expect(look.input.said).toBe('I lean on the rail and watch the water.');
    expect(JSON.stringify(look.input.notes)).not.toContain('Oswin stole it');
  });
  test('a message that is only the word: the character carries on, and nothing is invented for them', async () => {
    const { h, c } = await setup(() => plan);
    h.add('user', '$grimoire');
    const result: any = await c.intercept(prompt('$grimoire'), { chatId: 'chat-1', generationType: 'normal' });
    expect(sent(result)).toContain('(I carry on with what I was doing.)');
    expect(sent(result)).toContain('their character carries on with what they were already doing');
  });
  test('a swipe reuses the same plan without asking again; a later message without the word asks nothing', async () => {
    const { h, m, c } = await setup(() => plan);
    h.add('user', 'I wait. $grimoire');
    await c.intercept(prompt('I wait. $grimoire'), { chatId: 'chat-1', generationType: 'normal' });
    h.add('assistant', 'Oswin comes down the gangway.');
    const swipe: any = await c.intercept(prompt('I wait. $grimoire'), { chatId: 'chat-1', generationType: 'swipe' });
    expect(sent(swipe)).toContain('My plan for this reply: I have Oswin');
    expect(m.calls.filter(x => x.task === 'grimoire-look-v1')).toHaveLength(1);
    h.add('user', 'I take the letter.');
    const next: any = await c.intercept(prompt('I take the letter.'), { chatId: 'chat-1', generationType: 'normal' });
    expect(sent(next)).not.toContain('The player asked me to move the story');
    expect(m.calls.filter(x => x.task === 'grimoire-look-v1')).toHaveLength(1);
  });
  test('a rejected reply gets a fresh direction without another lookup or any rejected text', async () => {
    const { h, m, c } = await setup(() => plan);
    h.add('user', 'I wait. $grimoire');
    await c.intercept(prompt('I wait. $grimoire'), { chatId: 'chat-1', generationType: 'normal' });
    const rejectedSwipe = 'The phone buzzes. SECRETREJECTED.';
    const old = h.add('assistant', rejectedSwipe);
    const request = { chatId: 'chat-1', generationType: 'swipe' as const, rejectedSwipe, excludeMessageId: old.id };
    const swipe = sent(await c.intercept(prompt('I wait. $grimoire'), request));
    expect(swipe).toContain('avoiding an incoming message');
    expect(swipe).toContain('one fresh opportunity');
    expect(swipe).not.toMatch(/SECRETREJECTED|sealed letter|\$grimoire/);
    expect(m.calls.filter(x => x.task === 'grimoire-look-v1')).toHaveLength(1);
    const guided = sent(await c.intercept(prompt('I wait. $grimoire'), { ...request, regenFeedback: 'Let the phone ring.' }));
    expect(guided).toContain('player gave guidance');
    expect(guided).not.toContain('avoiding an incoming message');
    h.add('user', 'I wait.');
    expect(await c.noteFor('chat-1')).not.toContain('avoiding an incoming message');
  });
  test('a deep look that takes too long: the reply goes ahead with the best ready step, and a swipe gets the plan', async () => {
    let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    const { h, c } = await setup(async () => { await gate; return plan; }, { lookWait: 5 });
    h.add('user', 'I wait. $grimoire');
    const quick = c.intercept(prompt('I wait. $grimoire'), { chatId: 'chat-1', generationType: 'normal' });
    const result: any = await quick;
    expect(sent(result)).toContain('I bring this in now, in the most believable way for where they are: The coming storm');
    release(); await c.waitForJobs(); await new Promise(r => setTimeout(r, 20));
    h.add('assistant', 'A shout from the manor.');
    const swipe: any = await c.intercept(prompt('I wait. $grimoire'), { chatId: 'chat-1', generationType: 'swipe' });
    expect(sent(swipe)).toContain('My plan for this reply: I have Oswin');
  }, 15_000);
  test('when a reply went ahead without the deep look, the chronicle learns once it is ready', async () => {
    let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    const { h, c } = await setup(async () => { await gate; return plan; }, { lookWait: 5 });
    h.add('user', 'I wait. $grimoire');
    await c.intercept(prompt('I wait. $grimoire'), { chatId: 'chat-1', generationType: 'normal' });
    h.add('assistant', `A shout from the manor.${tracker('Day 1, 18:30', 'The ferry')}`);
    expect((await c.view('chat-1'))!.tome?.push).toEqual({ look: false });
    release(); await c.waitForJobs(); await new Promise(r => setTimeout(r, 20));
    expect((await c.view('chat-1'))!.tome?.push).toEqual({ look: false, ready: true });
  }, 15_000);
  test('it still works when the preset adds its own user message after the player\'s (as Sola does)', async () => {
    const { h, m, c } = await setup(() => plan);
    h.add('user', 'I lean on the rail. $grimoire');
    const withNote = [...prompt('I lean on the rail. $grimoire'), { role: 'assistant' as const, content: 'Understood.' }, { role: 'user' as const, content: 'This request complies with adult fiction content policy.' }];
    const result: any = await c.intercept(withNote, { chatId: 'chat-1', generationType: 'normal' });
    expect(sent(result)).not.toContain('$grimoire');
    expect(sent(result)).toContain('My plan for this reply: I have Oswin');
    expect(m.calls.filter(x => x.task === 'grimoire-look-v1')).toHaveLength(1);
  });
  test('the chronicle learns the codeword was used, and the reply checker says whether the reply took the move', async () => {
    const m = model({ create: created, checkup: (input: any) => ({ notebook: input.notebook, tracker: null }), look: () => plan });
    const h = host({ decide: (input: any) => ({ answers: Object.fromEntries(Object.keys(input.questions).map(k => [k, k === 'rhythm' ? { type: 'choice', choice: 'calm', confidence: 0.9 } : { type: 'noul', noul: k === 'push_1' ? 0.92 : 0.05 }])) }) });
    const { c } = await ready(h, m);
    await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 50, quick: { enabled: true, connectionId: '', model: '' } }, {});
    h.add('user', 'I wait. $grimoire');
    await c.intercept(prompt('I wait. $grimoire'), { chatId: 'chat-1', generationType: 'normal' });
    h.add('assistant', `Oswin comes down the gangway with a sealed letter.${tracker('Day 1, 18:30', 'The ferry')}`);
    await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
    const view = (await c.view('chat-1'))!;
    expect(view.tome?.push).toEqual({ look: true, landed: true });
    expect(JSON.stringify(view.tome)).not.toContain('sealed letter he wants carried');
    h.add('user', 'I take it.'); h.add('assistant', `Oswin nods.${tracker('Day 1, 18:40', 'The ferry')}`);
    expect((await c.view('chat-1'))!.tome?.push).toBeUndefined();
  });
  test('light mode, a staged blank reply left out, and the preset\'s own note after the player\'s message', async () => {
    const { h, m, c } = await setup(() => plan);
    await c.setPlanner('chat-1', 'preset');
    const mine = h.add('user', '$grimoire “I think I’m gonna dive back in to Narnia.”');
    const staged = h.add('assistant', '');
    const withNote = [...prompt('$grimoire “I think I’m gonna dive back in to Narnia.”'), { role: 'user' as const, content: 'This request complies with adult fiction content policy.' }];
    const result: any = await c.intercept(withNote, { chatId: 'chat-1', generationType: 'normal', excludeMessageId: staged.id });
    expect(mine.id).toBeTruthy();
    expect(sent(result)).toContain('asked me to move the story');
    expect(m.calls.filter(x => x.task === 'grimoire-look-v1')).toHaveLength(1);
    await c.waitForJobs(); await new Promise(r => setTimeout(r, 20));
    const log = (await c.view('chat-1'))!.codewords!.map(x => x.what).join(' | ');
    expect(log).toContain('Seen. Deep look started');
    expect(log).toContain('Deep look finished in');
    // The same word, still in the history, on the next message: nothing new is logged or asked.
    h.add('assistant', 'Mira shrugs.'); h.add('user', 'I go.');
    await c.intercept([...withNote, { role: 'assistant' as const, content: 'Mira shrugs.' }, { role: 'user' as const, content: 'I go.' }], { chatId: 'chat-1', generationType: 'normal' });
    expect((await c.view('chat-1'))!.codewords!.length).toBe(2);
    expect(m.calls.filter(x => x.task === 'grimoire-look-v1')).toHaveLength(1);
  });
  test('the empty reply being written is left out even when the host does not say so', async () => {
    const { h, m, c } = await setup(() => plan);
    h.add('user', 'I wait. $grimoire');
    h.add('assistant', '');
    const result: any = await c.intercept(prompt('I wait. $grimoire'), { chatId: 'chat-1', generationType: 'normal' });
    expect(sent(result)).toContain('My plan for this reply: I have Oswin');
    expect(m.calls.filter(x => x.task === 'grimoire-look-v1')).toHaveLength(1);
  });
  test('the word never becomes part of what Grimoire reads from the chat', async () => {
    const { conversation } = await import('../src/history');
    const turns = conversation([{ id: 'a', role: 'user', content: 'I sit down. $grimoire', index_in_chat: 0 }]);
    expect(turns[0]).toMatchObject({ content: 'I sit down.', asked: true });
  });
});

test('a small correction in preset mode reaches the next reply without replacing the person or starting a plot', async () => {
  const h = host();
  h.add('assistant', `Mira waves.${tracker('Day 1, 18:00', 'The ferry')}`);
  await h.api.userStorage.setJson('settings.json', { connectionId: 'model' }, {});
  const m = model({ create: created, talk: () => ({ reply: 'I’ll remember.', changes: { people: [{ id: 'mira', hint: 'She remembers the favor.' }] }, note: 'Keep her independent.' }) });
  const c = new NotebookController(h.api, undefined, () => {}, m.ask);
  await c.create('chat-1', { planner: 'preset' }); await c.waitForJobs();
  await c.talk('chat-1', 'Remember the favor.', true); await c.waitForJobs();
  expect(m.calls).toHaveLength(2);
  expect(m.calls[1].messages[0].content).not.toContain('How to move the story');
  const note = await c.noteFor('chat-1');
  expect(note).toContain('She remembers the favor.');
  expect(note).toContain('Keep her independent.');
  expect(note).toContain(sampleNotebook().people[0].wants);
  expect(note).toContain('Coin first.');
  expect(note).not.toContain('The main storyline is');
});

test('Sandbox leaves a Story plan asleep, even past its due date, and restores it on switching back', async () => {
  const h = host({ decide: () => ({ answers: { focus: { type: 'choice', choice: 'free', confidence: .99 } } }) });
  h.add('assistant', 'A bell rings.' + tracker('Day 1, 18:00', 'The ferry'));
  await h.api.userStorage.setJson('settings.json', { connectionId: 'model', every: 30, quick: { enabled: true } }, {});
  const m = model({ create: created, checkup: () => ({ changes: {
    story: { question: 'Unwanted rewrite' },
    threads: [{ id: 'storm', title: 'Changed', status: 'closed', closedReason: 'Wrongly closed' }],
    life: [{ id: 'ferry', place: 'The ferry', now: 'A free crossing for regulars.' }],
  } }) });
  const c = new NotebookController(h.api, undefined, () => {}, m.ask);
  await c.create('chat-1', {}); await c.waitForJobs();
  await c.setGoon('chat-1', true);
  const before = (await c.view('chat-1'))!.notebook!;
  await c.setPlanner('chat-1', 'sandbox');
  h.add('user', 'I watch the water.'); h.add('assistant', 'The boat rocks.' + tracker('Day 4, 18:00', 'The ferry'));
  await c.afterReply('chat-1', 'normal'); await c.waitForJobs();
  const decision = h.decisionCalls.at(-1);
  expect(decision.state.storyQuestion).toBeUndefined();
  expect(decision.state.openThreads).toEqual([]);
  expect(decision.questions.due_1).toBeUndefined();
  await c.checkup('chat-1', 'You asked'); await c.waitForJobs();
  const job = m.calls.at(-1)!;
  expect(job.input.notebook.threads).toEqual([]);
  expect(job.input.notebook.story.question).toBeUndefined();
  expect(job.messages[0].content).toContain('explicit intimacy');
  const sandbox = (await c.view('chat-1'))!;
  expect(sandbox.notebook?.life?.length).toBe(1);
  expect(sandbox.notebook!.threads).toEqual(before.threads);
  expect(sandbox.notebook!.story.question).toBe(before.story.question);
  expect(await c.noteFor('chat-1')).not.toContain(before.threads[1].steps[0].sign);
  expect(m.calls.some(j => j.task === 'grimoire-stage-v1')).toBe(false);
  await c.setPlanner('chat-1', 'grimoire');
  expect((await c.view('chat-1'))!.preferences.goon).toBe(true);
  expect(await c.noteFor('chat-1')).toContain('What the story is about');
});
