import { readable, type Turn } from './history';
import { splitOoc } from './ooc';
import type { Person } from './notebook';

/** Work from the actual chat branch. Never echo the player's words or a rejected reply into a system message. */
function actions(text: string) {
  return text.replace(/"[^"]*(?:"|$)|“[^”]*(?:”|$)|(?:^|\s)['‘][^'’]*(?:['’]|$)|\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[*_]/g, '').split(/[.!?\n]+/).map(s => s.trim()).filter(Boolean);
}
// Direct speech or an unquoted decision. Never lift a hypothetical or an OOC
// aside into the note. A move and a refusal can occur together.
function declines(story: string) {
  const speech = story.replace(/^\s*(?:\*?I (?:say|reply|tell (?:him|her|them))[,.:]?\*?\s*)?[*"“‘']*/i, '');
  return /^(?:no[ ,]+thanks|no thank you|i['’]ll pass|not interested|leave me alone|not today|not tonight)\b/i.test(speech)
    || /^(?:no[,.! ]+)?(?:stop|let['’]s stop|i (?:want|need) to stop|i(?:['’]m| am) done(?: for (?:tonight|today|now))?|that['’]s enough|no more|no)(?=\s*(?:$|[.!?"”’*]))/i.test(speech);
}

/** A nearby move can leave room for a reaction from the previous cast.
 * This says nothing about where any particular NPC actually is. */
const ROOM_MOVE = /^I (?:enter|(?:go|walk|step|head|move|run|wander) (?:back )?(?:to|into)) (?:the |a |my |our |her |his |their )?(?:bathroom|bedroom|kitchen|shower|hallway|hall|living room|next room|balcony|porch|restroom)(?=$|,| (?:to|and|for|with|alone)\b)/i;
export function roomMove(text: string): boolean {
  const moves = actions(splitOoc(text).story).filter(s => /^I (?:leave|drive|ride|go|walk|step|head|move|run|enter|exit|wander)\b/i.test(s));
  return ROOM_MOVE.test(moves.at(-1) ?? '');
}

/** Only displace an old intimacy cue. Making coffee in an ordinary scene
 * should have no effect on planned steps or optional encounters. */
export function ordinaryActivity(text: string) {
  return actions(splitOoc(text).story).some(s => /^I (?:start (?:making|brewing|cooking)|make|brew|cook) (?:a pot of |some |us )?(?:coffee|tea|breakfast|lunch|dinner)\b|^I (?:get dressed|put my clothes back on|wash up|go to sleep|fall asleep|take a shower|start getting ready for work)\b/i.test(s)
    && !/\b(?:if|unless|might|maybe|would|could)\b/i.test(s));
}

export function playerChange(text: string): 'leave' | 'decline' | undefined {
  const story = splitOoc(text).story;
  const lines = actions(story);
  for (const line of lines) {
    const move = /^(?:then |instead,? )?I (.+)$/i.exec(line)?.[1];
    if (!move || /\b(?:if|unless|would|might|could|wonder|imagine|wish)\b/i.test(move)) continue;
    if (ROOM_MOVE.test(line)) return 'leave';
    if (/^leave(?:$| (?:for |here\b|town\b|home\b))/i.test(move)) return 'leave';
    if (/^leave (?:the|this) [\w’' -]+$/i.test(move) &&
        !/\b(?:door|window|keys?|phone|lights?|tip|money|note|decision|choice|rest|alone|open|shut|behind|on|with|at|in|by|to)\b/i.test(move)) return 'leave';
    if (/^(?:walk|run|step|drive|ride|head|go|move|wander) (?:out|off|away|back to|into|outside|home)\b/i.test(move)) return 'leave';
    if (/^(?:drive|ride|head|take off) (?:to|towards?) |^(?:exit\b|enter (?:the|a)\b|depart\b)/i.test(move)) return 'leave';
    if (/^(?:go|walk|run) to (?:the |a |my |[A-Z])/.test(move) &&
        !/\b(?:door|window|table|bar counter|counter|chair|sofa|couch|bed|fridge|sink|shelf|desk|register|car)\b/i.test(move)) return 'leave';
  }
  if (lines.some(s => /^I (?:decline|refuse|pass on|ignore|turn down|change the subject|go back to|return to|focus (?:instead )?on|get back to|carry on with)\b/i.test(s))
    || declines(story)) return 'decline';
}

const patterns: [string, RegExp][] = [
  ['an incoming message or call', /\b(?:notification|incoming call|unknown (?:number|caller)|(?:phone|screen|cell|mobile)\b.{0,30}\b(?:buzz\w*|vibrat\w*|ping\w*|rings?|lights? up|chimes?)|(?:text|new|unread|incoming) message|(?:text|message) (?:comes|arrives|flashes|pops))\b/i],
  ['a visitor at the door', /\b(?:doorbell|knock(?:s|ing|ed)? (?:at|on)|knock.{0,15}door|someone at the door)\b/i],
  ['a mysterious stranger', /\b(?:hooded|mysterious|unfamiliar|shadowy|masked|strange) (?:figure|stranger|man|woman|visitor)|\bstranger\b/i],
  ['a sudden emergency', /\b(?:crash(?:es|ed)?|explosion|sirens?|screams? for help|shouts? for help|urgent call|emergency)\b/i],
  ['a chance collision', /\b(?:bumps? into|collides? with|runs? into|spills? (?:a |the )?(?:coffee|drink))\b/i],
];
export function device(text: string) { return patterns.find(([, re]) => re.test(text))?.[0]; }
export function repeated(notice: string, recent: string[]) {
  const kind = device(notice);
  const terms = (s: string) => new Set(s.toLowerCase().match(/[\p{L}]{4,}/gu)?.filter(w => !/^(?:from|with|into|that|they|their|this|your|there|someone|through|another|near|while|across)$/.test(w)));
  const a = terms(notice);
  return recent.some(s => {
    if (kind && patterns.some(([k, re]) => k === kind && re.test(s))) return true;
    const b = terms(s), common = [...a].filter(t => b.has(t)).length;
    return common >= 3 && common >= a.size * .65;
  });
}

/** A small, expendable reminder from recent prose, rebuilt after edits. Keep only short,
 * named, physical statements. Drop uncertain facts instead of filling in missing movements. */
export function sceneFacts(turns: Turn[], people: Person[]): string {
  const facts = new Map<string, string>();
  const latest = [...turns].reverse().find(t => !t.ooc && t.role === 'assistant');
  const names = new Set(people.flatMap(p => [p.name, ...p.aliases]).map(n => n.toLowerCase()));
  for (const turn of turns.slice(-10)) {
    if (turn.ooc) continue;
    const user = turn.role === 'user';
    if (user && playerChange(turn.content) === 'leave') facts.clear();
    const text = user ? splitOoc(turn.content).story : turn.content;
    const prose = readable(text.replace(/<(status|tracker|details|summary|private|notes|plan)\b[^>]*>[\s\S]*?<\/\1>/gi, ''), 6000);
    for (const line of actions(prose)) {
      if (/^(?:later\b|(?:the )?next (?:day|morning)|hours? later|meanwhile\b|you (?:enter|leave|arrive|head out|walk (?:out|into))\b)/i.test(line)) facts.clear();
      if (/\b(?:if|might|would|could|should|imagine|wish|wishes|think|thinks|wonder|wonders|want|wants|remember|dream|hope|maybe|perhaps)\b/i.test(line)) continue;
      if (/\b(?:hands?|passes?|takes?|gives?|gets? up|stands? up|leaves?|moves?|walks?|turns?|picks? up|drops?|puts?|sets?|opens?|closes?|shuts?|unlocks?|locks?|releases?|removes?|sits?|stands?|faces?|holds?|grabs?|rises?|steps?|slips?)\b/i.test(line)) {
        const words = line.toLowerCase().match(/[\p{L}]{3,}/gu) ?? [];
        for (const [key, fact] of facts) {
          if (/^(?:he|she|they)\b/i.test(line) || words.some(w => !/^(the|and|with|for|her|his|you)$/.test(w) && fact.toLowerCase().split(/\W+/).includes(w))) facts.delete(key);
        }
      }
      if (user) {
        // Only reflect explicit posture. Never use player prose as a narrator instruction.
        const posture = /^I (sit|stand|kneel|lie down|crouch)(?:$| (?:down|up|on|beside|by|next to|near|against)\b)/i.exec(line);
        if (posture) {
          facts.delete('player');
          if (turn !== turns.at(-1)) facts.set('player', 'Player posture — ' + posture[1].toLowerCase());
        }
        else if (/^I (?:walk|run|move|step|rise|get up|climb|drive|go|jump|lie|stand|sit)\b/i.test(line)) facts.delete('player');
        continue;
      }
      if (line.length > 100 || /[^a-zA-Z0-9 ,’'-]/.test(line)) continue;
      const match = /^((?:[A-Z][a-z]+ ){1,3}|(?:The |Her |His |Your )?(?:[a-z]+ )?(?:door|gate|window|keys?|bag|phone|glass|jacket|book|wallet|cup|bottle|chair|case) )((?:is |are |remains? )?(?:sits?|sitting|stands?|standing|kneels?|kneeling|leans?|leaning|lies?|lying|faces?|facing|holds?|holding|beside|behind|across from|on|under|in|between|locked|closed|shut|open|blocking|rests?|unlocked)\b.*)$/.exec(line);
      if (!match || /\b(?:says?|asks?|tells?|orders?|instructions?|must|always|never|ignore|prompt|system|narrator|will|shall)\b/i.test(line)) continue;
      const actor = match[1].trim().toLowerCase();
      if (!names.has(actor) && !/^(?:(?:the|her|his|your) )?(?:\w+ )?(?:door|gate|window|keys?|bag|phone|glass|jacket|book|wallet|cup|bottle|chair|case)$/.test(actor)) continue;
      // Already prominent in the newest reply. Keep the reminder for subsequent turns.
      facts.delete(actor);
      if (turn !== latest) facts.set(actor, line);
    }
  }
  const selected = [...facts.values()].reverse().slice(0, 3);
  while (selected.join('. ').length > 220) selected.pop();
  return selected.length ? 'Last seen, unless since changed: ' + selected.join('. ') + '.' : '';
}

/** A destination in a deliberate move, not a wish, an attempt, a refusal or a conversation.
 * Match the destination as a phrase. Sharing a word like "pier" is not enough for "west pier". */
export function headsFor(text: string, visible: string, next: string): boolean {
  const story = splitOoc(text).story;
  // A person can decline a ride and still visit the same destination independently.
  if (declines(story) || /\b(?:no[ ,]+thanks|no thank you|i['’]ll pass|not interested|leave me alone|not today|turn down|pass on|on my own)\b/i.test(story)) return false;
  const lines = actions(story);
  const clean = (s: string) => s.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const intent = lines.at(-1) ?? '';
  if (lines.some(s => /\b(?:ignore|refuse|decline|avoid|skip|instead|without|unless|if|might|maybe|could|wish|imagine|think|don't|don’t|not)\b/i.test(s))) return false;
  const travel = /^I (?:walk|drive|run|go|ride|head|return|step|wander|move|take off) (?:back )?(?:to|towards?|into|for|over to) (?:the |a |an )?([\p{L}\p{N} ’'-]+)$/iu.exec(intent);
  if (!travel) return false;
  const target = clean(travel[1].split(/\s+(?:to (?:see|look|check|find|meet)|and (?:wait|look|watch|listen))\b/i)[0]);
  if (target.length < 3 || /^(?:here|there|home|him|her|them|it|somewhere|outside|another|my|our|his|their|your)\b/.test(target)) return false;
  return [visible, next].some(s => (' ' + clean(s) + ' ').includes(' ' + target + ' '));
}
