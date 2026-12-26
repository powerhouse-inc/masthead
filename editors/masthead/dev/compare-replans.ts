/**
 * Compares what the page says of moving posts along with their slots with what
 * becomes of them: newsrooms with many posts that get in each other's way. When
 * a slot falls is worked out here once more, from what `Intl` says of a zone.
 * Part of `lib/same-rules.test.ts`.
 */
import { expect } from "vitest";
import { Post } from "../../../document-models/post/index.js";
import { slotTimes } from "../../../lib/slots.js";
import { after, changes } from "../lib/after.js";
import { createMemoryNewsroom } from "../lib/memory-newsroom.js";
import { applied, played } from "../lib/memory-posts.js";
import type { Ready, Slot } from "../lib/newsroom.js";
import { roomOf } from "../lib/room.js";
import { slotChange } from "../lib/slot-moves.js";
import { rulesOf, titleOf } from "../lib/standing.js";
import { Publication } from "../../../document-models/publication/index.js";
import { sampleModules } from "./modules.js";
import { dice, type Dice } from "./random-newsroom.js";
import { SAMPLE_NOW, sampleModuleOf } from "./sample.js";
import { samplePosts } from "./sample-posts.js";
import { fullPublication } from "./sample-publication.js";

/** What has to happen often enough for the comparison to mean something. */
export const replans = {
  moved: 0,
  intoPlaceOfAnother: 0,
  past: 0,
  taken: 0,
  withoutSlot: 0,
  stale: 0,
};

/** Most are six hours apart, as the times below, so slots land on each other. */
const ZONES = [
  ...["Europe/Lisbon", "Asia/Dhaka", "America/Chicago", "Pacific/Fiji"],
  ...["Europe/Berlin", "Asia/Kolkata"],
];
/** Few, so that slots often fall on each other's times. */
const TIMES = ["00:30", "04:00", "10:00", "16:00", "22:00", "23:30"];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const publicationBase = fullPublication();
const postsBase = samplePosts(
  rulesOf(publicationBase.state.global),
  sampleModuleOf,
).filter(({ document }) =>
  ["IDEA", "DRAFT", "IN_REVIEW", "CHANGES_REQUESTED", "APPROVED"].includes(
    document.state.global.status,
  ),
);

function randomRoom({ pick, chance }: Dice) {
  let publication = applied(
    Publication.reducer,
    publicationBase,
    changes.updateSettings({ timezone: pick(ZONES) }),
  );
  // The page doesn't let anybody have two slots at one time.
  const falls = new Set<string>();
  for (const slot of publication.state.global.slots) {
    const time = pick(TIMES);
    const isTwice = falls.has(`${slot.weekday} ${time}`);
    falls.add(`${slot.weekday} ${time}`);
    const step =
      isTwice || chance(0.2)
        ? changes.removeSlot({ id: slot.id })
        : changes.saveSlot({ ...slot, time });
    publication = applied(Publication.reducer, publication, step);
  }
  const { slots, timezone } = publication.state.global;
  const end = new Date(SAMPLE_NOW + 16 * DAY);
  const free = slotTimes(slots, timezone!, new Date(SAMPLE_NOW + 1), end);
  const used = new Set<number>();
  const at = new Date(SAMPLE_NOW).toISOString();
  const by = { id: "noor" };
  const posts = postsBase.map((post) => {
    const inSlot = chance(0.7) && free.length > 0 ? pick(free) : null;
    // Without a slot, they are often where slots fall on another clock.
    const elsewhere = slotTimes(
      slots,
      pick(ZONES),
      new Date(SAMPLE_NOW + 1),
      end,
    );
    const time = (
      inSlot ??
      (elsewhere.length > 0
        ? pick(elsewhere)
        : { at: new Date(SAMPLE_NOW + pick([1, 6, 24]) * HOUR) })
    ).at.getTime();
    const isPlanned = post.document.state.global.schedule !== null;
    if (used.has(time)) {
      return isPlanned
        ? played(post, Post.actions.unschedule({ by, at }))
        : post;
    }
    used.add(time);
    const slotAt = new Date(time).toISOString();
    const slotId = inSlot?.slotId ?? null;
    return played(post, Post.actions.schedule({ slotAt, slotId, by, at }));
  });
  return createMemoryNewsroom({
    publication,
    posts,
    me: "noor",
    modules: sampleModules,
    offset: SAMPLE_NOW - Date.now(),
  });
}

