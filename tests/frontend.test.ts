import { afterEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import { createRpc, nextPace, setup } from '../src/frontend';
import { stamp, validateNotebook } from '../src/notebook';
import type { Snapshot } from '../src/types';
import { MYSTERY_ANSWER, rawMystery, sampleNotebook } from './fixtures';
import { mysteryView } from '../src/mystery';
import { tidyNotebook } from '../src/tidy';
import { markStories } from '../src/badges';
import { buildTome } from '../src/tome';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const fn of cleanups.splice(0)) fn(); });
const tick = (ms = 10) => new Promise(r => setTimeout(r, ms));

const storyList = [{ chatId: 'chat-9', character: 'Riley', chatName: 'Comic-Con', playedAt: Date.now() - 3_600_000, enabled: true }, { chatId: 'chat-8', character: 'Mira', chatName: 'Low Water', playedAt: Date.now() - 86_400_000 * 2, enabled: false }];
function harness(chat: Partial<NonNullable<Snapshot['chat']>> | null = {}, settings: Partial<Snapshot['settings']> = {}) {
  const window = new Window({ url: 'https://lumiverse.example/' });
  Object.assign(globalThis, { document: window.document });
  const root = window.document.createElement('div'), bar = window.document.createElement('div'), landing = window.document.createElement('div'), bubble = window.document.createElement('div');
  bubble.setAttribute('data-message-id', 'msg-1');
  window.document.body.append(root, bar, landing, bubble);
  const opened: Array<{ ref: unknown; params: unknown }> = [];
  const state: Snapshot = {
    version: '0.1.0', permissions: ['generation', 'interceptor', 'chats', 'characters'], notice: '',
    connections: [{ id: 'model', name: 'Writer', model: 'm' }],
    settings: { connectionId: 'model', backupId: '', maxOutputTokens: 16000, reasoningMode: 'inherit', every: 8, quick: { enabled: false, connectionId: '', model: '' }, wait: 'medium', homeList: true, intimate: 'protect', memories: true, ...settings },
    decisions: { available: true, reason: '', connections: [{ id: 'dec', name: 'Jev', provider: 'typesafe', model: '~typesafe/jev-latest', isDefault: true }] },
    chat: chat === null ? null : { chatId: 'chat-1', name: 'Low Water', supported: true, reason: '', enabled: true, pace: 'auto', preferences: { tone: 'balanced', twist: true, shape: 'auto', lockShape: false, size: 'auto' }, hasNotebook: true,
      summary: 'Notebook updated after the tavern.', clock: { day: 2, hour: 21, label: '' }, clockText: 'Day 2, 21:00', sources: { day: 'notebook', hour: 'notebook', exact: false }, checks: [],
      needsCheck: '', job: null, updatedAt: Date.now(), repliesSinceCheck: 2, skipHours: 0, notebook: stamp(validateNotebook(sampleNotebook()), 40), behind: false, earlierParts: 0, quick: null, dueIds: [], skipOffer: null, glance: null, reworking: false, talk: [], notes: [], quickLog: [], canUndo: false, spent: false, follow: null, recap: '', ...chat },
  };
  const requests: Array<{ action: string; input: any }> = [];
  let receive: (m: unknown) => void = () => {};
  const extras: string[] = [];
  const ctx = {
    ui: { registerDrawerTab: () => ({ root, tabId: 'g', setBadge: () => {}, onActivate: () => () => {}, activate: () => {}, destroy: () => {} }),
      registerInputBarAction: () => ({ actionId: 'a', onClick: () => () => {}, destroy: () => {}, setLabel: (l: string) => extras.push(l), setSubtitle: () => {}, setEnabled: () => {} }), mount: (point: string) => point === 'landing_hero' ? landing : bar },
    dom: {
      addStyle: () => () => {},
      findMessageElement: (id: string) => (bubble.getAttribute('data-message-id') === id ? bubble : null) as unknown as Element | null,
      inject: (target: Element, html: string) => { const wrap = window.document.createElement('div'); wrap.innerHTML = html; const child = (wrap.firstElementChild ?? wrap) as unknown as Element; target.append(child as never); return child; },
      uninject: (wrapper: Element) => { wrapper.remove(); },
    }, events: { on: () => () => {} }, getActiveChat: () => ({ chatId: chat === null ? null : 'chat-1', characterId: 'card' }), ready: () => {},
    host: { surfaces: { invoke: (ref: unknown, params: unknown) => { opened.push({ ref, params }); } } },
    onBackendMessage: (cb: (m: unknown) => void) => { receive = cb; return () => {}; },
    sendToBackend: (m: any) => { requests.push(m); queueMicrotask(() => {
      if (m.action === 'pace' && state.chat) state.chat.pace = m.input.pace;
      if (m.action === 'enable' && state.chat) state.chat.enabled = m.input.enabled;
      receive({ type: 'grimoire:response', id: m.id, result: m.action === 'snapshot' ? structuredClone(state) : m.action === 'skip' ? 24 : m.action === 'stories' ? structuredClone(storyList) : m.action === 'readRoom' ? { plain: 'Mira found the spare key gone and asked you what to tell Oswin.', moves: ['Tell Mira the truth about the key', 'Search the vestry for other signs'] } : null });
    }); },
  } as unknown as SpindleFrontendContext;
  cleanups.push(setup(ctx));
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find(b => b.textContent === text) as unknown as HTMLButtonElement | undefined;
  return { root, bar, landing, bubble, opened, state, requests, button, extras, window, changed: () => receive({ type: 'grimoire:changed' }) };
}

