import { describe, expect, test } from 'bun:test';
import { awayPeople, castProblems, followRate, noteSeen } from '../src/cast';
import { buildNote, DRIFT_SHOW } from '../src/note';
import { mergeRevision, validateNotebook, waitsFor, type Notebook, type Preferences } from '../src/notebook';
import { creationMessages } from '../src/prompts';
import { tidyNotebook } from '../src/tidy';
import { sampleNotebook } from './fixtures';

const prefs = (p: Partial<Preferences> = {}): Preferences => ({ tone: 'balanced', twist: true, shape: 'auto', lockShape: false, size: 'auto', ...p });
const waits = waitsFor('medium', 'auto');
const note = (nb: Notebook, extra: Partial<Parameters<typeof buildNote>[0]> = {}) =>
  buildNote({ notebook: nb, pace: 'auto', clock: { day: 1, hour: 18, label: '' }, now: { hours: 10, reply: 40, waits }, recent: 'Mira looks up.', ...extra });

describe('a world that grows', () => {
  test('a first notebook with a tiny cast, or nobody left to meet, is sent back; kept close, it is not', () => {
    const nb = validateNotebook(sampleNotebook());
    const small = structuredClone(nb); small.people = small.people.slice(0, 3);
    expect(castProblems(null, small, prefs()).join(' ')).toContain('at least 5 people');
    expect(castProblems(null, small, prefs({ size: 'wide' })).join(' ')).toContain('at least 7 people');
    expect(castProblems(null, nb, prefs())).toEqual([]);
    expect(castProblems(null, small, prefs({ size: 'close' }))).toEqual([]);
  });
  test('a check-up that leaves nobody new to meet is asked for new people, unless it added some', () => {
    const before = validateNotebook(sampleNotebook());
    const allMet = structuredClone(before); for (const p of allMet.people) p.met = true;
    expect(castProblems(before, allMet, prefs()).join(' ')).toContain('Add two or three new people');
    const grown = structuredClone(allMet); grown.people.push({ ...grown.people[0], id: 'pell', name: 'Pell', aliases: [], met: false });
    expect(castProblems(allMet, grown, prefs())).toEqual([]);
    expect(castProblems(before, allMet, prefs({ size: 'close' }))).toEqual([]);
  });
  test('the planner is told how big the world gets', () => {
    const material = { character: { name: 'Claire', description: '', personality: '', scenario: '', firstMessage: '' }, persona: null, lore: { rules: [], entries: [], index: [], more: 0 }, storySoFar: '', chat: [], replies: [], variables: {} };
    expect(creationMessages(material, prefs())[0].content).toContain('the story should not stay in one place with the same few people');
    expect(creationMessages(material, prefs({ size: 'close' }))[0].content).toContain('kept close');
    expect(creationMessages(material, prefs())[0].content).toContain('"covers"');
  });
});

describe('a recurring cast', () => {
  test('people met but away for a while are found, and one is brought back in a calm stretch', () => {
    const nb = validateNotebook(sampleNotebook());
    const mira = nb.people.find(p => p.id === 'mira')!, oswin = nb.people.find(p => p.id === 'harbor-master')!;
    let seen = noteSeen({}, nb, [mira], 5);
    expect(seen).toEqual({ mira: 5, 'harbor-master': 5 });
    seen = noteSeen(seen, nb, [mira], 38);
    const away = awayPeople(nb, seen, [mira], { hours: 10, reply: 40, waits });
    expect(away.map(a => [a.person.id, a.replies])).toEqual([['harbor-master', 35]]);
    for (const p of nb.people) p.met = true;
    expect(note(nb, { away: [oswin] })).toContain('Someone the player hasn\'t seen in a while could cross their path again');
    expect(note(nb, { away: [oswin], pace: 'quiet' })).not.toContain('hasn\'t seen in a while');
  });
});

describe('lies that need upkeep', () => {
  const lie = (over: Record<string, unknown> = {}) => ({ id: 'upset-stomach', by: 'player', told: ['mira'], said: 'his stomach was upset', hides: 'why he took so long upstairs', status: 'holding', ...over });
  test('they are tidied, kept, and once exposed stay exposed', () => {
    const raw: any = { ...sampleNotebook(), covers: [lie({ by: 'User', told: ['Mira', 'nobody'], status: 'believed' })] };
    const nb = validateNotebook(tidyNotebook(raw));
    expect(nb.covers).toEqual([lie()] as any);
    const exposed = structuredClone(nb); exposed.covers[0].status = 'exposed';
    const dropped: any = structuredClone(exposed); dropped.covers = [];
    expect(validateNotebook(tidyNotebook(dropped, exposed)).covers[0].status).toBe('exposed');
    const undone = structuredClone(exposed); undone.covers[0].status = 'holding';
    expect(() => mergeRevision(exposed, undone, 10)).toThrow('Keep it exposed');
  });
  test('the narrator hears of the player\'s lie only when someone who was told is in the scene; others\' lies stay secret', () => {
    const nb = validateNotebook({ ...sampleNotebook(), covers: [lie(), lie({ id: 'ring-alibi', by: 'harbor-master', told: ['mira'], said: 'he was at the shrine all night', hides: 'the theft' })] });
    const text = note(nb);
    expect(text).toContain('The player character told Mira: "his stomach was upset". They remember it;');
    expect(text).not.toContain('why he took so long upstairs');
    expect(text).not.toContain('shrine all night');
    expect(note(nb, { recent: 'Cole waves.' })).not.toContain('stomach');
    const out = structuredClone(nb); out.covers[0].status = 'exposed';
    expect(note(out)).not.toContain('stomach');
  });
});

