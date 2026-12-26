/** Which column each post stands in, and which posts somebody is looking for. */
import { heldTime } from "./calendar.js";
import type { BoardView } from "./board-view.js";
import { fit, TYPO, wordsIn } from "./commands.js";
import { needsOf } from "./needs.js";
import type { PostDoc, PostState } from "./newsroom.js";
import { planLook } from "./plan-look.js";
import type { Room } from "./room.js";
import {
  isApproved,
  missedSlotOf,
  slotOf,
  STATUS_NAMES,
  titleOf,
  type Look,
  type Standing,
} from "./standing.js";
import { capital, DAY } from "./time.js";
import type { Day } from "./weeks.js";

/** The columns, from an idea to what is out. */
export const STEPS = [
  "IDEA",
  "DRAFT",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "APPROVED",
  "OUT",
] as const;
export type Step = (typeof STEPS)[number];
/** The archive is a place to put posts as well, and none of the steps. */
export type Column = Step | "ARCHIVED";

export const COLUMN_NAMES: Record<Column, string> = {
  IDEA: "Ideas",
  DRAFT: "Drafts",
  IN_REVIEW: "In review",
  CHANGES_REQUESTED: "Changes asked for",
  APPROVED: "Approved",
  OUT: "Out",
  ARCHIVED: "Archive",
};

export const columnOf = ({ status }: PostState): Column =>
  status === "PUBLISHING" || status === "PUBLISHED" ? "OUT" : status;

/** "Out" shows so many days. */
export const RECENT = 14;
export const recentFrom = (now: number, { times }: Room): Day =>
  times.day(now) - RECENT;

/** Whether it went out so long ago that "Out" leaves it out at first. */
export const isOlder = (
  { status, publishedAt }: PostState,
  room: Room,
  now: number,
): boolean =>
  status !== "PUBLISHING" &&
  !!publishedAt &&
  room.times.day(Date.parse(publishedAt)) < recentFrom(now, room);

// ── order ─────────────────────────────────────────────────────────────────

/** The time that matters: the slot, also a missed one, or when it went out. */
const cardTime = (state: PostState, room: Room): number | null =>
  columnOf(state) === "OUT" || state.status === "ARCHIVED"
    ? heldTime(state)
    : (missedSlotOf(state, room.rules) ?? slotOf(state));

const LAST = Number.MAX_SAFE_INTEGER;
const parsed = (at: string | null | undefined) => (at ? Date.parse(at) : 0);

/** The lower, the higher up: overdue, then soon, and what has no time last. */
function sorted(
  posts: readonly PostDoc[],
  column: Column,
  room: Room,
): PostDoc[] {
  const turn = ({ state }: PostDoc): [number, number] => {
    if (column === "ARCHIVED") {
      const { updatedAt, publishedAt } = state;
      return [0, -Math.max(parsed(updatedAt), parsed(publishedAt))];
    }
    const at = cardTime(state, room);
    if (column === "OUT") {
      return [state.status === "PUBLISHING" ? 0 : 1, -(at ?? 0)];
    }
    // By when it was made: with the last change, it would jump while somebody writes.
    return at === null ? [LAST, -parsed(state.createdAt)] : [at, 0];
  };
  return posts
    .map((post) => ({ post, turn: turn(post) }))
    .sort(
      (one, other) =>
        one.turn[0] - other.turn[0] ||
        one.turn[1] - other.turn[1] ||
        one.post.id.localeCompare(other.post.id),
    )
    .map(({ post }) => post);
}

// ── looking for a post ────────────────────────────────────────────────────

export const tagKey = (tag: string) => tag.trim().toLowerCase();

/** Whether some posts are left out because they don't fit. */
export const isFiltering = ({
  find,
  channel,
  person,
  tag,
  needsMe,
}: BoardView) =>
  channel !== null ||
  person !== null ||
  tag !== null ||
  needsMe ||
  wordsIn(find).length > 0;

/** Whether posts of long ago may be among those to show. */
export const needsOlder = (view: BoardView): boolean =>
  view.showsOlder ||
  view.showsArchived ||
  // What needs somebody is always loaded, however old it is.
  (isFiltering(view) && !view.needsMe);

/** The posts that this person has to deal with, by the rule of the Desk. */
export const neededBy = (
  posts: readonly PostDoc[],
  room: Room,
  now: number,
): ReadonlySet<string> =>
  new Set(needsOf(posts, room, now).flatMap(({ post }) => post?.id ?? []));

function matching(
  posts: readonly PostDoc[],
  view: BoardView,
  needing: ReadonlySet<string>,
): PostDoc[] {
  const { find, channel, person, tag, needsMe } = view;
  const chosen = posts.filter(
    ({ id, state }) =>
      (!needsMe || needing.has(id)) &&
      (channel === null ||
        state.destinations.some(({ channelId }) => channelId === channel)) &&
      (person === null || state.author?.id === person) &&
      (tag === null || state.tags.some((one) => tagKey(one) === tag)),
  );
  const words = wordsIn(find);
  if (words.length === 0) return chosen;
  const ranked = chosen.flatMap((post) => {
    const rank = fit(titleOf(post), words);
    return rank === null ? [] : [{ post, rank }];
  });
  const exact = ranked.filter(({ rank }) => rank < TYPO);
  return (exact.length > 0 ? exact : ranked).map(({ post }) => post);
}

