/**
 * Weekly slots that move with their posts, a process that ends in the middle of
 * that, writes that fail for a while, and the real blog: at random, while posts
 * come due all the time. `../publishing/random-run.test.ts` plays all the rest.
 *
 * - A post goes only at the time that its slot has given it, or at its own one if
 *   it couldn't move along. Never at one that a broken change is to take back.
 * - Nothing goes out twice, before its time or more than two hours after it.
 * - Readers have an article only while it is out, and in its own words.
 * - In the end each post is out, or somebody was told why it isn't.
 *
 * `MASTHEAD_ROUNDS` and `MASTHEAD_SEED` make it longer, or another one.
 */
import { GRACE } from "../../../lib/deliveries.js";
import type { RoomAnswer } from "../../../lib/page-copy.js";
import { clockOf, plannedIn, seenIn } from "../../../lib/planned.js";
import { rulesOf } from "../../../lib/publication.js";
import { replanned } from "../../../lib/replan.js";
import { forgetSettled } from "../replans.js";
import { forgetRooms } from "../room/rooms.js";
import { PEOPLE } from "../testing.js";
import type { Place } from "../publishing/testing.js";
import { createBlogWorld } from "./testing.js";

const ROUNDS = Number(process.env.MASTHEAD_ROUNDS ?? 6);
const SEED = Number(process.env.MASTHEAD_SEED ?? 1);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const { admin, editor } = PEOPLE;
/** A Monday. */
const FIRST = Date.parse("2099-01-05T00:00:00.000Z");

function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const upTo = (most: number) => Math.floor(next() * most);
  return {
    upTo,
    chance: (percent: number) => next() * 100 < percent,
    pick: <T>(all: readonly T[]) => all[upTo(all.length)],
  };
}

const two = (value: number) => String(value).padStart(2, "0");