describe('the panel', () => {
  test('while Grimoire is thinking, the conversation shows it with a running clock and a Stop button', async () => {
    const h = harness({ talk: [{ from: 'you', text: 'Slow down.', at: Date.now() }], job: { id: 'j', kind: 'talk', status: 'running', label: 'Grimoire is thinking', startedAt: Date.now() - 75_000 } }); await tick();
    expect(h.root.textContent).toContain('Grimoire is thinking… 1:15');
    h.button('Stop')!.click(); await tick();
    expect(h.requests.find(r => r.action === 'cancel')!.input).toEqual({ chatId: 'chat-1' });
  });
  test('the get-things-moving buttons send the kind of push, and nothing else', async () => {
    const h = harness(); await tick();
    expect(h.root.textContent).toContain('Story feeling stuck?');
    h.button('Surprise me')!.click(); await tick();
    expect(h.requests.find(r => r.action === 'push')!.input).toEqual({ chatId: 'chat-1', kind: 'surprise' });
    h.button('Start a new chapter')!.click(); await tick();
    expect(h.requests.filter(r => r.action === 'push').at(-1)!.input).toEqual({ chatId: 'chat-1', kind: 'chapter' });
  });
  test('a new chapter sits up top: highlighted when the story has wrapped up, lively while it is written', async () => {
    const spent = harness({ spent: true }); await tick();
    expect(spent.root.textContent).toContain('This part of the story has wrapped up.');
    expect(spent.button('Start a new chapter')!.className).toContain('gm-primary');
    const working = harness({ job: { id: 'j', kind: 'talk', status: 'running', label: 'Starting a new chapter', startedAt: Date.now() - 5000 } }); await tick();
    expect(working.root.textContent).toContain('Writing the next chapter…');
    expect(working.root.querySelector('.gm-live .gm-pulse-dot')).not.toBeNull();
    expect(working.button('Start a new chapter')).toBeFalsy();
    const done = harness({ job: { id: 'j', kind: 'talk', status: 'complete', label: 'New chapter ready', startedAt: Date.now() - 60_000 } }); await tick();
    expect(done.root.textContent).toContain('A new chapter is set. It begins with the next reply.');
  });
  test('the memory part shows how much Lumiverse remembers and what the last reply got', async () => {
    const h = harness({ memory: { people: 12, ties: 7, summaries: 0, last: { at: Date.now(), found: 3, to: 'note' } } }); await tick();
    const text = h.root.textContent!;
    expect(text).toContain('Lumiverse memory');
    expect(text).toContain('People and places remembered12');
    expect(text).toContain('3 memories added to the note');
    const empty = harness({ memory: { people: 0, ties: 0, summaries: 0, last: null } }); await tick();
    expect(empty.root.textContent).toContain('Nothing is remembered for this chat yet');
  });
  test('quick check answers show as numbers with plain labels', async () => {
    const h = harness({ quickLog: [{ reply: 7, at: Date.now(), ok: true, answers: { due_1: 0.91, new_turn: 0.82, story_shift: 0.03, rhythm: { choice: 'peak', confidence: 0.7 } }, marked: 1, checkup: true, shifted: false, held: 0 }] }, { quick: { enabled: true, connectionId: '', model: '' } }); await tick();
    const text = h.root.textContent!;
    expect(text).toContain('Behind the scenes'); expect(text).toContain('Quick check answers');
    expect(text).toContain('Reply 7');
    expect(text).toContain('marked 1 · asked for a check-up');
    expect(text).toContain('Scene: big moment (70%) · Planned development shown 1: 91% · Something new: 82% · Change of direction: 3%');
  });
  test('talking to Grimoire: send with keep, see changes, remove a note, undo', async () => {
    const h = harness({ notes: [{ id: 'n1', text: 'Keep the romance a slow burn.', at: 1 }], canUndo: true,
      talk: [{ from: 'you', text: 'Slow down.', at: 1 }, { from: 'grimoire', text: 'Got it.', at: 2, changes: ['Slowed 1 storyline'], versionAt: 2 }] }); await tick();
    expect(h.root.textContent).toContain('Keep the romance a slow burn.');
    expect(h.root.textContent).toContain('Slowed 1 storyline');
    const box = h.root.querySelector('textarea[aria-label="Message to Grimoire"]') as unknown as HTMLTextAreaElement;
    box.value = 'More trouble, please.'; box.dispatchEvent(new h.window.Event('input') as unknown as Event);
    const keep = Array.from(h.root.querySelectorAll('label')).find(l => l.textContent === 'Keep this as a lasting note')!.querySelector('input') as unknown as HTMLInputElement;
    keep.checked = true; keep.dispatchEvent(new h.window.Event('change') as unknown as Event);
    h.button('Send')!.click(); await tick();
    expect(h.requests.find(r => r.action === 'talk')!.input).toEqual({ chatId: 'chat-1', text: 'More trouble, please.', keep: true });
    h.button('Remove')!.click(); await tick();
    expect(h.requests.find(r => r.action === 'unpin')!.input).toEqual({ chatId: 'chat-1', noteId: 'n1' });
    h.button('Undo the last change')!.click(); await tick();
    expect(h.requests.some(r => r.action === 'undo-talk')).toBe(true);
  });
  test('shows story time, pace, and controls, and keeps the notebook folded', async () => {
    const h = harness(); await tick();
    expect(h.root.textContent).toContain('Day 2, 21:00');
    expect(h.root.textContent).toContain('Kept by Grimoire');
    expect(h.root.textContent).toContain('Notebook updated after the tavern.');
    const spoilers = Array.from(h.root.querySelectorAll('details')).find(d => d.textContent?.includes('spoilers inside'))!;
    expect(spoilers.open).toBe(false);
    expect(h.button('Check now')).toBeTruthy();
  });
  test('pace buttons set the pace, and the action-bar button cycles it', async () => {
    const h = harness(); await tick();
    h.button('Quiet')!.click(); await tick();
    expect(h.requests.find(r => r.action === 'pace')!.input).toEqual({ chatId: 'chat-1', pace: 'quiet' });
    expect(h.root.textContent).toContain('No new trouble starts');
    const pill = (h.bar.querySelector('.gm-pace-button') as unknown as HTMLElement);
    expect(pill.hidden).toBe(false); expect(pill.textContent).toBe('Quiet');
    pill.click(); await tick();
    expect(h.requests.filter(r => r.action === 'pace').at(-1)!.input.pace).toBe('fast');
    expect(h.extras.at(-1)).toBe('Story pace: Fast');
    expect([nextPace('auto'), nextPace('quiet'), nextPace('fast')]).toEqual(['quiet', 'fast', 'auto']);
  });
  test('the pace button hides when Grimoire is off in the chat', async () => {
    const h = harness({ enabled: false }); await tick();
    expect((h.bar.querySelector('.gm-pace-button') as unknown as HTMLElement).hidden).toBe(true);
    expect(h.root.textContent).toContain('Turned off');
  });
  test('time skips send the amount and unit', async () => {
    const h = harness(); await tick();
    const amount = h.root.querySelector('input[type=number]') as unknown as HTMLInputElement; amount.value = '3';
    h.button('Skip time')!.click(); await tick();
    expect(h.requests.find(r => r.action === 'skip')!.input).toEqual({ chatId: 'chat-1', amount: 3, unit: 'days' });
  });
  test('a chat without a notebook offers to write one, and needs a connection first', async () => {
    const h = harness({ hasNotebook: false, notebook: null }); await tick();
    h.button('Write the notebook')!.click(); await tick();
    expect(h.requests.find(r => r.action === 'create')!.input).toEqual({ chatId: 'chat-1', preferences: { tone: 'balanced', twist: true, shape: 'auto', lockShape: false, size: 'auto', mystery: false, planner: 'grimoire', goon: false }, ideas: '', keepIdeas: false });
    const none = harness({ hasNotebook: false, notebook: null }, { connectionId: '' }); await tick();
    expect(none.button('Write the notebook')!.disabled).toBe(true);
    expect(none.root.textContent).toContain('Choose a model connection in Settings first.');
  });
  test('deleting needs a second tap', async () => {
    const h = harness(); await tick();
    h.button('Delete this notebook')!.click(); await tick();
    expect(h.requests.some(r => r.action === 'remove')).toBe(false);
    h.button('Tap again to delete this notebook')!.click(); await tick();
    expect(h.requests.some(r => r.action === 'remove')).toBe(true);
  });
  test('editing as text refuses broken JSON without sending it', async () => {
    const h = harness(); await tick();
    h.button('Edit as text')!.click(); await tick();
    const area = h.root.querySelector('textarea[aria-label="Notebook as text"]') as unknown as HTMLTextAreaElement;
    area.value = '{ broken';
    h.button('Save changes')!.click(); await tick();
    expect(h.requests.some(r => r.action === 'edit')).toBe(false);
    expect(h.root.querySelector('.gm-status')!.textContent).toContain('not valid JSON');
  });
  test('group chats and no chat get a plain explanation', async () => {
    const h = harness({ supported: false, reason: 'Group chats are not supported yet. Use a chat with one character.' }); await tick();
    expect(h.root.textContent).toContain('Group chats are not supported yet');
    const none = harness(null); await tick();
    expect(none.root.textContent).toContain('Open a chat to use Grimoire.');
  });
});

