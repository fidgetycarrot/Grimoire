import { describe, expect, test } from 'bun:test';
import { sampleNotebook } from './fixtures';
import { lifeAt, localNow, nearby, readLife, updateLife, visitAfter, type LocalLife } from '../src/sandbox';
import { validateNotebook, mergeRevision, stamp, withoutTimes } from '../src/notebook';
import { applyChanges } from '../src/talk';
import { tidyNotebook } from '../src/tidy';
import { buildNote } from '../src/note';
import { lookMessages } from '../src/look';
import { chooseHappening, type Happening } from '../src/roadside';
import { quickQuestions } from '../src/quick';

const shop: LocalLife = { id: 'shop', place: 'East Arcade', aliases: ['The arcade'], people: ['mira'], now: 'Mira has put the dance machine up for sale.', later: 'The dance machine has gone. A table tennis club has taken its space.', afterHours: 8, since: 42 };
const book = () => ({ ...sampleNotebook(), life: [shop] });
const free = { type: 'choice', choice: 'free', confidence: .92 };
const res = (focus = 'free', place = 'place_0') => ({ answers: { focus: { ...free, choice: focus }, local_place: { ...free, choice: place } } }) as any;

describe('the neighborhood', () => {
  test('earlier versions are immutable and only story time advances a place', () => {
    const before = book(), start = stamp(withoutTimes(before), { hours: 42, reply: 10 });
    expect(lifeAt(start.life!, 49.99)[0]).toEqual(shop);
    expect(lifeAt(start.life!, 50)[0]).toMatchObject({ now: shop.later, later: '', since: 50 });
    expect(localNow(before, 50, 'East Arcade, foyer')?.now).toBe(shop.later);
    expect(before.life[0].now).toBe(shop.now);
    const revised = validateNotebook(tidyNotebook({ ...before, life: [{ ...shop, since: 400 }] }, before));
    const later = mergeRevision(before, revised, 51, { worldAt: 51 });
    expect(later.life![0].now).toBe(shop.later);
    expect(later.life![0].since).toBe(50);
    expect(mergeRevision(before, revised, 51).life).toEqual(before.life);
    expect(stamp(withoutTimes(revised), 12).life![0].since).toBe(12);
  });
  test('helping changes the future, omission preserves it, and a false start time is ignored', () => {
    const b = book();
    const input = applyChanges(b, { life: [{ id: 'shop', now: 'An open tournament is under way.', since: 2 }] });
    const revised = mergeRevision(b, validateNotebook(tidyNotebook(input, b)), 44, { worldAt: 44 });
    expect(lifeAt(revised.life!, 100)[0]).toMatchObject({ now: 'An open tournament is under way.', later: '', since: 44, people: ['mira'] });
    expect(updateLife([shop], [], 45)).toEqual([shop]);
    expect(updateLife([shop], [{ ...shop, later: 'New outcome', since: 2 }], 45)[0].since).toBe(45);
  });
  test('no substring guesses, no paid retry for a bad place and a bounded record', () => {
    const list = readLife([null, {}, { place: 'none' }, { ...shop, people: ['bogus', 'Mira'], afterHours: -4 }], new Set(['mira']));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ people: ['mira'], later: '' });
    expect(nearby(list, 'Southeast Arcade')).toBeUndefined();
    expect(nearby(list, 'The Arcade / foyer')?.id).toBe('shop');
    expect(nearby([shop, { ...shop, id: 'second' }], 'East Arcade')).toBeUndefined();
    expect(updateLife([], Array.from({ length: 16 }, (_, i) => ({ ...shop, id: String(i) })), 40)).toHaveLength(12);
  });
  test('the quick check supplies the place without a tracker and remembers a visit without repeating it', () => {
    const b = book();
    const q = quickQuestions(b, 42, '', true, { on: false, sandbox: true }).questions;
    expect(q.focus).toBeDefined();
    expect(q.local_place).toBeDefined();
    expect(q.intimate).toBeDefined();
    expect(JSON.stringify(q)).not.toContain(shop.later);
    const held = visitAfter(b, undefined, res('engaged'), undefined, 42, 3, true);
    expect(held.cue).toBeUndefined();
    const arrive = visitAfter(b, held, res(), undefined, 42, 4, true);
    expect(arrive).toMatchObject({ here: 'shop', cue: 4 });
    const stay = visitAfter(b, arrive, res(), undefined, 43, 5, true);
    expect(stay.cue).toBeUndefined();
    expect(visitAfter(b, stay, res(), undefined, 51, 6, true).cue).toBe(6);
    expect(visitAfter(b, stay, res(), 'Outside town', 51, 6, true).here).toBe('');
    expect(visitAfter(b, stay, res('free', 'elsewhere'), undefined, 51, 6, true).here).toBe('');
  });
  test('only a chosen lead with a matching opening can continue. No overdue rescues, surprise costs or urgent reminders', () => {
    const b = { ...book(), happenings: [{ id: 'chosen', status: 'grown', thread: 'storm' } as Happening] };
    const step = b.threads[1].steps[0];
    step.afterHours = 0; step.now = true; step.cost = 'Forced complication';
    const base = { notebook: b, sandbox: true, recent: '', now: { hours: 52, reply: 66 }, clock: b.clock, pace: 'auto' as const, open: [step.id] };
    const following = { here: '', focus: 'following' as const };
    const next = buildNote({ ...base, visit: following });
    expect(next).toContain(step.sign);
    expect(next).not.toContain(step.cost);
    for (const note of [buildNote({ ...base, visit: following, open: [] }), buildNote({ ...base, visit: { ...following, focus: 'free' } }), buildNote({ ...base, visit: following, guided: true })]) expect(note).not.toContain(step.sign);
    const loud = { ...b, rhythm: 'stalled' as const, happenings: [{ status: 'ready', loud: true, trail: ['one'] } as Happening] };
    expect(chooseHappening(loud, 60, () => 0, true)).toBeNull();
  });
  test('$grimoire has a local option and no access to old plot instructions or tomorrow', () => {
    const b = book();
    const request = lookMessages({ notebook: b, light: true, sandbox: true, said: '', local: shop.now, chat: [], raw: ['OLD PRESET'], place: shop.place, present: [], persona: null });
    const all = JSON.stringify(request);
    expect(all).toContain(shop.now);
    for (const line of [shop.later, 'OLD PRESET', b.story.question, b.threads[0].steps[0].sign]) expect(all).not.toContain(line);
  });
});