async function play(seed: number) {
  const { upTo, chance, pick } = randomFrom(seed);
  const wrong: string[] = [];
  const story: string[] = [];
  const say = (what: string) =>
    void story.push(`${new Date().toISOString().slice(5, 16)} ${what}`);
  const fails = (what: string) => {
    say(`WRONG: ${what}`);
    wrong.push(what);
  };
  vi.setSystemTime(FIRST + 7 * 60 * MINUTE);
  forgetRooms();
  forgetSettled();
  const world = await createBlogWorld();
  const { api, driveId, engine } = world;
  const x = await world.channel("x");
  const run = <T>(name: string, args: object, who: string = admin) =>
    api.run<T>(name, { driveId, ...args }, who);
  await run("mastheadUpdateSettings", { timezone: "UTC" });

  // ── the slots and their posts ───────────────────────────────────────────

  interface Slot {
    id: string;
    /** As the publication had it when somebody last looked. */
    time: string;
    /** What the last change of it, done or not, was to make of its posts. */
    fates: Map<string, number>;
  }
  interface Mine {
    id: string;
    name: string;
    /** The time that people have given it, by the last change that was done. */
    decided: number;
  }
  const slots: Slot[] = [];
  const posts: Mine[] = [];
  /** Beside the hour, each slot has minutes of its own, so that none meet. */
  const timeOf = (index: number, hour: number) => `${two(hour)}:0${index}`;
  const on = (from: number, time: string) => {
    const [hours, minutes] = time.split(":").map(Number);
    return from + (hours * 60 + minutes) * MINUTE;
  };
  for (const index of [0, 1, 2]) {
    const time = timeOf(index, 9 + upTo(5));
    const id = await run<string>("mastheadSaveSlot", { weekday: 1, time });
    const slot: Slot = { id, time, fates: new Map() };
    slots.push(slot);
    for (const week of [0, 1]) {
      const from = FIRST + week * 7 * DAY;
      const name = `S${index}W${week}`;
      const to: Place[] = chance(60)
        ? [
            ["blog", "MAIN"],
            [x, "TEASER", { text: `${name} {link}`, delayMinutes: 5 }],
          ]
        : [[x, "POST", { text: name }]];
      const postId = await world.post({
        ...{ to, slotAt: null, title: name, body: name },
        slug: name.toLowerCase(),
      });
      const slotAt = new Date(on(from, time)).toISOString();
      const args = { postId, slotAt, slotId: id };
      await run("mastheadSchedule", args, editor);
      posts.push({ id: postId, name, decided: on(from, time) });
    }
  }
  /** What the publication itself says by now. */
  function watch(): void {
    const { slots: now } = api.publication(driveId);
    for (const slot of slots) {
      const { time } = now.find((one) => one.id === slot.id)!;
      if (time === slot.time) continue;
      slot.time = time;
      for (const post of posts) {
        post.decided = slot.fates.get(post.id) ?? post.decided;
      }
      say(`slot ${slots.indexOf(slot)} is at ${time}`);
    }
  }

  // ── what goes out ───────────────────────────────────────────────────────

  const arrived = new Set<string>();
  const begun = new Set<string>();
  engine.fate = ({ input }) => {
    const [name] = input.text.split(" ");
    if (arrived.has(name)) fails(`${name} went out twice`);
    arrived.add(name);
    return {
      arrives: true,
      says: { kind: "sent", url: "https://social.example/1" },
    };
  };
  function check(): void {
    for (const one of posts) {
      const { status, schedule } = world.stateOf(one.id);
      if (!/PUBLISH/.test(status) || begun.has(one.id)) continue;
      begun.add(one.id);
      const at = Date.parse(schedule!.slotAt);
      const shown = schedule!.slotAt.slice(5, 16);
      say(`${one.name} goes out, for ${shown}`);
      if (at !== one.decided) fails(`${one.name} goes by ${shown}`);
      if (Date.now() < at) fails(`${one.name} goes before its time`);
      if (Date.now() - at > GRACE) fails(`${one.name} goes too late`);
    }
  }
  async function readers(): Promise<void> {
    const blog = await world.blog();
    for (const { id, name } of posts) {
      const { status, deliveries, offBlogAt } = world.stateOf(id);
      const article =
        blog && (await world.articles.one(blog, name.toLowerCase()));
      const place = deliveries.find(({ channelId }) => channelId === "blog");
      const isOut =
        /PUBLISH/.test(status) &&
        offBlogAt === null &&
        place?.status === "SENT";
      if (isOut !== Boolean(article)) {
        fails(`readers ${article ? "have" : "don't have"} ${name}: ${status}`);
      }
      if (article && article.title !== name) fails(`${name} has other words`);
    }
  }

  // ── what happens ────────────────────────────────────────────────────────

  const restart = () => {
    forgetRooms();
    forgetSettled();
    world.restart();
  };
  /** The posts whose writes fail at the moment. */
  let broken: string | undefined;
  api.beforeEveryWrite((id) => {
    if (id === broken) throw new Error("the database is gone");
  });
  async function look(): Promise<void> {
    for (const { id } of posts) {
      // After a failure the timer comes again, and so does this.
      await world.publisher.look(id).catch(() => {});
      await world.publisher.idle();
      check();
    }
  }
  async function move(): Promise<void> {
    const index = upTo(slots.length);
    const { id } = slots[index];
    const { time: before } = slots[index];
    // Mostly to a time that comes soon, which is the worst moment to break off.
    const soon = Math.ceil(Date.now() / MINUTE) + 1 + upTo(8);
    const at = new Date((soon - (soon % 3) + 3 + index) * MINUTE);
    const time = chance(75)
      ? at.toISOString().slice(11, 16)
      : timeOf(index, 8 + upTo(8));
    const slot = { id, weekday: 1, time };
    forgetRooms();
    const answer = await run<RoomAnswer>("mastheadRoom", {}).catch(() => null);
    if (!answer) return;
    const { state } = answer.publication!;
    const now = Date.now();
    const { posts: plan, taken } = plannedIn(answer.posts, rulesOf(state), now);
    const others = state.slots.filter((one) => one.id !== id);
    const next = [...others, { ...slot, label: null, presetId: null }];
    const fates = replanned(
      ...([plan, clockOf(state), clockOf({ ...state, slots: next })] as const),
      ...([now, taken] as const),
    );
    const seen = seenIn(fates).map(({ postId, at, to }) => ({
      ...{ postId, at: at.toISOString(), to: to?.toISOString() ?? null },
    }));
    if (time === before) return;
    slots[index].fates = new Map(
      seenIn(fates).map(({ postId, at, to }) => [postId, (to ?? at).getTime()]),
    );
    const isCut = chance(50);
    const goOn = isCut ? api.stopAt(1 + upTo(4), chance(50)) : () => {};
    const outcome = await run("mastheadReplan", { slot, seen }).then(
      () => "done",
      (error: Error) => error.message.slice(0, 40),
    );
    goOn();
    say(`slot ${index} to ${time}${isCut ? ", cut off" : ""}: ${outcome}`);
    watch();
    if (!isCut) return;
    restart();
    // Then what has moved can't be put back at once.
    if (chance(40)) broken = pick([...slots[index].fates.keys()]);
  }

  const last = FIRST + 7 * DAY + 20 * 60 * MINUTE;
  while (Date.now() < last && wrong.length === 0) {
    const what = upTo(100);
    if (what < 35) await move();
    else if (what < 45) {
      broken = chance(50) ? pick(posts).id : undefined;
      say(broken ? "writes of one post fail" : "all writes work");
    } else if (what < 50) {
      say("a restart");
      restart();
    } else if (what < 55) {
      const { id: postId, name } = pick(posts);
      await run("mastheadTakeOffBlog", { postId }, editor).then(
        () => say(`${name} is taken off the blog`),
        () => {},
      );
    }
    await look();
    watch();
    if (broken === undefined) await readers();
    const hour = new Date().getUTCHours();
    // From the evening of the first day to the morning of the second one.
    if (Date.now() < FIRST + DAY && hour >= 19) {
      vi.setSystemTime(FIRST + 7 * DAY + 7 * 60 * MINUTE);
    } else
      vi.setSystemTime(
        Date.now() + (chance(50) ? 5 + upTo(10) : 5 + upTo(35)) * MINUTE,
      );
  }

  // The world is fine again, and everything comes to an end.
  broken = undefined;
  restart();
  for (let n = 0; n < 4 && wrong.length === 0; n++) {
    await look();
    vi.setSystemTime(Date.now() + 60 * MINUTE);
  }
  watch();
  if (wrong.length === 0) await readers();
  for (const { id, name } of wrong.length === 0 ? posts : []) {
    const { status, missedReason, deliveries } = world.stateOf(id);
    const isTold =
      missedReason !== null ||
      deliveries.some((one) => /FAILED|UNCLEAR|SKIPPED/.test(one.status));
    if (status !== "PUBLISHED" && !isTold) {
      fails(`${name} is ${status}, and nobody is told`);
    }
  }
  return { wrong, story, begun: begun.size };
}

it(
  `keeps its promises for ${ROUNDS} runs from ${SEED}`,
  async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let begun = 0;
    for (let seed = SEED; seed < SEED + ROUNDS; seed++) {
      vi.useFakeTimers({ toFake: ["Date"], now: FIRST });
      try {
        const run = await play(seed);
        begun += run.begun;
        if (run.wrong.length > 0) {
          throw new Error(
            `With MASTHEAD_SEED=${seed} MASTHEAD_ROUNDS=1:\n${run.wrong.join("\n")}\n\n${run.story.join("\n")}`,
          );
        }
      } finally {
        vi.useRealTimers();
      }
    }
    // Otherwise the run has shown nothing.
    expect(begun).toBeGreaterThan(ROUNDS * 3);
  },
  ROUNDS * 60_000,
);