describe('getting out of the house', () => {
  test('a storyline that waited too long gives the player a reason to go, unless it is urgent or the story is kept close', () => {
    const nb = validateNotebook({ ...sampleNotebook(), arc: { shape: 'conflict', stage: 'setup', turn: '', main: 'stolen-ring' } });
    nb.threads[0].steps[0].afterHours = 0; nb.threads[0].steps[0].now = true; nb.threads[0].startReply = 10;
    const at = (extra = {}) => note(nb, { now: { hours: 10, reply: 14, waits }, ...extra });
    expect(at()).toContain('or word reaches them, with a reason to go where it is happening');
    expect(at({ size: 'close' })).toContain('or word reaches them, or it happens where they are');
  });
  test('a story of nonstop big moments still meets new people, after a long while without anyone new', () => {
    const nb = validateNotebook(sampleNotebook()); nb.rhythm = 'peak';
    expect(note(nb, { sinceNewFace: 5 })).not.toContain('Someone who could appear');
    expect(note(nb, { sinceNewFace: 25 })).toContain('Someone who could appear if it fits: Cole');
    expect(note(nb, { sinceNewFace: 25, pace: 'quiet' })).not.toContain('Someone who could appear');
    nb.rhythm = 'aftermath';
    expect(note(nb, { sinceNewFace: 25 })).not.toContain('Someone who could appear');
  });
  test('check-ups see where recent scenes took place, and are told to vary the pull', () => {
    const { recentPlaces } = require('../src/controller');
    const v = (location: string) => ({ location, covered: [] });
    expect(recentPlaces([v('Kitchen, Vance Residence'), v('Vance Residence, kitchen'), v('Master Bedroom'), v('Kitchen, Vance Residence')], 'Backyard Patio'))
      .toEqual(['Kitchen, Vance Residence', 'Master Bedroom', 'Kitchen, Vance Residence', 'Backyard Patio']);
    const { checkupMessages } = require('../src/prompts');
    const input: any = { notebook: validateNotebook(sampleNotebook()), pace: 'auto', chat: [], trackerText: '', trackerValues: {}, trackerChecks: [], recipe: { fields: [], note: '' }, clockOwner: { day: 'notebook', hour: 'notebook' }, due: [], skipHours: 0, reason: 'test', preferences: prefs(), resync: false, held: [], notes: [], part: { elapsed: 0, length: 60 }, replan: false, replies: [], lore: { rules: [], entries: [], index: [], more: 0 }, away: [], places: ['Kitchen'] };
    const text = checkupMessages(input).map((m: any) => m.content).join('\n');
    expect(text).toContain('Vary it, never on a schedule');
    expect(checkupMessages({ ...input, preferences: prefs({ size: 'close' }) }).map((m: any) => m.content).join('\n')).not.toContain('Where the story goes');
  });
});

describe('a name is not an entrance', () => {
  const NAMED = 'Named in the chat but not in the scene';
  const nb = () => { const n = validateNotebook(sampleNotebook()); n.people.find(p => p.id === 'cole')!.sheet = 'A big man with a broken nose.'; return n; };
  test('someone only the player named is not in the scene: no sheet, and a line saying what they are busy with', () => {
    const text = note(nb(), { recent: 'Mira looks up.\nI ask if she has seen Cole lately.', narrated: 'Mira looks up.' });
    expect(text).toContain(NAMED);
    expect(text).toContain("- Cole: looking for the ring's owner to sell information.");
    expect(text.slice(text.indexOf('People here'), text.indexOf(NAMED))).not.toContain('Cole');
    expect(text).not.toContain('A big man with a broken nose');
  });
  test('someone the narrator wrote into the scene is here', () => {
    const text = note(nb(), { recent: 'Cole drops onto the bench beside Mira.\nI nod at Cole.', narrated: 'Cole drops onto the bench beside Mira.' });
    expect(text).not.toContain(NAMED);
    expect(text).toContain('A big man with a broken nose');
  });
  test('with a tracker, its list decides, even when the narrator talks about someone', () => {
    const text = note(nb(), { recent: 'Mira says Cole owes her silver.', narrated: 'Mira says Cole owes her silver.', trackerPresent: 'Mira' });
    expect(text).toContain('- Cole:');
    expect(text).not.toContain('A big man with a broken nose');
  });
  test('guidance from the player is left alone, and nobody is both kept away and offered as a new face', () => {
    expect(note(nb(), { recent: 'Mira looks up.\nWhere is Cole?', narrated: 'Mira looks up.' })).not.toContain('Someone who could appear if it fits: Cole');
    expect(note(nb(), { recent: 'Mira looks up.\nWhere is Cole?', narrated: 'Mira looks up.', guided: true })).not.toContain(NAMED);
  });
});

