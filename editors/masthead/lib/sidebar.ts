/** What stands in the groups of the sidebar, and in what order. */
import type { PostDoc } from "./newsroom.js";
import { placeTrouble } from "./places.js";
import type { Room } from "./room.js";
import type { RunItem } from "./runsheet.js";
import { titleOf } from "./standing.js";
import { capital, joined } from "./time.js";

// ── what goes out next ────────────────────────────────────────────────────

export const NEXT = 5;

/** Each post once, with what leaves of it next. */
export function nextPosts(items: readonly RunItem[]): RunItem[] {
  const seen = new Set<string>();
  const found: RunItem[] = [];
  for (const item of items) {
    if (found.length === NEXT) break;
    if (seen.has(item.post.id)) continue;
    seen.add(item.post.id);
    found.push(item);
  }
  return found;
}

/**
 * How sure it is that it goes out. `trouble` is approved and stays here all the
 * same. Never told by a colour alone: `runState` has the words.
 */
export type RunLook = "sure" | "open" | "trouble";

export const runLook = ({ isApproved, isSure }: RunItem): RunLook =>
  isSure ? "sure" : isApproved ? "trouble" : "open";

/** The post, or for its teasers also where they go. */
export const runTitle = ({ kind, channels, post }: RunItem, room: Room) =>
  kind === "teaser"
    ? `${joined(channels.map(room.channelName))}: ${titleOf(post)}`
    : titleOf(post);

/** Whether it goes out, in a few words. */
export function runState(
  { isApproved, stuck, post, kind }: RunItem,
  room: Room,
): string {
  if (!isApproved) return "Not approved";
  const trouble =
    stuck.length > 0 ? placeTrouble(post.state, stuck[0], room) : null;
  return trouble ?? (kind === "teaser" ? "Teaser, approved" : "Approved");
}

/** Its time, with the day if that isn't today. */
export function runTime({ at }: RunItem, now: number, { times }: Room): string {
  const isToday = times.day(at) === times.day(now);
  const day = isToday ? "" : `${capital(times.dayName(at, now))}, `;
  return `${day}${times.clock(at)}`;
}

// ── what the person is writing ────────────────────────────────────────────

export const DRAFTS = 8;

const parsed = (at: string | null | undefined) => (at ? Date.parse(at) : 0);

/**
 * Texts of this person that nobody has been asked to read yet, or that came
 * back with changes, the last edited first. Ideas have no text, and stand on
 * the board. As its filter does, it goes by the author. Words that aren't saved
 * are newer than any that are, so they are never cut off.
 */
export const draftsOf = (
  posts: readonly PostDoc[],
  personId: string,
  unsaved: ReadonlySet<string> = new Set(),
): PostDoc[] =>
  posts
    .filter(
      ({ state: { status, author } }) =>
        (status === "DRAFT" || status === "CHANGES_REQUESTED") &&
        author?.id === personId,
    )
    .map((post) => ({
      post,
      at: unsaved.has(post.id)
        ? Infinity
        : parsed(post.state.updatedAt ?? post.state.createdAt),
    }))
    .sort(
      (one, other) =>
        Number(other.at > one.at) - Number(other.at < one.at) ||
        one.post.id.localeCompare(other.post.id),
    )
    .map(({ post }) => post);

// ── folding ───────────────────────────────────────────────────────────────

export type Group = "next" | "drafts";

/** From what the device has kept. Anything else counts as nothing. */
export const foldedIn = (kept: string | null): ReadonlySet<Group> =>
  new Set(
    (kept ?? "")
      .split(" ")
      .filter((one): one is Group => one === "next" || one === "drafts"),
  );

export const foldedAfter = (
  folded: ReadonlySet<Group>,
  group: Group,
): string => {
  const next = new Set(folded);
  if (!next.delete(group)) next.add(group);
  return [...next].sort().join(" ");
};

// ── the number ────────────────────────────────────────────────────────────

/** For a small sign. The whole number is read out. */
export const shortCount = (count: number): string =>
  count > 99 ? "99+" : String(count);
