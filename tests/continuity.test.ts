import { describe, expect, test } from 'bun:test';
import { sampleNotebook } from './fixtures';
import { sceneFacts, playerChange, ordinaryActivity, roomMove, repeated } from '../src/scene';
import { peopleAt, relationship } from '../src/people';
import { mergeRevision, stamp, validateNotebook, withoutTimes, type Notebook } from '../src/notebook';
import { visitAfter, type Visit } from '../src/sandbox';
import { applyChanges } from '../src/talk';
import { tidyNotebook } from '../src/tidy';
import { buildNote } from '../src/note';
import { chooseHappening, type Happening } from '../src/roadside';

const reply = (content: string) => ({ id: 'a', role: 'assistant' as const, content });
const user = (content: string) => ({ id: 'p', role: 'user' as const, content });
const facts = (...turns: ReturnType<typeof user | typeof reply>[]) => sceneFacts([...turns, reply('A gull calls.')], sampleNotebook().people);

describe('the current scene', () => {
  test('keep a few physical facts, then release them when someone moves or changes rooms', () => {
    const start = reply('Mira sits beside the desk facing Cole. The door is locked. The keys are on the counter.');
    const before = facts(start);
    expect(before).toContain('facing Cole');
    expect(before).toContain('locked');
    expect(before).toContain('on the counter');
    expect(facts(start, user('I pick up the keys.'))).not.toContain('on the counter');
    expect(facts(start, reply('Mira stands up.'))).not.toContain('beside the desk');
    expect(facts(start, user('I unlock the door.'))).not.toContain('locked');
    expect(facts(start, user('I drive away.'))).toBe('');
    expect(facts(reply('Mira holds the phone.'), reply('She passes it back.'))).toBe('');
    expect(facts(user('I sit by the water.'))).toContain('sit');
    expect(facts(user('I sit by the water.'), user('I stand up.'))).not.toContain('sit');
  });
  test('skip private material, dialogue, unconfirmed actions, tracker plans and the latest reply', () => {
    expect(facts(reply('“Mira sits beside me.” <status>Mira stands near me.</status>'), user('I wish Mira held me.'))).toBe('');
    expect(facts(reply('Mira would sit down. The door might be locked.'), user('I try to sit down.'))).toBe('');
    expect(sceneFacts([reply('Mira holds a glass.')], sampleNotebook().people)).toBe('');
    expect(facts(reply('Mira holds a glass.'))).toContain('glass');
  });
  test('only respond to direct changes of direction', () => {
    for (const s of ['I think about leaving.', '“I drive away,” I joke.', 'If I leave the bar, I lose my seat.', 'I leave the lights on.', 'I walk to her.', 'I walk to the counter.', 'I leave the keys on the table.', 'I want to refuse.', 'I go to sleep.', 'I try to leave.', 'I wonder if I should head out.']) expect(playerChange(s)).toBeUndefined();
    for (const s of ['*I drive away.*', 'I head to Hillside.', 'I walk out of the bar.', 'I leave the shop.', 'I leave the bookshop.', 'I head out.']) expect(playerChange(s)).toBe('leave');
    for (const s of ['"No thanks."', 'I refuse.', 'I change the subject.', 'I turn down the offer.']) expect(playerChange(s)).toBe('decline');
  });
  test('separates direct refusals and routine actions from thoughts and quoted travel', () => {
    for (const line of ['“No, I’m done for tonight.”', '"Stop."', 'Not tonight.', 'I want to stop.']) expect(playerChange(line)).toBe('decline');
    for (const line of ['No worries.', 'I think about stopping.', 'I stop at the deli.', '(OOC: No, thanks.)', 'I walk to the kitchen table.']) expect(playerChange(line)).toBeUndefined();
    expect(roomMove('*I head to the bathroom.*')).toBe(true);
    expect(roomMove('I walk into the kitchen. I drive away.')).toBe(false);
    expect(roomMove('“I head to the bathroom,” I joke.')).toBe(false);
    expect(ordinaryActivity('I put my clothes back on.')).toBe(true);
    expect(ordinaryActivity('I wish I could make breakfast.')).toBe(false);
    expect(ordinaryActivity('“I make breakfast every day,” I say.')).toBe(false);
  });
  test('the same departure can carry different motives without placing anyone in the new room', () => {
    const b = sampleNotebook();
    for (const hint of ['Obsessively checks where her partner goes.', 'Values privacy and leaves others to it.']) {
      b.people[0].hint = hint;
      b.people[1].hint = 'Other room only.';
      const note = buildNote({ notebook: b, clock: b.clock, pace: 'auto', now: 12, recent: '', holdFor: 'Follow the move first.', previousCast: ['mira'] });
      expect(note).toContain(hint);
      expect(note).not.toMatch(/People here|Other room only|patching the chain|Mira now/);
    }
  });
  test('deduplicates repeated character descriptions without editing the notebook', () => {
    const b = sampleNotebook(), p = b.people[0];
    p.own = 'Keeps a brass key.';
    p.sheet = p.depth = p.hint = 'Keeps a brass key';
    for (const light of [true, false]) {
      const note = buildNote({ notebook: b, clock: b.clock, pace: 'auto', now: 12, recent: 'Mira', light });
      expect(note.match(/Keeps a brass key/g)).toHaveLength(1);
    }
    expect(p.hint).toBe('Keeps a brass key');
  });
  test('the selection can change devices even when a different tone was already picked', () => {
    const notice = 'A phone lights up on the bench.';
    const entry = (id: string, notice: string) => ({ id, notice, status: 'ready', trail: ['one'], tone: 'funny' } as Happening);
    const old = { ...entry('one', 'An unknown number flashes.'), tone: 'warm', status: 'done', at: 10, shownAt: 11 } as Happening;
    const book = { ...sampleNotebook(), happenings: [old, entry('two', notice), entry('three', 'A child flies a kite.')] };
    expect(chooseHappening(book, 25, () => 0)?.id).toBe('three');
    expect(chooseHappening(book, 70, () => 0)?.id).toBe('two');
    expect(chooseHappening(book, 70, () => 0, true, ['A notification chimes.'])?.id).toBe('three');
    expect(repeated('The red bicycle blocks the narrow bridge.', ['A red bicycle blocks a narrow bridge!'])).toBe(true);
  });
});

