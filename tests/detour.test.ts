import { describe, expect, test } from 'bun:test';
import { leaveBehind, localCandidates, readMiss } from '../src/detour';
import { headsFor } from '../src/scene';
import { applyHappenings, happeningLines, happeningQuestions, selectHappening, type Happening } from '../src/roadside';
import { applyChanges } from '../src/talk';
import { sampleNotebook } from './fixtures';
import { validateNotebook, type Notebook } from '../src/notebook';

const market = { id: 'market', place: 'Old Market', aliases: ['Glass Square'], people: [], now: 'A stall is empty.', later: '', afterHours: 0 };
const miss = { place: 'market', result: 'A craft stall opens.', afterHours: 4 };
const event = (where: string, over: Partial<Happening> = {}): Happening => ({
  id: 'sailing', where, notice: 'A chef offers a ride.', trail: ['Two boats wait at the east pier.'], behind: 'Private cause.',
  again: 'The chef is back.', tone: 'warm', size: 'small', ties: [], status: 'ready', miss, ...over,
});
const book = (): Notebook => ({ ...sampleNotebook(), life: [market], happenings: [event('Diner')] });

describe('choosing an optional detour', () => {
  test('uses whole words and known aliases, then similar venues, leaving unknown settings alone', () => {
    const pool = [event('Waterfront'), event('Old Market'), event('A small restaurant'), event('A back alley')];
    expect(localCandidates(pool, book(), 'Glass Square, north end')).toEqual([pool[1]]);
    expect(localCandidates(pool, book(), 'Diner')).toEqual([pool[2]]);
    expect(localCandidates(pool, book(), 'Valley')).toEqual(pool);
    expect(localCandidates(pool, book())).toEqual(pool);
    expect(localCandidates(pool, book(), 'East pier')).toEqual([pool[0]]);
    const abroad = [event('駅前広場'), event('桜公園')];
    expect(localCandidates(abroad, book(), '桜公園')).toEqual([abroad[1]]);
  });
  test('location never jumps the gap, the chance roll, an active encounter or the loud filter', () => {
    const why = (list: Happening[], n = 20, roll = 0) =>
      selectHappening({ ...book(), happenings: list }, n, () => roll, true, [], 'Diner').reason;
    expect(why([event('Diner')], 9)).toBe('gap');
    expect(why([event('Diner')], 12, .25)).toBe('roll');
    expect(why([event('Diner', { status: 'following' })])).toBe('active');
    expect(why([event('Diner', { back: 24 })])).toBe('waiting');
    expect(why([event('Diner', { loud: true })])).toBe('empty');
    expect(why([])).toBe('empty');
  });
  test('travel to a specific lead differs from a refusal, an attempt, a thought or a similarly named place', () => {
    const matches = (s: string) => headsFor(s, 'A bus is headed to Rose Hill.', 'A stall is open at the east pier.');
    expect(matches('I walk to the east pier.')).toBe(true);
    expect(matches('*I drive to Rose Hill.*')).toBe(true);
    expect(matches('I walk to the east pier to look around.')).toBe(true);
    for (const s of ['I walk to the west pier.', 'I leave the diner.', 'I refuse. I walk to the east pier.',
      'I head to Rose Hill instead.', 'I try to drive to Rose Hill.', 'I wish I could go to Rose Hill.',
      '“I walk to the east pier,” I joke.', 'If I walk to the east pier, will it be open?', 'I head to the clubhouse.']) expect(matches(s)).toBe(false);
  });
  test('even a returning encounter in a stalled story leaves the choice open', () => {
    const h = event('Diner', { status: 'out', returning: true, loud: true, at: 10 });
    const lines = happeningLines({ ...book(), rhythm: 'stalled', happenings: [h] }, 10, { offer: true, mystery: false }).join(' ');
    expect(lines).toContain('If ignored');
    expect(lines).not.toMatch(/can’t be ignored|can't be ignored|bursts into|Private cause|craft stall/);
  });
});

describe('a missed opportunity', () => {
  test('a soft optional field, with no ambiguous targets or invalid times', () => {
    for (const bad of [null, {}, { ...miss, afterHours: 0 }, { ...miss, result: '' }, { ...miss, person: 'mira' },
      { ...miss, result: 'x'.repeat(200) }, { ...miss, place: 'bad name' }]) {
      expect(readMiss(bad)).toEqual({});
      expect(validateNotebook({ ...book(), happenings: [event('Diner', { miss: bad as any })] }).happenings![0].miss).toBeUndefined();
    }
  });
  test('replacing a ready opportunity clears the old outcome. Partial corrections keep it', () => {
    const before = book();
    const patch = (data: object) => validateNotebook(applyChanges(before, { happenings: [{ id: 'sailing', ...data }] })).happenings![0];
    expect(patch({ where: 'Restaurant' }).miss).toEqual(miss);
    expect(patch({ notice: 'A new chef arrives.' }).miss).toBeUndefined();
  });
  test('a quiet pass leaves the next note clear and a glance keeps the choice open', () => {
    const lines = (look: boolean) => happeningLines({ ...book(), happenings: [event('Diner', { status: 'out', at: 10, shownAt: 11, engaged: look ? 'looked' : undefined })] }, 12,
      { offer: true, sandbox: true, mystery: false }).join(' ');
    expect(lines(false)).toBe('');
    expect(lines(true)).toContain('east pier');
  });
  test('only a confident pass in Sandbox can schedule a change. Unknown answers never turn into a return', () => {
    const b = { ...book(), happenings: [event('Diner', { status: 'out', at: 10, shownAt: 11 })] };
    const run = (n: number, choice: string, confidence = .99, sandbox = true) => {
      const { marks } = happeningQuestions(b, n);
      return applyHappenings(b, marks, { answers: { roadside_engage: { type: 'choice', choice, confidence } } } as any, n, () => 0, false, sandbox);
    };
    expect(run(12, 'ignored').passed).toBeUndefined();
    expect(run(14, 'ignored').passed).toEqual(miss);
    expect(run(14, 'ignored', .3).passed).toBeUndefined();
    expect(run(14, 'ignored', .3).notebook.happenings![0].status).toBe('done');
    expect(run(14, 'followed').passed).toBeUndefined();
    expect(run(14, 'looked').passed).toBeUndefined();
    expect(run(14, 'ignored', .99, false).passed).toBeUndefined();
  });
  test('private outcomes cannot replace existing plans or affect present, missing or departed regulars', () => {
    const b = book(), regular = { person: 'mira', result: 'Hired a helper.', afterHours: 8 };
    b.life![0] = { ...market, later: 'A sale.', since: 10, afterHours: 8 };
    expect(leaveBehind(b, miss, 12, [])).toBe(b);
    expect(leaveBehind(b, { ...miss, place: 'elsewhere' }, 12, [])).toBe(b);
    expect(leaveBehind(b, regular, 12, [b.people[0]])).toBe(b);
    b.people[0].status = 'gone';
    expect(leaveBehind(b, regular, 12, [])).toBe(b);
    b.people[0].status = 'active';
    for (const p of b.people.slice(1, 4)) p.next = { doing: 'Traveling.', afterHours: 2, since: 12 };
    expect(leaveBehind(b, regular, 12, [])).toBe(b);
    expect(leaveBehind(b, { ...regular, person: 'cole' }, 12, [])).toBe(b);
  });
});
