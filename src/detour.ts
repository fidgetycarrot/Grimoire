import type { Notebook, Person } from './notebook';
import type { Happening } from './roadside';
import { lifeAt, nearby } from './sandbox';
import { MAX_OFFSCREEN } from './people';

const normalize = (s: string) => s.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const kinds = [
  'diner restaurant cafe café eatery bistro cafeteria coffeehouse',
  'pub tavern bar saloon taproom', 'store shop market mall shops bazaar',
  'street streets alley sidewalk intersection boulevard pavement',
  'road highway freeway roadside motorway', 'docks dock wharf marina waterfront pier harbor harbour landing port',
  'woods forest woodland', 'beach shore coastline', 'house home apartment residence flat',
  'station terminal platform', 'office workplace', 'club nightclub disco',
].map(group => new Set(group.split(' ')));
const generic = new Set('in a an the at on near any around by where for with from of or and to place places town city village local busy quiet public small nearby area district inside outside'.split(' '));

/** Only rank. The existing quick check still decides whether the winner actually fits. */
export function localCandidates(pool: Happening[], notebook: Notebook, location?: string): Happening[] {
  if (!location?.trim() || pool.length < 2) return pool;
  const place = nearby(notebook.life ?? [], location);
  const names = [location, ...(place ? [place.place, ...place.aliases] : [])].map(normalize);
  const here = new Set(names.flatMap(s => s.split(' ')));
  const venues = kinds.filter(group => [...here].some(w => group.has(w)));
  const ranked = pool.map(h => {
    const where = normalize(h.where ?? '');
    const words = where.split(' ').filter(t => t.length >= 3 && !generic.has(t));
    const exact = names.some(n => n && (' ' + where + ' ').includes(' ' + n + ' ') && n.split(' ').some(w => words.includes(w)));
    const shared = words.filter(w => here.has(w));
    const score = exact || shared.length >= 2 ? 3 : shared.length ? 2 : venues.some(group => words.some(w => group.has(w))) ? 1 : 0;
    return { h, score };
  });
  const best = Math.max(...ranked.map(x => x.score));
  return ranked.filter(x => x.score === best).map(x => x.h);
}

export interface Miss {
  place?: string;
  person?: string;
  afterHours: number;
  result: string;
}

/** A small optional outcome, never a reason to retry the writer. Exactly one owner. */
export function readMiss(value: unknown): { miss?: Miss } {
  if (!value || typeof value !== 'object') return {};
  const { place, person, afterHours, result } = value as Record<string, unknown>;
  const valid = (x: unknown): x is string => typeof x === 'string' && /^[a-z0-9][a-z0-9-]{0,40}$/.test(x);
  if ((place !== undefined && person !== undefined) || (!valid(place) && !valid(person)) ||
      person === 'player' || typeof result !== 'string' || typeof afterHours !== 'number' ||
      !Number.isFinite(afterHours) || afterHours < 1 || afterHours > 8760) return {};
  const line = result.replace(/<[^>]*>|\{\{[^}]*\}\}/g, ' ').replace(/\s+/g, ' ').trim();
  if (!line || line.length > 148) return {};
  return { miss: { ...(valid(place) ? { place } : { person: person as string }), afterHours, result: line } };
}

/** A confirmed pass can start an existing world clock. Never evict another decision,
 * invent a place, or make someone standing here act offscreen. No timer between sessions. */
export function leaveBehind(book: Notebook, miss: Miss, hours: number, present: Person[]): Notebook {
  const { result, afterHours } = miss;
  if (miss.place) {
    const life = lifeAt(book.life ?? [], hours);
    const owner = life.find(p => p.id === miss.place);
    if (!owner || owner.later || owner.now === result) return book;
    return { ...book, life: life.map(p => p === owner ? { ...p, later: result, afterHours, since: hours } : p) };
  }
  const owner = book.people.find(p => p.id === miss.person && p.status === 'active');
  if (!owner || owner.id === 'player' || owner.next || owner.doing === result || present.some(p => p.id === owner.id) ||
      book.people.filter(p => p.next).length >= MAX_OFFSCREEN) return book;
  return { ...book, people: book.people.map(p => p === owner
    ? { ...p, next: { doing: result, afterHours, since: hours } } : p) };
}