describe('at a glance', () => {
  test('shows shapes and counts in its own fold, closed by default', async () => {
    const h = harness({ glance: { shape: 'kishotenketsu', stage: 'sho', threads: { open: 3, urgent: 0, steady: 2, slow: 1, closed: 1 }, seeds: { waiting: 3, planted: 2, paid: 1, echo: 0 }, moments: { possible: 5, big: 1, happened: 2 }, people: { total: 6, met: 4 }, nextInReplies: 7, dueNow: 0, part: { elapsed: 12, length: 60 } } }); await tick();
    const fold = Array.from(h.root.querySelectorAll('details')).find(d => d.textContent?.includes('The plan in numbers'))!;
    expect(fold.open).toBe(false);
    for (const text of ['Kishōtenketsu, development', '3 open threads (2 steady, 1 slow), 1 finished', 'within about 7 replies', '2 planted, 3 waiting, 1 paid off', '6, 4 met so far', 'about 12 of roughly 60 replies in'])
      expect(fold.textContent).toContain(text);
    expect(fold.textContent).toContain('Did the plan land?');
  });
});

describe('time-skip suggestions', () => {
  const offer = { options: [{ hours: 12, label: 'Skip ahead to when something happens (about 12 hours)' }, { hours: 14, label: 'Skip to tomorrow morning' }] };
  test('show above the message box and in the panel, and skip or wave off', async () => {
    const h = harness({ skipOffer: offer }); await tick();
    const pill = (Array.from(h.bar.querySelectorAll('.gm-pace-button')) as unknown as HTMLElement[]).find(b => b.textContent === 'Skip ahead?')!;
    expect(pill.hidden).toBe(false);
    expect(h.root.textContent).toContain('This scene has gone quiet');
    h.button('Skip ahead to when something happens (about 12 hours)')!.click(); await tick();
    expect(h.requests.find(r => r.action === 'skip')!.input).toEqual({ chatId: 'chat-1', amount: 12, unit: 'hours' });
    h.button('Not now')!.click(); await tick();
    expect(h.requests.some(r => r.action === 'dismiss-skip')).toBe(true);
  });
  test('stay hidden when there is nothing to suggest', async () => {
    const h = harness(); await tick();
    expect((Array.from(h.bar.querySelectorAll('.gm-pace-button')) as unknown as HTMLElement[]).find(b => b.textContent === 'Skip ahead?')!.hidden).toBe(true);
    expect(h.root.textContent).not.toContain('This scene has gone quiet');
  });
});

