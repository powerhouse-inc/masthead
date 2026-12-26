/**
 * Picking something up, choosing where it goes and putting it down. A drag, the
 * keyboard and a tap all end up here, so they can do the same and say the same.
 *
 * It knows nothing of calendars, columns or React. A screen brings `MoveRules`,
 * and `ui/Moving.tsx` brings the pointer, the keys and the words on the page.
 */

export type Arrow = "left" | "right" | "up" | "down";

/** What dropping one certain thing on one certain place means at this moment. */
export interface Target {
  key: string;
  /** What to press there, in a word or two: `Swap`. */
  verb: string;
  /** Where that is, for the start of a line: `Thu 14 Jan, 10:00`. */
  place: string;
  /** What comes of it, in sentences. */
  says: string;
  /** Why it can't go there, or null if it can. */
  why: string | null;
  /** It is there now, so a drop changes nothing. */
  isHome?: boolean;
}

/**
 * What a screen knows of its things and places at this moment. Whenever others
 * have changed something, it hands over new ones with `follow`.
 */
export interface MoveRules {
  /** What it is called, for sentences. */
  nameOf: (id: string) => string;
  /** Why it has to stay where it is, or null. */
  whyNot: (id: string) => string | null;
  /** The place that choosing starts from, or null if there is none. */
  startOf: (id: string) => string | null;
  /** Why there is none. */
  nowhere: string;
  /** The place that an arrow key leads to, or null if there is none. */
  next: (id: string, from: string, arrow: Arrow) => string | null;
  /** Null if there is no such place. */
  target: (id: string, key: string) => Target | null;
  /** A place that no arrow leads to and that gets a button instead. */
  aside?: (id: string) => { key: string; label: string } | null;
  /** Moves it, says how that ended, and ends in whether it worked. */
  drop: (id: string, key: string) => Promise<boolean>;
}

/** `choose` is with the arrow keys or by a tap on the place. */
export type How = "drag" | "choose";

export interface Held {
  id: string;
  how: How;
  /** The place it would go to now. */
  aim: string | null;
}

export interface Voice {
  /** For screen readers. Others see it happen. */
  tell: (text: string) => void;
  /** For everybody: something isn't possible, and this is why. */
  refuse: (text: string) => void;
}

export interface Mover {
  subscribe: (onChange: () => void) => () => void;
  /** Goes by these rules from now on, and lets go of what they don't move. */
  follow: (rules: MoveRules) => void;
  /** The same object until it changes. */
  held: () => Held | null;
  /** The place that it has been dropped on, until the answer is there. */
  landing: (id: string) => string | null;
  /** Whether something was dropped there and waits for its answer. */
  isTaking: (key: string) => boolean;
  /** What was moved last, and where to. */
  landed: () => { id: string; key: string } | null;
  /** False if it has to stay. Then the reason has been said. */
  pickUp: (id: string, how: How) => boolean;
  aimAt: (key: string | null) => void;
  /** Chooses the next place that way. */
  step: (arrow: Arrow) => void;
  /** On the place it is aimed at, or on another. */
  drop: (key?: string | null) => Promise<void>;
  cancel: () => void;
}

const quoted = (name: string) => `“${name}”`;

export function createMover(first: MoveRules, voice: Voice): Mover {
  let rules = first;
  let held: Held | null = null;
  let landed: { id: string; key: string } | null = null;
  const landing = new Map<string, string>();
  const listeners = new Set<() => void>();
  function changed() {
    for (const listener of listeners) listener();
  }
  function hold(next: Held | null) {
    held = next;
    changed();
  }
  const describe = (id: string, key: string) => {
    const target = rules.target(id, key);
    if (target === null) return "";
    return `${target.place}. ${target.why ?? target.says}`;
  };

  function aimAt(key: string | null) {
    if (held === null || held.aim === key) return;
    hold({ ...held, aim: key });
    if (key !== null) voice.tell(describe(held.id, key));
  }
  function cancel() {
    if (held === null) return;
    const name = quoted(rules.nameOf(held.id));
    hold(null);
    voice.tell(`${name} stays where it was.`);
  }

  return {
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    follow(next) {
      rules = next;
      const why = held === null ? null : rules.whyNot(held.id);
      if (why === null) return;
      hold(null);
      voice.refuse(why);
    },
    held: () => held,
    landing: (id) => landing.get(id) ?? null,
    isTaking: (key) => [...landing.values()].includes(key),
    landed: () => landed,
    pickUp(id, how) {
      const why = landing.has(id)
        ? `${quoted(rules.nameOf(id))} is being moved already.`
        : rules.whyNot(id);
      if (why !== null) {
        voice.refuse(why);
        return false;
      }
      const aim = how === "choose" ? rules.startOf(id) : null;
      if (how === "choose" && aim === null) {
        voice.refuse(rules.nowhere);
        return false;
      }
      landed = null;
      hold({ id, how, aim });
      if (aim !== null) {
        voice.tell(
          `Moving ${quoted(rules.nameOf(id))}. ${describe(id, aim)} The arrow keys choose, Enter drops it, Escape leaves it where it was.`,
        );
      }
      return true;
    },
    aimAt,
    step(arrow) {
      if (held === null) return;
      const from = held.aim ?? rules.startOf(held.id);
      const next = from && rules.next(held.id, from, arrow);
      if (next) aimAt(next);
      else voice.tell("There is nothing further that way.");
    },
    async drop(key = held?.aim ?? null) {
      if (held === null) return;
      const { id, how } = held;
      const target = key === null ? null : rules.target(id, key);
      if (key === null || target === null) {
        if (how === "drag") cancel();
        return;
      }
      if (target.why !== null) {
        // Who chooses has the reason in sight, and can go on choosing.
        if (how === "choose") {
          voice.tell(target.why);
          return;
        }
        hold(null);
        voice.refuse(target.why);
        return;
      }
      if (target.isHome) {
        cancel();
        return;
      }
      landing.set(id, key);
      hold(null);
      const isDone = await rules.drop(id, key);
      landing.delete(id);
      if (isDone) landed = { id, key };
      changed();
    },
    cancel,
  };
}