/** What a wall clock shows there, read as if it were in UTC. */
function wall(timezone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hourCycle: "h23",
    dateStyle: "short",
    timeStyle: "short",
  }).formatToParts(at);
  const part = (type: string) =>
    Number(parts.find((one) => one.type === type)?.value);
  return Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
  );
}
/** Monday 00:00 of that week, on the wall clock. */
const mondayOf = (local: number) => {
  const day = Math.floor(local / DAY);
  return (day - ((new Date(local).getUTCDay() + 6) % 7)) * DAY;
};
/** In January no zone here changes its clocks. */
function instantOf({ weekday, time }: Slot, monday: number, timezone: string) {
  const [hours, minutes] = time.split(":").map(Number);
  const local = monday + (weekday - 1) * DAY + (hours * 60 + minutes) * 60_000;
  return local - (wall(timezone, local) - local);
}

const timeOf = ({ posts }: Ready, id: string) => {
  const schedule = posts.find((post) => post.id === id)?.state.schedule;
  return schedule ? Date.parse(schedule.slotAt) : null;
};

export async function compareReplan(seed: number) {
  const random = dice(seed);
  const { pick, chance } = random;
  const newsroom = randomRoom(random);
  const ready = newsroom.snapshot();
  const { slots, timezone } = ready.publication.state;
  const slot = slots.length > 0 ? pick(slots) : null;
  const settings = { timezone: pick(ZONES) };
  const changedSlot = slot && {
    ...slot,
    weekday: pick([slot.weekday, 1, 3, 7]),
    time: pick(TIMES),
  };
  const isTwice = slots.some(
    ({ id, weekday, time }) =>
      id !== slot?.id &&
      weekday === changedSlot?.weekday &&
      time === changedSlot.time,
  );
  const isZone = slot === null || isTwice || chance(0.5);
  const end = after(
    ready,
    isZone ? changes.updateSettings(settings) : changes.saveSlot(changedSlot!),
  );
  if (!end.ok) throw new Error(end.why);
  const now = SAMPLE_NOW;
  const next = end.room.publication;
  const said = slotChange(ready.posts, roomOf(ready), end.room, now);

  // Where each planned post ends, as the page says.
  const ends = new Map<string, number>();
  for (const { id } of ready.posts) {
    const at = timeOf(ready, id);
    if (at !== null) ends.set(id, at);
  }
  for (const { post, to } of said.along) if (to !== null) ends.set(post.id, to);
  expect(new Set(ends.values()).size, "one post for each time").toBe(ends.size);

  for (const post of ready.posts) {
    const from = timeOf(ready, post.id);
    const line = said.along.find((one) => one.post.id === post.id);
    if (from === null || from <= now) {
      expect(line).toBeUndefined();
      continue;
    }
    const own = slots.find(({ id }) => id === post.state.schedule?.slotId);
    const then = next.slots.find(({ id }) => id === own?.id);
    const isShownOtherwise =
      wall(timezone!, from) !== wall(next.timezone!, from);
    if (!own || !then) {
      expect(line !== undefined).toBe(isShownOtherwise);
      expect(line?.to ?? null).toBeNull();
      if (line) replans.withoutSlot++;
      continue;
    }
    const monday = mondayOf(wall(timezone!, from));
    const target = instantOf(then, monday, next.timezone!);
    if (target === from) {
      expect(line).toBeUndefined();
      continue;
    }
    const name = titleOf(post);
    expect(line, `${name} is told`).toBeDefined();
    if (line!.to !== null) {
      expect(line!.to, name).toBe(target);
      expect(target).toBeGreaterThan(now);
      replans.moved++;
      if (ready.posts.some(({ id }) => timeOf(ready, id) === target)) {
        replans.intoPlaceOfAnother++;
      }
    } else if (target <= now) {
      expect(line!.text).toContain("is over already");
      replans.past++;
    } else {
      // Somebody really is there afterwards, and the page names them.
      const other = ready.posts.find(
        ({ id }) => id !== post.id && ends.get(id) === target,
      );
      expect(other, `${name} could have moved`).toBeDefined();
      expect(line!.text).toContain(`“${titleOf(other!)}”`);
      replans.taken++;
    }
  }

  await doIt();

  /** The real thing, with a colleague in between now and then. */
  async function doIt() {
    const { actions } = newsroom.snapshot();
    const change = isZone ? { settings } : { slot: changedSlot! };
    const seen = said.seen.length > 0 ? pick(said.seen) : null;
    const isStale = seen !== null && chance(0.3);
    if (isStale) await actions.unschedule(seen.postId);
    const before = newsroom.snapshot();
    const answer = await actions.replan(change, said.seen);
    const later = newsroom.snapshot();
    if (isStale) {
      expect(answer.ok).toBe(false);
      expect(later.publication.state).toEqual(before.publication.state);
      for (const { id } of later.posts) {
        expect(timeOf(later, id)).toBe(timeOf(before, id));
      }
      replans.stale++;
      return;
    }
    expect(answer).toEqual({ ok: true, value: undefined });
    expect(later.publication.state).toEqual(next);
    for (const { id } of later.posts) {
      expect(timeOf(later, id), id).toBe(ends.get(id) ?? null);
    }
  }
}