describe('pacing settings', () => {
  test('the longest wait is saved, and starting a notebook asks no length question', async () => {
    const start = harness({ hasNotebook: false, notebook: null }); await tick();
    expect(start.root.textContent).not.toContain('Story length');
    expect(start.root.textContent).toContain('The story keeps going as long as you play');
    const h = harness(); await tick();
    Array.from(h.root.querySelectorAll('button')).find(b => b.textContent === 'Settings')!.click(); await tick();
    expect(h.root.textContent).toContain('Longest a story thread waits');
    const wait = Array.from(h.root.querySelectorAll('select')).find(s => Array.from(s.options).some(o => o.value === 'long')) as unknown as HTMLSelectElement;
    wait.value = 'long'; wait.dispatchEvent(new h.window.Event('change', { bubbles: true }) as any); await tick(); await tick();
    expect(h.button('Save settings')).toBeFalsy();
    expect(h.root.textContent).toContain('Saved.');
    expect(h.requests.find(r => r.action === 'settings')!.input.settings.wait).toBe('long');
  });
});

describe('the quick check settings', () => {
  test('save the switch, the connection, and any model ID', async () => {
    const h = harness(); await tick();
    Array.from(h.root.querySelectorAll('button')).find(b => b.textContent === 'Settings')!.click(); await tick();
    expect(h.root.textContent).toContain('Quick check after each reply');
    expect(h.root.textContent).toContain('Your default: Jev · ~typesafe/jev-latest');
    const row = h.root.querySelector('[data-role=quick]')!;
    const toggle = row.querySelector('input[role=switch]') as unknown as HTMLInputElement; toggle.checked = true;
    const model = row.querySelector('input[type=text]') as unknown as HTMLInputElement; model.value = 'openai/some-decider';
    model.dispatchEvent(new h.window.Event('change', { bubbles: true }) as any); await tick();
    expect(h.requests.filter(r => r.action === 'settings').at(-1)!.input.settings.quick).toEqual({ enabled: true, connectionId: '', model: 'openai/some-decider' });
  });
  test('explain plainly when this Lumiverse has no decision models', async () => {
    const h = harness();
    h.state.decisions = { available: false, reason: 'This version of Lumiverse doesn’t offer decision models. Update Lumiverse to use the quick check.', connections: [] };
    await tick();
    Array.from(h.root.querySelectorAll('button')).find(b => b.textContent === 'Settings')!.click(); await tick();
    expect(h.root.textContent).toContain('Update Lumiverse to use the quick check');
    expect((h.root.querySelector('[data-role=quick] input[role=switch]') as unknown as HTMLInputElement).disabled).toBe(true);
  });
  test('the chat page says when the quick check last ran', async () => {
    const h = harness({ quick: { at: Date.now() - 120_000, ok: false, error: 'The decision model took too long to answer.' } }, { quick: { enabled: true, connectionId: '', model: '' } }); await tick();
    expect(h.root.textContent).toContain('The last quick check didn’t run: The decision model took too long to answer.');
  });
});

describe('background updates', () => {
  test('a refresh that changes nothing leaves the panel alone', async () => {
    const h = harness(); await tick();
    const before = h.button('Check now');
    h.changed(); await tick();
    expect(h.button('Check now')).toBe(before);
  });
  test('a refresh that changes something keeps the scroll position', async () => {
    const h = harness(); await tick();
    const scroller = h.root as unknown as HTMLElement; scroller.scrollTop = 420;
    h.state.chat!.repliesSinceCheck = 5; h.changed(); await tick();
    expect(h.root.textContent).toContain('5 replies since the last update');
    expect(scroller.scrollTop).toBe(420);
  });
  test('settings being edited are never redrawn by a background update', async () => {
    const h = harness(); await tick();
    Array.from(h.root.querySelectorAll('button')).find(b => b.textContent === 'Settings')!.click(); await tick();
    const every = h.root.querySelector('input[type=number]') as unknown as HTMLInputElement; every.value = '12';
    h.state.chat!.repliesSinceCheck = 6; h.changed(); await tick();
    expect((h.root.querySelector('input[type=number]') as unknown as HTMLInputElement).value).toBe('12');
    (h.root.querySelector('input[type=number]') as unknown as HTMLInputElement).dispatchEvent(new h.window.Event('change', { bubbles: true }) as any); await tick();
    expect(h.requests.find(r => r.action === 'settings')!.input.settings.every).toBe(12);
  });
  test('typing in the chat page is not interrupted either, and the update lands afterwards', async () => {
    const h = harness(); await tick();
    const amount = h.root.querySelector('input[type=number]') as unknown as HTMLInputElement; amount.focus(); amount.value = '4';
    h.state.chat!.repliesSinceCheck = 7; h.changed(); await tick();
    expect(h.root.querySelector('input[type=number]') as unknown).toBe(amount);
    amount.blur(); await tick();
    expect(h.root.textContent).toContain('7 replies since the last update');
  });
});