describe('local details', () => {
  const b: Notebook = { ...sampleNotebook(), life: [{ id: 'dock', place: 'Dock', now: 'A new stall.', later: '', aliases: [], people: [], afterHours: 0 }] };
  const visit = (previous: Visit | undefined, reply: number, shown?: number, choice = 'free') =>
    visitAfter(b, previous, { answers: { focus: { type: 'choice', choice, confidence: 1 }, ...(shown !== undefined ? { local_shown: { type: 'noul', noul: shown } } : {}) } } as any, 'Dock', 10, reply, true);
  test('an offer is unconfirmed until the reply shows it. No replay for an unknown result', () => {
    const offer = visit(undefined, 10);
    expect(offer.noticed).toBeUndefined();
    expect(visit(offer, 11, .98).noticed).toBe('A new stall.');
    for (const n of [undefined, .5, .98]) expect(visit(visit(offer, 11, n), 20).cue).toBeUndefined();
    expect(visitAfter(b, offer, null, 'Dock', 10, 12, true).noticed).toBeUndefined();
  });
  test('one retry, spaced out, only during exploration', () => {
    let v = visit(visit(undefined, 10), 11, .01);
    expect(visit(v, 13).cue).toBeUndefined();
    v = visit(v, 14, undefined, 'engaged');
    expect(v.cue).toBeUndefined();
    v = visit(v, 15);
    expect(v.cue).toBe(15);
    expect(visit(visit(v, 16, 0), 22).cue).toBeUndefined();
  });
});

