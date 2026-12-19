import type { Notebook, Person } from './notebook';

const facets = ['boundary', 'debt', 'friction', 'trust', 'attraction', 'ties'] as const;
export type Bonds = Partial<Record<typeof facets[number], string>>;
export const MAX_OFFSCREEN = 3;
export interface Next { doing: string; afterHours: number; since?: number }
const clean = (s: unknown, max: number) => typeof s === 'string' ? s.replace(/<[^>]*>|\{\{[^}]*\}\}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
const fields = (x: unknown): Record<string, unknown> => x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {};

/** Optional fields are never grounds for a paid retry. Omitted facets survive a patch. */
export function personal(raw: Record<string, unknown>, old?: Person): Pick<Person, 'bonds' | 'next'> {
  const out: Pick<Person, 'bonds' | 'next'> = {};
  const bonds: Bonds = {}, patch = fields(raw.bonds);
  // Keep recently changed facts first within the existing six keys. Preserve
  // their order through validation and reload without timestamps or extra text.
  const order = [...new Set([...Object.keys(old?.bonds ?? {}), ...Object.keys(patch)])]
    .filter((k): k is keyof Bonds => facets.some(f => f === k));
  const changed = (k: keyof Bonds) => typeof patch[k] === 'string' && clean(patch[k], 88) !== old?.bonds?.[k];
  if (old) order.sort((a, b) => Number(changed(b)) - Number(changed(a)));
  for (const key of order) {
    const value = clean(typeof patch[key] === 'string' ? patch[key] : old?.bonds?.[key], 88);
    if (value) bonds[key] = value;
  }
  if (Object.keys(bonds).length) out.bonds = bonds;
  const retained = old && (raw.doing === undefined || raw.doing === old.doing) ? old.next : undefined;
  const next = fields('next' in raw ? raw.next : retained);
  const doing = clean(next.doing, 148);
  const hours = typeof next.afterHours === 'number' || typeof next.afterHours === 'string' ? Number(next.afterHours) : NaN;
  if (raw.status !== 'gone' && doing && doing !== raw.doing && Number.isFinite(hours) && hours > 0) {
    out.next = { doing, afterHours: Math.min(8760, Math.max(1, hours)),
      ...(typeof next.since === 'number' && Number.isFinite(next.since) && next.since >= 0 ? { since: next.since } : {}) };
  }
  return out;
}

/** Omit whole facts rather than truncating a negation. Always lead with limits, then the latest changes. */
export function relationship(p: Person) {
  const lines: string[] = [];
  const order = new Set<keyof Bonds>(['boundary', ...Object.keys(p.bonds ?? {}) as (keyof Bonds)[]]);
  for (const key of order) {
    const value = p.bonds?.[key];
    if (!value) continue;
    const next = key + ' — ' + value;
    if ([...lines, next].join('. ').length <= 225) lines.push(next);
  }
  return lines.join('. ');
}

/** One independent action per regular. Keeping the same action must not reset the clock.
 * A changed occupation or an explicit cancellation supersedes an earlier plan. */
export function timeNext(p: Person, old: Person | undefined, now?: number): Person {
  const { next, ...rest } = p;
  if (p.status === 'gone') return rest;
  if (now === undefined) return old?.next && p.doing === old.doing ? { ...rest, next: old.next } : rest;
  if (!next) return rest;
  if (old?.next && old.next.doing === next.doing && old.next.afterHours === next.afterHours) {
    if (old.doing !== p.doing) return rest;
    return { ...rest, next: old.next };
  }
  return { ...rest, next: { ...next, since: now } };
}

/** Pure branch projection. Meeting someone early interrupts their offscreen plan.
 * Rejoining them after a time jump can reveal the result, never the pending plan. */
export function peopleAt(book: Notebook, hours: number, present: Person[] = []): Notebook {
  let changed = false;
  const people = book.people.map(p => {
    if (!p.next) return p;
    const { next, ...rest } = p;
    const due = next.since !== undefined && hours >= next.since + next.afterHours;
    if (!due && !present.some(x => x.id === p.id)) return p;
    changed = true;
    return due ? { ...rest, doing: next.doing } : rest;
  });
  return changed ? { ...book, people } : book;
}