describe('your stories', () => {
  const cards = (h: ReturnType<typeof harness>, ...names: string[]) => {
    const list = h.window.document.createElement('div'); list.setAttribute('data-component', 'LandingPageChats');
    list.innerHTML = names.map(n => `<div><button><h3 class="_cardName_x1"><span>${n}</span></h3><span>2h ago</span></button></div>`).join('');
    h.window.document.body.append(list as never); return list as unknown as HTMLElement;
  };
  test('the home page gets no second list; the drawer lists them when no chat is open', async () => {
    const h = harness(null); await tick(20);
    expect(h.landing.textContent).toBe('');
    expect(h.root.textContent).toContain('Your stories');
    expect(h.root.textContent).toContain('Comic-Con · played 1 h ago');
    (h.root.querySelector('.gm-story') as unknown as HTMLButtonElement).click();
    expect(h.opened[0]).toEqual({ ref: { kind: 'route', id: '/chat/:chatId' }, params: { chatId: 'chat-9' } });
  });
  test("Lumiverse's own cards get a crystal ball for characters with a notebook", async () => {
    const h = harness(null); const list = cards(h, 'Riley', 'Mira', 'Someone Else'); await tick(20);
    const marks = [...list.querySelectorAll('.gm-badge')] as unknown as HTMLElement[];
    expect(marks.length).toBe(2);
    expect(marks[0]!.closest('h3')!.textContent).toContain('Riley');
    expect(marks[0]!.dataset.off).toBeUndefined();
    expect(marks[1]!.dataset.off).toBe('true');
    expect(list.querySelectorAll('h3')[2]!.querySelector('.gm-badge')).toBeNull();
  });
  test('marking twice adds nothing, and a reused card loses its mark', () => {
    const h = harness(null); const list = cards(h, 'Riley');
    const stories = [{ character: 'Riley', enabled: true }];
    expect(markStories(h.window.document.body as never, stories, '<svg></svg>')).toBe(1);
    markStories(h.window.document.body as never, stories, '<svg></svg>');
    expect(list.querySelectorAll('.gm-badge').length).toBe(1);
    list.querySelector('h3 span')!.textContent = 'Someone Else';
    markStories(h.window.document.body as never, stories, '<svg></svg>');
    expect(list.querySelectorAll('.gm-badge').length).toBe(0);
  });
  test('no marks inside a chat, or when turned off', async () => {
    const inChat = harness(); const a = cards(inChat, 'Riley'); await tick(20);
    expect(a.querySelector('.gm-badge')).toBeNull();
    const off = harness(null, { homeList: false }); const b = cards(off, 'Riley'); await tick(20);
    expect(b.querySelector('.gm-badge')).toBeNull();
  });
});

const outside = (root: HTMLElement) => [...root.querySelectorAll('details')].filter(d => !d.querySelector('summary')!.textContent!.includes('The notebook')).map(d => d.textContent).join('\n') + [...root.querySelectorAll('.gm-card')].map(c => c.textContent).join('\n');

describe('the mystery in the panel', () => {
  const book = () => { const raw: any = sampleNotebook(); raw.mystery = rawMystery(); for (const t of raw.threads) t.hint = t.hint || 'Something is wrong.'; const nb = stamp(validateNotebook(tidyNotebook(raw)), 40); nb.mystery!.clues[1] = { ...nb.mystery!.clues[1], status: 'found', foundAt: 41 }; return nb; };
  test('with none, it can be added, with a word on what it should be about', async () => {
    const h = harness(); await tick();
    expect(h.root.textContent).toContain('Once added, a mystery can’t be turned off');
    const about = [...h.root.querySelectorAll('input')].find(i => (i as unknown as HTMLInputElement).placeholder.includes('goes missing')) as unknown as HTMLInputElement;
    about.value = 'the missing silver';
    ([...h.root.querySelectorAll('button')].find(b => b.textContent === 'Add a mystery') as unknown as HTMLButtonElement).click(); await tick();
    expect(h.requests.find(r => r.action === 'mystery')!.input).toEqual({ chatId: 'chat-1', about: 'the missing silver' });
  });
  test('an open one shows the question and the clues found; the answer stays behind the fold; there is no way to turn it off', async () => {
    const notebook = book();
    const h = harness({ notebook, mystery: mysteryView(notebook.mystery) }); await tick();
    const seen = outside(h.root as unknown as HTMLElement);
    expect(seen).toContain('Who took the chapel silver?');
    expect(seen).toContain('1 clue found');
    expect(seen).toContain('The alms sack is missing from its hook.');
    expect(seen).toContain('The quick check is off');
    for (const secret of [MYSTERY_ANSWER, 'The silver left in the sack', 'Took the silver and hid it', 'wet with river mud', 'behind it']) expect(seen).not.toContain(secret);
    expect([...h.root.querySelectorAll('button')].some(b => /Add (a|another) mystery/.test(b.textContent ?? ''))).toBe(false);
    // Behind the fold, everything.
    const fold = [...h.root.querySelectorAll('details')].find(d => d.querySelector('summary')!.textContent!.includes('The notebook'))!.textContent!;
    expect(fold).toContain(`Answer: ${MYSTERY_ANSWER}`); expect(fold).toContain('behind it'); expect(fold).toContain('false trail');
  });
  test('a finished one says how it ended and offers another', async () => {
    const notebook = book(); notebook.mystery = { ...notebook.mystery!, status: 'solved', endReply: 44 };
    const h = harness({ notebook, mystery: mysteryView(notebook.mystery) }); await tick();
    expect(h.root.textContent).toContain('Solved. You worked it out.');
    expect([...h.root.querySelectorAll('button')].some(b => b.textContent === 'Add another mystery')).toBe(true);
  });
  test('a new notebook can be asked to be a mystery', async () => {
    const h = harness({ hasNotebook: false, notebook: null }); await tick();
    const box = [...h.root.querySelectorAll('label')].find(l => l.textContent!.includes('Make it a mystery'))!.querySelector('input') as unknown as HTMLInputElement;
    box.checked = true;
    ([...h.root.querySelectorAll('button')].find(b => b.textContent === 'Write the notebook') as unknown as HTMLButtonElement).click(); await tick();
    expect(h.requests.find(r => r.action === 'create')!.input.preferences.mystery).toBe(true);
  });
});