export interface Choice {
  id: string;
  name: string;
}

/** What the filters offer. */
export function choicesOf(
  posts: readonly PostDoc[],
  { publication, fullName, me }: Room,
) {
  const { members, formerMembers } = publication;
  const writers = new Set(posts.map(({ state }) => state.author?.id));
  const people = [
    ...members,
    ...formerMembers.filter(({ id }) => writers.has(id)),
  ];
  const tags = new Map<string, string>();
  for (const { state } of posts) {
    for (const tag of state.tags) {
      const key = tagKey(tag);
      if (key !== "" && !tags.has(key)) tags.set(key, tag.trim());
    }
  }
  return {
    channels: publication.channels.map(({ id, name }): Choice => ({
      id,
      name,
    })),
    people: people.map(({ id }): Choice => ({
      id,
      name: id === me.id ? `${fullName(id)} (you)` : fullName(id),
    })),
    tags: [...tags]
      .map(([id, name]): Choice => ({ id, name }))
      .sort((one, other) => one.name.localeCompare(other.name)),
  };
}

// ── the page ──────────────────────────────────────────────────────────────

export interface BoardPage {
  columns: Record<Step, PostDoc[]>;
  archived: PostDoc[];
  /** How many posts are in the columns. */
  count: number;
  /** How many went out before the last two weeks and are left out. */
  older: number;
  /** How many posts in each column need the person who looks. */
  needed: Record<Step, number>;
}

export function boardOf(
  posts: readonly PostDoc[],
  room: Room,
  now: number,
  view: BoardView,
  needing = neededBy(posts, room, now),
): BoardPage {
  const showsAll = view.showsOlder || isFiltering(view);

  const found = new Map<Column, PostDoc[]>();
  let older = 0;
  for (const post of matching(posts, view, needing)) {
    const column = columnOf(post.state);
    if (column === "OUT" && !showsAll && isOlder(post.state, room, now)) {
      older++;
      continue;
    }
    const others = found.get(column);
    if (others) others.push(post);
    else found.set(column, [post]);
  }
  const inOrder = (column: Column) =>
    sorted(found.get(column) ?? [], column, room);
  const columns = {
    IDEA: inOrder("IDEA"),
    DRAFT: inOrder("DRAFT"),
    IN_REVIEW: inOrder("IN_REVIEW"),
    CHANGES_REQUESTED: inOrder("CHANGES_REQUESTED"),
    APPROVED: inOrder("APPROVED"),
    OUT: inOrder("OUT"),
  };
  const count = STEPS.reduce((sum, step) => sum + columns[step].length, 0);
  const neededIn = (step: Step) =>
    columns[step].filter(({ id }) => needing.has(id)).length;
  const needed = {
    IDEA: neededIn("IDEA"),
    DRAFT: neededIn("DRAFT"),
    IN_REVIEW: neededIn("IN_REVIEW"),
    CHANGES_REQUESTED: neededIn("CHANGES_REQUESTED"),
    APPROVED: neededIn("APPROVED"),
    OUT: neededIn("OUT"),
  };
  return { columns, archived: inOrder("ARCHIVED"), count, older, needed };
}

// ── a card ────────────────────────────────────────────────────────────────

export interface Card extends Look {
  /** Its slot, also a missed one, or when it went out. */
  at: number | null;
  /** The last line. Null where the column says it already. */
  line: Standing | null;
  /**
   * Approved, and it goes nowhere until somebody gives it a slot. It is as black
   * as one that goes out by itself, so the card has to say so.
   */
  lacksSlot: boolean;
}

export function cardOf(state: PostState, room: Room, now: number): Card {
  const { text, urgent, ...look } = planLook(state, room, now);
  const at = cardTime(state, room);
  return {
    ...look,
    at,
    line: lineOf(state, { text, urgent }, room),
    lacksSlot: at === null && isApproved(state, room.rules),
  };
}

function lineOf(
  state: PostState,
  { text, urgent }: Standing,
  room: Room,
): Standing | null {
  if (text === STATUS_NAMES.CHANGES_REQUESTED) {
    const request = state.reviews.findLast(
      ({ verdict }) => verdict === "REQUEST_CHANGES",
    );
    const who = request ? room.shortName(request.reviewer.id) : "somebody";
    return { text: `${capital(who)} asked for a change`, urgent };
  }
  const isPlain = !urgent && text === STATUS_NAMES[state.status];
  return isPlain && state.status !== "PUBLISHING" ? null : { text, urgent };
}

/** A year from now or before, a day needs its year. */
export function cardDate(at: number, now: number, { times }: Room): string {
  const when = capital(times.when(at, now));
  if (Math.abs(now - at) < 300 * DAY) return when;
  const year = new Date(times.day(at) * DAY).getUTCFullYear();
  return when.replace(", ", ` ${year}, `);
}