describe('people between visits', () => {
  const start = () => {
    const b = sampleNotebook();
    b.people[0].next = { doing: 'Opened a cafe with Cole.', afterHours: 4, since: 0 };
    b.people[0].bonds = { debt: 'Owes the player a lift.', boundary: 'No calls at work.', trust: 'Trusts the player.' };
    return stamp(withoutTimes(validateNotebook(b)), 20);
  };
  const patch = (b: Notebook, fields: object, now = 21) => mergeRevision(b, validateNotebook(tidyNotebook(applyChanges(b, { people: [{ id: 'mira', ...fields }] }), b)), now, { worldAt: now });
  test('no backdating, restarts, leaks of a future decision, or mutation on rewind', () => {
    const b = start(), p = patch(b, { hint: 'New hint.' });
    expect(p.people[0].next?.since).toBe(20);
    const show = (book: Notebook, who = 'Mira') => buildNote({ notebook: book, recent: who, sandbox: true, clock: book.clock, now: 24, pace: 'auto' });
    expect(show(peopleAt(p, 23))).not.toContain('Opened a cafe');
    const after = peopleAt(p, 24);
    expect(show(after)).toContain('Opened a cafe');
    expect(show(after, 'Cole')).not.toContain('Opened a cafe');
    expect(after.people[0].next).toBeUndefined();
    expect(b.people[0].next?.since).toBe(20);
    expect(patch(b, {}, 25).people[0].doing).toContain('Opened');
  });
  test('meeting early, cancellation or changed work supersedes the plan', () => {
    const b = start();
    for (const revised of [peopleAt(b, 21, [b.people[0]]), patch(b, { next: null }), patch(b, { doing: 'Gone fishing' })]) {
      expect(peopleAt(revised, 30).people[0].doing).not.toContain('cafe');
      expect(revised.people[0].next).toBeUndefined();
    }
  });
  test('distinct ties survive a partial update, an explicit settlement and a reload', () => {
    const b = patch(start(), { bonds: { attraction: 'Drawn to Cole.', friction: 'Still angry about the bet.', trust: 'Trust shaken.' } });
    const later = validateNotebook(JSON.parse(JSON.stringify(patch(b, { bonds: { debt: '' } }))));
    expect(later.people[0].bonds).toEqual({ trust: 'Trust shaken.', attraction: 'Drawn to Cole.', friction: 'Still angry about the bet.', boundary: 'No calls at work.' });
    expect(relationship(later.people[0])).toContain('No calls');
    for (const light of [true, false]) {
      const note = buildNote({ notebook: later, light, recent: 'Mira', now: 20, clock: b.clock, pace: 'auto' });
      expect(note).toContain('Trust shaken');
      expect(note).not.toContain('Owes the player');
    }
  });
  test('a new reaction survives a crowded reminder, older facts stay on file and branches stay independent', () => {
    const old = patch(start(), { bonds: { boundary: 'No calls at work. ' + 'x'.repeat(65), debt: 'd'.repeat(82), trust: 't'.repeat(82), friction: 'f'.repeat(82) } });
    const after = patch(old, { bonds: { attraction: 'Still drawn to Cole after the argument.' } });
    const saved = validateNotebook(JSON.parse(JSON.stringify(patch(after, { doing: 'Working.' }))));
    const text = relationship(saved.people[0]);
    expect(text.length).toBeLessThanOrEqual(225);
    expect(text).toContain('No calls at work.');
    expect(text).toContain('Still drawn to Cole after the argument.');
    expect(saved.people[0].bonds?.trust).toHaveLength(82);
    expect(relationship(old.people[0])).not.toContain('Still drawn');
    for (const light of [true, false]) {
      const show = (recent: string) => buildNote({ notebook: saved, clock: saved.clock, pace: 'auto', now: 22, recent, light });
      expect(show('Mira')).toContain('Still drawn');
      expect(show('Cole')).not.toContain('Still drawn');
    }
  });
  test('bad optional data is ignored locally and the active list is capped', () => {
    const b = start();
    for (const p of b.people) p.next = { doing: 'Gone fishing', afterHours: 4 };
    expect(validateNotebook(b).people.filter(p => p.next)).toHaveLength(3);
    expect(patch(b, { next: { afterHours: -9 }, bonds: { score: 50 } }).people[0].next).toBeUndefined();
  });
});