describe('the under-reply chronicle tome', () => {
  const makeTome = (modeOverride?: 'quiet' | 'intimate') => {
    const raw: any = sampleNotebook();
    raw.mystery = rawMystery();
    const nb = stamp(validateNotebook(tidyNotebook(raw)), 24);
    nb.mystery!.clues[1] = { ...nb.mystery!.clues[1], status: 'found', foundAt: modeOverride ? 4 : 10 };
    if (modeOverride === 'quiet') nb.rhythm = 'calm';
    return buildTome({
      messageId: 'msg-1',
      reply: 10,
      latestReply: 'Mira sets the lantern on the wet planks. "Someone knew where the spare key hung," she says. "What do we tell Oswin when he asks?"',
      recentChat: 'You check the vestry wall. Mira sets the lantern on the wet planks.',
      narrated: 'Mira sets the lantern on the wet planks.',
      location: 'The Chapel Vestry',
      notebook: nb,
      pace: 'auto',
      clock: { day: 2, hour: 20, label: 'Day 2, 20:00' },
      sources: { day: 'tracker', hour: 'tracker', exact: true },
      moment: { hours: 44, reply: 10 },
      intimate: modeOverride === 'intimate',
      seen: { mira: 10 },
      quick: { at: Date.now(), ok: true, error: '' },
      memory: null,
      skipOffer: null,
    });
  };

  test('injects into the latest reply bubble, keeps Hook Whisper collapsed by default, and switches tabs cleanly', async () => {
    const h = harness({ tome: makeTome() }); await tick();
    const host = h.bubble.querySelector('.gm-tome-host') as unknown as HTMLElement;
    expect(host).not.toBeNull();
    expect(host.textContent).toContain('In Front of You');
    expect(host.textContent).toContain('Read the Room ▾');
    expect(host.querySelector('.gm-tome-compass-drawer')).toBeNull();

    // Unfold the Hook Whisper clasp. Lumiverse is told the reader opened something, so the chat doesn't follow the reply's growth to the bottom.
    let toggles = 0; h.bubble.addEventListener('lumiverse:collapsible-toggle-layout', () => { toggles++; });
    (host.querySelector('.gm-tome-clasp') as unknown as HTMLButtonElement).click();
    expect(toggles).toBe(1);
    expect(host.querySelector('.gm-tome-compass-drawer')).not.toBeNull();
    expect(host.textContent).toContain('The Moment in Plain Sight');
    // The plain retelling is asked for when Read the Room opens, once, and shown with things to do.
    expect(host.textContent).toContain('Reading the scene…');
    await tick(20);
    expect(h.requests.filter(r => r.action === 'readRoom').map(r => r.input)).toEqual([{ chatId: 'chat-1', messageId: expect.any(String) }]);
    expect(host.textContent).toContain('Mira found the spare key gone and asked you what to tell Oswin.');
    expect(host.textContent).toContain('What you could do');
    expect(host.textContent).toContain('Search the vestry for other signs');
    (host.querySelector('.gm-tome-clasp') as unknown as HTMLButtonElement).click();
    (host.querySelector('.gm-tome-clasp') as unknown as HTMLButtonElement).click(); await tick(20);
    expect(h.requests.filter(r => r.action === 'readRoom').length).toBe(1);

    // Switch to Who's Here tab
    const castTab = [...host.querySelectorAll('.gm-tome-tab')].find(b => b.textContent?.includes('Who’s Here')) as unknown as HTMLButtonElement;
    castTab.click();
    expect(host.textContent).toContain('IN THE SCENE');
    expect(host.textContent).toContain('Mira in the room');
  });

  test('renders slim spine in quiet scenes and hushed ribbon in protected intimate scenes', async () => {
    const quiet = harness({ tome: makeTome('quiet') }); await tick();
    expect(quiet.bubble.querySelector('.gm-tome-spine')).not.toBeNull();
    expect(quiet.bubble.textContent).toContain('Open Chronicle ▾');

    const intimate = harness({ tome: makeTome('intimate') }); await tick();
    expect(intimate.bubble.querySelector('.gm-tome-veil')).not.toBeNull();
    expect(intimate.bubble.textContent).toContain('Grimoire has stepped back');
  });
});

describe('read the room settings', () => {
  test('a different model on the same connection can be typed in, and is saved', async () => {
    const h = harness();
    await tick();
    Array.from(h.root.querySelectorAll('button')).find(b => b.textContent === 'Settings')!.click(); await tick();
    const label = [...h.root.querySelectorAll('label')].find(l => l.textContent === 'Read the Room model') as unknown as HTMLLabelElement;
    const input = h.root.querySelector(`#${label?.htmlFor}`) as unknown as HTMLInputElement;
    expect(input).toBeTruthy();
    input.value = ' google/some-flash-model ';
    input.dispatchEvent(new h.window.Event('change', { bubbles: true }) as any); await tick();
    expect(h.requests.filter(r => r.action === 'settings').at(-1)!.input.settings.roomModel).toBe('google/some-flash-model');
  });
});


describe('who plans the story', () => {
  test('can be switched in More, and the Mystery section steps aside when the preset plans', async () => {
    const h = harness({ preferences: { tone: 'balanced', twist: true, shape: 'auto', lockShape: false, size: 'auto', planner: 'preset' } as any }); await tick();
    expect([...h.root.querySelectorAll('summary')].some(s => s.textContent?.startsWith('Mystery'))).toBe(false);
    const label = [...h.root.querySelectorAll('label')].find(l => l.textContent === 'Who plans the story') as unknown as HTMLLabelElement;
    const box = h.root.querySelector(`#${label.htmlFor}`) as unknown as HTMLSelectElement;
    expect(box.value).toBe('preset');
    box.value = 'grimoire'; box.dispatchEvent(new h.window.Event('change', { bubbles: true }) as any); await tick();
    expect(h.requests.find(r => r.action === 'planner')!.input).toEqual({ chatId: 'chat-1', planner: 'grimoire' });
  });
});