describe('something to act on', () => {
  test('the planner is told to write each step as something that lands in front of the player', () => {
    const sent = creationMessages({ character: { name: 'Mira', description: '', personality: '', scenario: '', firstMessage: '' }, persona: null, lore: { rules: [], entries: [], index: [], more: 0 } as never, storySoFar: '', chat: [], replies: [], variables: {} }, prefs())[0].content;
    expect(sent).toContain('Every step hands them something to act on');
    expect(sent).toContain('"sign": "how it reaches the player, as something they can act on');
  });
});

describe('is the narrator listening', () => {
  const row = (reply: number, marked: number, quiet = false) => ({ reply, ok: true, answers: { due_1: marked ? 0.9 : 0.1 }, marked, ...(quiet ? { quiet: true } : {}) });
  test('replies written while an intimate scene was protected do not count against the narrator', () => {
    const log = [row(2, 1), row(3, 0), ...[4, 5, 7, 8, 9, 10].map(r => row(r, 0, true)), row(6, 1)];
    expect(followRate(log)).toBeNull();
    expect(followRate([...log, row(11, 0), row(12, 1)])).toEqual({ offered: 5, used: 3 });
  });
});


describe('keeping people sounding like themselves', () => {
  const nb = () => {
    const n = validateNotebook(sampleNotebook());
    const mira = n.people.find(p => p.id === 'mira')!, cole = n.people.find(p => p.id === 'cole')!;
    mira.voice = 'Short, dry sentences.'; cole.voice = 'Loud, rambling, full of slang.';
    mira.sheet = 'Mira runs the ferry. '.repeat(80); cole.sheet = 'Cole drifts. '.repeat(80);
    mira.drift = 'She has gone warm and wordy. She is dry and clipped, and makes people earn a yes.'; mira.driftAt = 10;
    return n;
  };
  const scene = { recent: 'Mira and Cole argue by the rail.', narrated: 'Mira and Cole argue by the rail.' };
  test('on a quiet reply: the fix for anyone who has slipped, a check that voices differ, and full sheets', () => {
    const text = note(nb(), { ...scene, now: { hours: 43, reply: 12, waits } });
    expect(text).toContain('Mira has been slipping. Bring them back: She has gone warm and wordy.');
    expect(text).toContain('Before writing lines for Mira and Cole, check each sounds like their own voice');
    expect(text.length).toBeGreaterThan(2500);
  });
  test('on a reply busy with plot: no upkeep, and short sheets', () => {
    const busy = nb(); const storm = busy.threads.find(t => t.id === 'storm')!; storm.speed = 'urgent'; storm.steps[0].afterHours = 0;
    const text = note(busy, { ...scene, now: { hours: 400, reply: 12, waits } });
    expect(text).toContain('What I bring in now:');
    expect(text).not.toContain('has been slipping');
    expect(text).not.toContain('Before writing lines for');
    expect(text.length).toBeLessThan(note(nb(), { ...scene, now: { hours: 43, reply: 12, waits } }).length);
  });
  test('a fix stops showing after a while, so an old one does not linger', () => {
    expect(note(nb(), { ...scene, now: { hours: 43, reply: 10 + DRIFT_SHOW + 1, waits } })).not.toContain('has been slipping');
  });
  test('a fix keeps its reply while unchanged; a new one is stamped afresh; check-ups are told how to write it', () => {
    const before = nb();
    const same = mergeRevision(before, validateNotebook(structuredClone(before)), { hours: 50, reply: 30, waits });
    expect(same.people.find(p => p.id === 'mira')!.driftAt).toBe(10);
    const changed = structuredClone(before); changed.people.find(p => p.id === 'mira')!.drift = 'Mira has turned into a one-note grump.';
    expect(mergeRevision(before, validateNotebook(changed), { hours: 50, reply: 30, waits }).people.find(p => p.id === 'mira')!.driftAt).toBe(30);
    const cleared = structuredClone(before); delete cleared.people.find(p => p.id === 'mira')!.drift;
    expect(mergeRevision(before, validateNotebook(cleared), { hours: 50, reply: 30, waits }).people.find(p => p.id === 'mira')!.drift).toBeUndefined();
    const { checkupMessages } = require('../src/prompts');
    const input: any = { notebook: validateNotebook(sampleNotebook()), pace: 'auto', chat: [], trackerText: '', trackerValues: {}, trackerChecks: [], recipe: { fields: [], note: '' }, clockOwner: { day: 'notebook', hour: 'notebook' }, due: [], skipHours: 0, reason: 'test', preferences: prefs(), resync: false, held: [], notes: [], part: { elapsed: 0, length: 60 }, replan: false, replies: [], lore: { rules: [], entries: [], index: [], more: 0 }, away: [], places: ['Kitchen'] };
    expect(checkupMessages(input).map((m: any) => m.content).join('\n')).toContain('being shrunk to one trait');
    // Check the response against this person's established behavior across modes.
    for (const planner of ['grimoire', 'preset', 'sandbox']) {
      input.preferences = { ...prefs(), planner };
      const rules = checkupMessages(input)[0].content;
      expect(rules).toContain('Preserve extremes such as obsession when grounded');
      expect(rules).toContain('persistence, withdrawal or a different priority can each fit');
      expect(rules).toContain('Record lasting effects');
      expect(rules).not.toContain('come back later with a new angle');
    }
    expect(checkupMessages(input).map((m: any) => m.content).join('\n')).toContain('Standing patterns');
  });
});