describe('how long Grimoire took, in the panel', () => {
  test('each job shows its requests with time, thinking, size, and any second try', async () => {
    const traces = [{ kind: 'create', label: 'Writing the notebook', startedAt: Date.now() - 900_000, ms: 754_000, status: 'complete', requests: [
      { step: 'Reading the story so far (1 of 2)', ms: 130_000, ok: true, chars: 9000 },
      { step: 'Writing the notebook', ms: 302_000, ok: true, chars: 41000, tokens: { input: 21000, output: 11000, thinking: 6400 }, sentBack: 'The update broke a story rule, so it was sent back once.' },
      { step: 'Writing the notebook', ms: 322_000, ok: true, chars: 42000 } ] }];
    const h = harness({ traces } as any); await tick();
    const text = h.root.textContent!;
    expect(text).toContain('How long Grimoire took');
    expect(text).toContain('Writing the notebook · 12 min 34 s · 3 requests');
    expect(text).toContain('5 min 2 s · 6,400 thinking tokens · 11,000 tokens out · 21,000 tokens in');
    expect(text).toContain('sent back for a second try: The update broke a story rule');
    expect(text).toContain('2 min 10 s · 9,000 characters out');
  });
  test('before there is a notebook, the start screen shows the timing: while it is written, and after a try that failed', async () => {
    const traces = [
      { kind: 'create', label: 'Writing the notebook', startedAt: Date.now() - 1_300_000, ms: 601_000, status: 'failed', requests: [{ step: 'Writing the notebook', ms: 600_000, ok: false, error: 'TIMEOUT', model: 'google/slow-model' }] },
      { kind: 'create', label: 'Writing the notebook', startedAt: Date.now() - 95_000, ms: 95_000, status: 'running', requests: [], waiting: { step: 'Writing the notebook', since: Date.now() - 95_000 } }];
    const h = harness({ hasNotebook: false, notebook: null, traces } as any); await tick();
    const text = h.root.textContent!;
    expect(text).toContain('How long Grimoire took');
    expect(text).toContain('Writing the notebook · still going · ');
    expect(text).toContain('waiting for the model · ');
    expect(text).toContain('10 min 0 s · slow-model · failed (TIMEOUT)');
  });
});

describe('the redesigned panel', () => {
  test('settings say plainly which helper does what, how often, and which model it uses', async () => {
    const h = harness({}, { checkupModel: 'small/cheap-model' } as any); await tick();
    Array.from(h.root.querySelectorAll('button')).find(b => b.textContent === 'Settings')!.click(); await tick();
    const text = h.root.textContent!;
    for (const name of ['Who does what', 'Story planner', 'Record keeper', 'Reply checker', 'Room reader', 'Backup', 'Every reply', 'Every few replies', 'When you open it'])
      expect(text).toContain(name);
    expect(text).toContain('small/cheap-model');
    // The longer explanation opens in place, by tap or click.
    const role = Array.from(h.root.querySelectorAll('.gm-role')).find(r => r.textContent?.includes('Record keeper'))!;
    const more = role.querySelector('.gm-tip-text') as unknown as HTMLElement;
    expect(more.hidden).toBe(true);
    (role.querySelector('.gm-tip') as unknown as HTMLButtonElement).click();
    expect(more.hidden).toBe(false);
  });
  test('the record keeper\'s model is saved', async () => {
    const h = harness(); await tick();
    Array.from(h.root.querySelectorAll('button')).find(b => b.textContent === 'Settings')!.click(); await tick();
    const role = Array.from(h.root.querySelectorAll('.gm-role')).find(r => r.textContent?.includes('Record keeper'))!;
    const input = role.querySelector('input[type=text]') as unknown as HTMLInputElement;
    input.value = 'anthropic/claude-sonnet-5.5';
    input.dispatchEvent(new h.window.Event('change', { bubbles: true }) as any); await tick();
    expect(h.requests.filter(r => r.action === 'settings').at(-1)!.input.settings.checkupModel).toBe('anthropic/claude-sonnet-5.5');
  });
  test('the chat tab shows the story at a glance, with no plans', async () => {
    const nb = stamp(validateNotebook(tidyNotebook(sampleNotebook() as any)), 24);
    const tome = buildTome({ messageId: 'msg-1', reply: 10, latestReply: 'Mira sets the lantern down. "What do we tell Oswin?"', recentChat: 'Mira sets the lantern down.', narrated: 'Mira sets the lantern down.', location: 'The Chapel Vestry', notebook: nb, pace: 'auto', clock: { day: 2, hour: 20, label: 'Day 2, 20:00' }, sources: { day: 'tracker', hour: 'tracker', exact: true }, moment: { hours: 44, reply: 10 }, intimate: false, seen: { mira: 10 }, quick: null, memory: null, skipOffer: null });
    const h = harness({ recap: 'You crossed the river and Mira owes you one.', tome }); await tick();
    expect(JSON.stringify(nb.story.hiddenTruth).length > 2 && h.root.querySelector('.gm-glance')!.textContent!.includes(nb.story.hiddenTruth[0])).toBe(false);
    const card = h.root.querySelector('.gm-glance')!;
    expect(card.textContent).toContain('You crossed the river and Mira owes you one.');
    expect(card.textContent).toContain('Who’s here');
    expect(card.textContent).toContain('The story’s pulse');
    expect(h.root.textContent).toContain('Type $grimoire anywhere in your next message');
  });
  test('the chronicle says what came of $grimoire, never the plan', async () => {
    const nb = stamp(validateNotebook(tidyNotebook(sampleNotebook() as any)), 24);
    const tome = buildTome({ messageId: 'msg-1', reply: 10, latestReply: 'Mira sets the lantern down.', recentChat: 'Mira sets the lantern down.', narrated: 'Mira sets the lantern down.', location: 'The Chapel Vestry', notebook: nb, pace: 'auto', clock: { day: 2, hour: 20, label: 'Day 2, 20:00' }, sources: { day: 'tracker', hour: 'tracker', exact: true }, moment: { hours: 44, reply: 10 }, intimate: false, seen: { mira: 10 }, quick: null, memory: null, skipOffer: null });
    const landed = harness({ tome: { ...tome, push: { look: true, landed: true } } }); await tick();
    expect(landed.bubble.querySelector('.gm-tome-push')!.textContent).toContain('shaped this reply, and it landed');
    const missed = harness({ tome: { ...tome, push: { look: true, landed: false } } }); await tick();
    expect(missed.bubble.querySelector('.gm-tome-push')!.textContent).toContain('the narrator went another way');
    const late = harness({ tome: { ...tome, push: { look: false } } }); await tick();
    expect(late.bubble.querySelector('.gm-tome-push')!.textContent).toContain('Grimoire is still working on it');
    const ready = harness({ tome: { ...tome, push: { look: false, ready: true } } }); await tick();
    expect(ready.bubble.querySelector('.gm-tome-push')!.textContent).toContain('It’s ready now: swipe to use it.');
  });
});

describe('updates', () => {
  test('the panel says when the background part is still an older version', async () => {
    const h = harness(); h.state.version = '0.0.1'; await tick();
    Array.from(h.root.querySelectorAll('button')).find(b => b.textContent === 'Settings')!.click(); await tick();
    expect(h.root.textContent).toContain('its background part is still running version 0.0.1');
  });
});

describe('the record when the preset leads', () => {
  test('reports missing happenings without pushing another plot or showing private details', async () => {
    const traces = [{ kind: 'checkup', label: 'Check-up', startedAt: 1, ms: 2000, status: 'complete', requests: [
      { step: 'Updating the notebook', ms: 2000, ok: true, happenings: { requested: 3, returned: 0, ready: 0 } }] }];
    const h = harness({ preferences: { tone: 'balanced', twist: true, shape: 'auto', lockShape: false, size: 'auto', planner: 'preset' },
      glance: { people: { total: 3, met: 1 }, threads: {} } as any, traces }, { quick: { enabled: true, connectionId: '', model: '' } });
    await tick();
    expect(h.root.textContent).toContain('Asked for 3 new happenings · 0 returned · 0 ready');
    expect(h.root.textContent).toContain('None ready yet');
    expect(h.button('Start a new chapter')).toBeFalsy();
    expect(h.button('Surprise me')).toBeFalsy();
    expect(h.root.textContent).toContain('$grimoire');
  });
});

describe('Sandbox controls', () => {
  test('start with both Sandbox and Goon, keeping the mystery and shape controls out of the way', async () => {
    const h = harness({ hasNotebook: false, notebook: null }); await tick();
    const select = [...h.root.querySelectorAll('select')].find(s => s.textContent?.includes('Sandbox'))!;
    expect(select.textContent).toContain('Story');
    const box = (label: string) => [...h.root.querySelectorAll('label')].find(l => l.textContent!.includes(label))!.querySelector('input')!;
    box('Make it a mystery').checked = true;
    select.value = 'sandbox'; select.dispatchEvent(new h.window.Event('change', { bubbles: true }));
    expect(box('Make it a mystery').disabled).toBe(true);
    box('Goon Mode').checked = true;
    h.button('Write the notebook')!.click(); await tick();
    expect(h.requests.find(r => r.action === 'create')!.input.preferences).toMatchObject({ planner: 'sandbox', goon: true, mystery: false });
  });
  test('local changes only appear inside the spoiler fold and story controls step aside', async () => {
    const notebook = { ...sampleNotebook(), life: [{ id: 'shop', place: 'PRIVATE_PLACE', aliases: [], people: [], now: 'PRIVATE_NOW', later: 'PRIVATE_LATER', afterHours: 12 }] };
    const h = harness({ notebook, preferences: { tone: 'balanced', twist: false, shape: 'auto', lockShape: false, size: 'auto', planner: 'sandbox', goon: true } });
    await tick();
    const visible = outside(h.root as unknown as HTMLElement);
    expect(visible).toContain('Sandbox · Goon Mode on');
    expect(visible).not.toMatch(/PRIVATE_|Keep one story shape|Add a mystery|Start a new chapter/);
    expect(h.root.textContent).toContain('PRIVATE_LATER');
    const goon = [...h.root.querySelectorAll('label')].find(l => l.textContent === 'Goon Mode')!.querySelector('input')!;
    goon.click(); await tick();
    expect(h.requests.find(r => r.action === 'goon')!.input).toEqual({ chatId: 'chat-1', goon: false });
    expect(h.requests.some(r => r.action === 'planner')).toBe(false);
  });
});

test('Behind the scenes separates fit, delivery and visibility without echoing private labels', async () => {
  const quickLog = [
    { reply: 10, road: 'offered', answers: { roadside_fits: .9 } },
    { reply: 11, road: 'active', sentNotice: true, answers: { roadside_shown: .1 } },
    { reply: 12, road: 'PRIVATE_CAUSE', sentNotice: false, answers: {} },
  ].map(r => ({ ...r, at: Date.now(), ok: true, marked: 0, checkup: false, shifted: false, held: 0 }));
  const h = harness({ quickLog: quickLog as any }, { quick: { enabled: true, connectionId: '', model: '' } });
  await tick();
  expect(h.root.textContent).toContain('ready for the next reply');
  expect(h.root.textContent).toContain('included in the narrator’s note');
  expect(h.root.textContent).toContain('held out of the narrator’s note');
  expect(h.root.textContent).toContain('Something came up: 10%');
  expect(h.root.textContent).not.toContain('PRIVATE_CAUSE');
});