describe('when the preset plans the story', () => {
  const nb = () => {
    const n = validateNotebook(sampleNotebook());
    const mira = n.people.find(p => p.id === 'mira')!;
    mira.voice = 'Short, dry sentences.'; mira.sheet = 'Mira runs the ferry and owes nobody.'; mira.drift = 'She has gone soft and chatty.'; mira.driftAt = 10;
    n.story.cameOut = [{ text: 'The ferry is mortgaged to the harbor office.' }];
    n.covers = [{ id: 'lie', by: 'player', told: ['mira'], said: 'I was at the inn all night.', hides: 'the docks', status: 'holding' } as any];
    return n;
  };
  const storm = (n: ReturnType<typeof nb>) => { const s = n.threads.find(t => t.id === 'storm')!; s.speed = 'urgent'; s.steps[0].afterHours = 0; return n; };
  const scene = { recent: 'Mira looks up from the rope. I ask about Cole.', narrated: 'Mira looks up from the rope.' };
  test('the note leaves the plot alone: no pace, arc, storylines, moments, time, or layout', () => {
    const full = note(storm(nb()), { ...scene, now: { hours: 400, reply: 12, waits } });
    const light = note(storm(nb()), { ...scene, now: { hours: 400, reply: 12, waits }, light: true, layout: 'Where things are in the Ferry House: …' });
    expect(full).toContain('What I bring in now:');
    for (const plot of ['What I bring in now:', 'The main storyline is', 'What the story is about', 'Story time', 'Pace:', 'Where things are', 'A moment I could let happen', 'Problems take time']) expect(light).not.toContain(plot);
    expect(light.length).toBeLessThan(full.length);
  });
  test('it keeps the people true and the long memory', () => {
    const light = note(nb(), { ...scene, now: { hours: 43, reply: 12, waits }, light: true });
    expect(light).toContain('People here and what drives them');
    expect(light).toContain('Voice: Short, dry sentences.');
    expect(light).toContain('Mira has been slipping. Bring them back: She has gone soft and chatty.');
    expect(light).toContain('Mira: Mira runs the ferry and owes nobody.');
    expect(light).toContain('The player character told Mira: "I was at the inn all night"');
    expect(light).toContain('Already out in the open (people know it now; keep to it): The ferry is mortgaged to the harbor office.');
    expect(light).toContain('- Cole:');
    expect(light).not.toContain('the docks');
  });
});

describe('what fits in the private note', () => {
  test('four long profiles keep all four voices and leave hidden causes out', () => {
    const nb = sampleNotebook();
    for (const p of nb.people.slice(0, 4)) {
      p.wants = 'w'.repeat(200); p.doing = 'd'.repeat(200); p.sheet = 's'.repeat(2000);
      p.voice = 'v'.repeat(200); p.drift = 'a'.repeat(270);
    }
    const recent = nb.people.slice(0, 4).map(p => p.name).join(', ');
    const light = note(nb, { recent, light: true });
    expect(light.match(/Voice:/g)).toHaveLength(4);
    expect(light.length).toBeLessThan(6100);
    for (const t of nb.threads) { t.hint = ''; t.why = 'PRIVATE CAUSE'; }
    expect(note(nb, { recent })).not.toContain('PRIVATE CAUSE');
  });
});
