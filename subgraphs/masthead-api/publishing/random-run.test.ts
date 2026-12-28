/**
 * Many posts, places, results, crashes and people at once. Whatever happens:
 *
 * 1. nothing goes out that wasn't approved exactly like that, images included;
 * 2. for each post and channel, over all rounds, at most one arrives without a
 *    person's word in between, and that word counts only from somebody who has
 *    looked after the last one had arrived. "Failed" and "sent" are true whenever
 *    the post says so, and nothing is "failed" that can still arrive;
 * 3. nothing gets stuck without a person being told, and everything ends;
 * 4. no post and no channel waits for the trouble of another;
 * 5. if nothing fails, everything ends as sent, and on time. That has runs of
 *    its own, and at the end of the others a person's word is enough.
 *
 * What it checks comes from what this file has done itself: when it gave a post
 * its time, wrote a text or pressed a button, and when a post arrived. Never from
 * a date that Masthead has written down, which can have the same mistake.
 *
 * `MASTHEAD_ROUNDS` makes the run longer, and `MASTHEAD_SEED` another one.
 */
import type { GlobalStateOf } from "document-model";
import {
  destinationFingerprint,
  fingerprint,
} from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import type { PublishInput } from "../../../integrations/types.js";
import { nextLook } from "../../../processors/post-index/rows.js";
import * as queries from "../../../processors/post-index/queries.js";
import { GRACE, releaseTime } from "../../../lib/deliveries.js";
import { modulesOf } from "../../../lib/publication.js";
import { publicationLock } from "../access.js";
import type { SendResult } from "../engine/results.js";
import { AskLater } from "../engine/runtime.js";
import { withLock } from "../locks.js";
import { introduced } from "../permissions/switchboard.js";
import type { DriveId } from "../permissions/find.js";
import { postLock } from "../post-access.js";
import { PEOPLE } from "../testing.js";
import { createPublisher } from "./publisher.js";
import { Passing } from "./files.js";
import type { SealedRow } from "./ledger.js";
import {
  createCopier,
  missingImages,
  outsideImages,
  wantForReview,
  type Copier,
} from "./images.js";
import * as runtime from "./runtime.js";
import { createScheduler, type Scheduler } from "./scheduler.js";
import { answeredNow, createWorld, type Place } from "./testing.js";
import type { History } from "./step.js";
import { Life, StepFailed, turn, type Fault } from "./testing-process.js";

vi.mock("../../../processors/post-index/queries.js", { spy: true });
vi.mock("./runtime.js", { spy: true });
vi.mock("./files.js", async (original) => ({
  ...(await original()),
  fetchPublic: (url: string) =>
    Promise.resolve({ answer: new Response("ok"), url }),
}));

const ROUNDS = Number(process.env.MASTHEAD_ROUNDS ?? 20);
const SEED = Number(process.env.MASTHEAD_SEED ?? 1);
const STEPS = 110;
const MINUTE = 60_000;
/** The first try, and what may follow by itself until a person is asked. */
const MOST_TRIES = 6;
/** Whatever changes something in the ledger, and can come through late. */
const WRITES = ["seal", "change", "begin", "hold", "letGo"];

const { admin, editor, author } = PEOPLE;
const { actions } = Post;
type State = GlobalStateOf<typeof Post>;
type Delivery = State["deliveries"][number];
type Placed = State["destinations"][number];

/** Always the same numbers for the same seed. */
function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  const upTo = (most: number) => Math.floor(next() * most);
  return {
    upTo,
    pick: <T>(list: readonly T[]): T => list[upTo(list.length)],
    chance: (percent: number) => next() * 100 < percent,
  };
}
type Random = ReturnType<typeof randomFrom>;

interface Waiting {
  channelId: string;
  /** Goes on once it is its turn. */
  go: () => Promise<void>;
}

interface Run {
  channelId: string;
  deliveryId: string;
  input: Omit<PublishInput, "deliveryId">;
  /** Whose account it went to. */
  account?: string;
  /** The post's round when it began. */
  round?: number;
  /** It doesn't come back before that. */
  hangsUntil?: number;
  /** Undefined while it is running. */
  says?: SendResult;
  answer?: (result: SendResult | "ask later") => void;
}

/** The workflow engine and the platforms behind it, with a journal. */
class Outside {
  isOn = true;
  readonly runs: Run[] = [];
  /** Sends that wait for their turn on a channel. */
  readonly line: Waiting[] = [];
  readonly accounts = new Map<string, string>();
  readonly connections = new Map<string, number>();
  private readonly noted = new Set<string>();
  private count = 0;

  constructor(
    private readonly random: Random,
    private readonly arrives: (run: Run) => void,
    private readonly fails: (what: string) => void,
    /** Nothing goes wrong. */
    private readonly isCalm: boolean,
    private readonly isSwitchedOff: (channelId: string) => boolean,
    /** Told of each run that begins, and when Masthead was last asked. */
    private readonly begins: (run: Run, askedAt: number) => void,
    /** Told of each hand-over. */
    private readonly handed: (channelId: string, input: Run["input"]) => void,
    /** Told of a channel that says when to come back. */
    private readonly wants: (run: Run, at: number) => void,
  ) {}

  /** A channel that never takes anything, and what it says. */
  stubborn?: { channelId: string; says: SendResult };

  available = () =>
    Promise.resolve(
      this.isOn
        ? { ok: true as const }
        : { ok: false as const, reason: "Off." },
    );
  accountOf = (channelId: string) =>
    Promise.resolve(this.accounts.get(channelId));
  check = () => Promise.resolve({ ok: true });

  private known(deliveryId: string): SendResult | undefined {
    const mine = this.runs.filter((run) => run.deliveryId === deliveryId);
    if (mine.length === 0) return undefined;
    const says = mine.map((run): SendResult => run.says ?? { kind: "running" });
    const of = (kind: string) => says.findLast((one) => one.kind === kind);
    const newest = says[says.length - 1];
    return (
      of("sent") ??
      of("running") ??
      (of("unclear") || mine[mine.length - 1].input.repeat
        ? {
            ...of("unclear"),
            ...{ kind: "unclear", reason: "An earlier try may have gone out." },
          }
        : newest)
    );
  }

  send = (
    channelId: string,
    deliveryId: string,
    input: Omit<PublishInput, "deliveryId">,
    stop?: () => Promise<string | undefined>,
  ): Promise<SendResult> => {
    this.noted.add(deliveryId);
    this.handed(channelId, input);
    if (!this.isOn) return Promise.reject(new AskLater("off"));
    const known = this.known(deliveryId);
    if (known?.kind === "running") this.fails("two runs of one delivery");
    if (known?.kind === "sent") return Promise.resolve(known);
    if (known && known.kind !== "not-sent" && !input.repeat) {
      return Promise.resolve(known);
    }
    return new Promise((resolve, reject) => {
      const go = async () => {
        const wasOff = this.isSwitchedOff(channelId);
        const askedAt = Date.now();
        // As the bridge does if nobody can say.
        const reason = await stop?.().catch(() => "Nobody can say.");
        if (reason !== undefined) return resolve({ kind: "not-sent", reason });
        if (wasOff && this.isSwitchedOff(channelId)) {
          this.fails("a send to a channel that is switched off");
        }
        const run: Run = {
          ...{ channelId, deliveryId, input: structuredClone(input) },
          account: this.accounts.get(channelId),
        };
        // One that certainly sent nothing doesn't count.
        const mayBeOut = this.runs.findLast(
          (one) =>
            one.deliveryId === deliveryId && one.says?.kind !== "not-sent",
        );
        if (input.repeat && mayBeOut && mayBeOut.account !== run.account) {
          this.fails("a repeat to another account");
        }
        if (!this.isCalm && this.random.chance(25)) {
          run.hangsUntil =
            Date.now() + this.random.pick([130, 200, 300]) * MINUTE;
        }
        this.runs.push(run);
        this.begins(run, askedAt);
        run.answer = (result) =>
          result === "ask later"
            ? reject(new AskLater("nobody can say"))
            : resolve(result === run.says ? this.known(deliveryId)! : result);
      };
      if (this.isCalm || this.random.chance(70)) void go();
      else this.line.push({ channelId, go });
    });
  };

  /** Answers that are still on their way to whoever has asked. */
  readonly answers: (() => void)[] = [];

  outcome = (_channelId: string, deliveryId: string): Promise<SendResult> => {
    if (!this.isOn) return Promise.reject(new AskLater("off"));
    // As it was when somebody asked.
    const says: SendResult =
      this.known(deliveryId) ??
      (this.noted.has(deliveryId)
        ? { kind: "not-sent", reason: "It never began." }
        : { kind: "unclear", reason: "Nobody has seen it." });
    if (this.isCalm || this.random.chance(50)) return Promise.resolve(says);
    return new Promise((resolve) => {
      this.answers.push(() => resolve(says));
    });
  };

  /** The slow answers arrive, all of them or one. */
  answer(most = Infinity): void {
    for (const go of this.answers.splice(0, most)) go();
  }

  running = () => this.runs.filter(({ says }) => !says);
  hanging = () => this.running().filter((run) => run.hangsUntil !== undefined);

  /** One run ends, well or not. */
  finish(run: Run, isFine = this.isCalm): void {
    const { random } = this;
    const url = `https://social.example/${++this.count}`;
    const [arrives, says]: [boolean, SendResult] =
      isFine || random.chance(45)
        ? [true, { kind: "sent", url }]
        : random.pick<[boolean, SendResult]>([
            [true, { kind: "sent" }],
            [false, { kind: "refused", reason: "Too long." }],
            [false, { kind: "refused", reason: "Expired.", reconnect: true }],
            [false, SLOW],
            [false, { kind: "not-sent", reason: "Busy." }],
            [false, { kind: "not-sent", reason: "Busy." }],
            [true, { kind: "unclear", reason: "No answer." }],
            [false, { kind: "unclear", reason: "No answer." }],
          ]);
    const isStubborn = !isFine && this.stubborn?.channelId === run.channelId;
    if (arrives && !isStubborn) this.arrives(run);
    run.says = answeredNow(isStubborn ? this.stubborn!.says : says);
    const { retryAfterMs: wait } = run.says as { retryAfterMs?: number };
    if (wait !== undefined) this.wants(run, Date.now() + wait);
    run.answer?.(!isFine && random.chance(8) ? "ask later" : run.says);
    run.answer = undefined;
  }

  /** Whether this delivery is over at its platform, and nothing goes on. */
  isOver = (channelId: string): boolean =>
    this.isOn &&
    this.answers.length === 0 &&
    this.line.every((one) => one.channelId !== channelId) &&
    this.running().every((one) => one.channelId !== channelId);

  /** The process ends in the middle of whatever is running. */
  crash(): void {
    // They had never begun, and nobody goes on with them.
    this.line.length = 0;
    this.answers.length = 0;
    for (const run of this.running()) {
      run.answer = undefined;
      // It has said when to come back, and nobody has read that.
      if (this.random.chance(30)) {
        run.says = answeredNow(SLOW);
        this.wants(run, Date.now() + SLOW.retryAfterMs);
        continue;
      }
      // What had waited goes out by itself later.
      if (this.random.chance(40)) continue;
      if (this.random.chance(50)) this.arrives(run);
      const reason = "The Switchboard stopped.";
      run.says = answeredNow({ kind: "unclear", reason });
    }
  }
}

const SLOW = {
  ...{ kind: "refused" as const, reason: "Slow." },
  retryAfterMs: 90_000,
};
const ASKED = ["FAILED", "UNCLEAR", "NEEDS_ACTION", "NEEDS_APPROVAL"];
const isFinal = ({ status }: Delivery) =>
  status === "SENT" || status === "SKIPPED";

/** A calm one is without crashes, outages, changes and anything that fails. */
async function play(seed: number, isCalm = false, steps = STEPS) {
  const random = randomFrom(seed);
  const { upTo, pick, chance } = random;
  const wrong: string[] = [];
  const story: string[] = [];
  const say = (what: string) =>
    void story.push(`${new Date().toISOString().slice(8, 19)} ${what}`);
  const fails = (what: string) => {
    say(`WRONG: ${what}`);
    wrong.push(what);
  };

  /**
   * Few posts, and a process that lives longer, so that much happens to each: it
   * is left out while its send hangs, approved anew, and more.
   */
  const isLong = !isCalm && chance(40);
  const most = isLong ? 2 : 7;
  if (isLong) say("few posts, for long");

  const world = await createWorld();
  const { api, driveId, stateOf } = world;
  const x = await world.channel("x");
  const hook = await world.channel("webhook");
  const dev = await world.channel("dev");
  const letter = await world.channel("substack", "https://daily.substack.com");
  const channels = [x, hook, dev, letter];
  const nameOf = (id: string) =>
    ({ [x]: "x", [hook]: "hook", [dev]: "dev", [letter]: "letter" })[id] ?? id;

  // ── what is really out there ──────────────────────────────────────────

  const posts: string[] = [];
  const owner = new Map<string, string>();
  const kept = { ...world.ledger };
  /** The images as they were when somebody approved them. */
  const approvedImages = new Map<string, string | null | undefined>();
  const checks: Promise<void>[] = [];
  const withoutImages = (text = "") => text.replace(/ !\[i\]\([^)]*\)/g, "");

  /** Whether the images in what goes out are those that somebody approved. */
  async function checkImages(key: string, postId: string, markdown: string) {
    if (/img\.example/.test(markdown)) fails(`${key} has another's image`);
    const names = [...markdown.matchAll(/!\[i\]\([^)]*\/([^/)]+)\)/g)];
    const rows = names.length > 0 ? await kept.imagesOf(postId) : [];
    for (const [, name] of names) {
      const row = rows.find((one) => one.name === name);
      const file = await kept.file(name);
      const approved = approvedImages.get(`${postId} ${row?.address}`);
      if (!file?.data || file.data !== approved) {
        fails(`${key} has an image that nobody has approved`);
      }
    }
  }
  const arrivals: { key: string; round?: number; ops: number; at: number }[] =
    [];
  /** For each place that somebody wanted again, the times of what they saw. */
  const looked = new Map<string, number[]>();

  // ── what this run has done itself, and when ───────────────────────────

  /** From when to when something was asked for. It counts at some time between. */
  interface Asking {
    from: number;
    /** Undefined as long as there is no answer. */
    to?: number;
  }
  const endOf = ({ to = Date.now() }: Asking) => to;
  /** The time that people have given a post, at the earliest and the latest. */
  const slots = new Map<string, { from: number; to: Asking }>();
  /** When people, or a channel, last wanted a place to go. */
  const wanted = new Map<string, Asking[]>();
  /** When somebody has said that a place is out, and whether it was taken. */
  const saidOut = new Map<string, Asking & { isTaken?: boolean }>();
  /** When this run first saw that a person was asked for a place by hand. */
  const askedAt = new Map<string, number>();
  /** When a place was last tried, by its round. */
  const lastTry = new Map<string, number>();
  /** When a place really went out, by its round. */
  const wentOut = new Map<string, number>();
  /**
   * The text that somebody last wrote for a place. If the process was killed
   * meanwhile, it can be the one before as well.
   */
  const wrote = new Map<string, string[]>();
  /** How often a place was tried in its round since somebody last wanted it. */
  const tried = new Map<string, number>();
  /** Teasers of articles that were taken down, and how often each may still go. */
  const pointless = new Map<string, number>();
  const placeOf = (postId: string, channelId: string) =>
    `${postId} ${channelId}`;
  const inRound = (
    postId: string,
    channelId: string,
    round = stateOf(postId).publishRound,
  ) => `${placeOf(postId, channelId)} ${round}`;
  const setSlot = (postId: string, slotAt: string) => {
    const at = Date.parse(slotAt);
    slots.set(postId, { from: at, to: { from: at, to: at } });
  };
  function wants(postId: string, channelId: string): Asking {
    const key = placeOf(postId, channelId);
    const one: Asking = { from: Date.now() };
    wanted.set(key, [...(wanted.get(key) ?? []), one]);
    tried.delete(inRound(postId, channelId));
    return one;
  }

  /** When a place was to go, by all that this run knows. */
  function dueHere(
    postId: string,
    channelId: string,
  ): { from: number; to: number } {
    const { destinations } = stateOf(postId);
    const place = destinations.find((one) => one.channelId === channelId)!;
    const main = destinations.find(({ role }) => role === "MAIN");
    const slot = slots.get(postId)!;
    let [from, to] = [slot.from, endOf(slot.to)];
    if (place.role === "TEASER" || place.role === "COPY") {
      // Both kinds here need the main post's link.
      const out = wentOut.get(inRound(postId, main!.channelId));
      const said = saidOut.get(inRound(postId, main!.channelId));
      // Whichever was first, as it was out by then.
      from = Math.min(out ?? Infinity, said?.from ?? Infinity);
      // Without a yes, nobody knows whether their word has counted. With one,
      // it is there, and nobody knows since when: not before it was to go, or
      // for a place by hand before somebody was asked for it.
      const words = wanted.get(placeOf(postId, main!.channelId)) ?? [];
      const isByHand = main!.channelId === letter;
      const asked = askedAt.get(inRound(postId, letter)) ?? Date.now();
      const latest = isCalm
        ? endOf(said ?? { from: 0 })
        : Math.max(
            isByHand ? asked : to,
            // Or it can only have gone out with its last try.
            lastTry.get(inRound(postId, main!.channelId)) ?? 0,
            ...words.map(endOf),
          );
      to = Math.min(out ?? Infinity, said?.isTaken ? latest : Infinity);
    }
    const delay = place.delayMinutes * MINUTE;
    const words = wanted.get(placeOf(postId, channelId)) ?? [];
    return {
      from: from + delay,
      to: Math.max(to + delay, ...words.map(endOf)),
    };
  }

  /** Whatever begins is due, not too late, and has the text of the post. */
  function checkStart(
    channelId: string,
    { text, markdown }: Run["input"],
    askedAt: number,
    most = GRACE,
  ): void {
    const said = withoutImages(
      [dev, "blog"].includes(channelId) ? markdown : text,
    ).replace(/ https:\/\/\S*$/, "");
    const postId = owner.get(said.split(" ")[0]);
    if (!postId) return fails(`a text of nobody's: ${said}`);
    const key = placeOf(postId, channelId);
    const { from, to } = dueHere(postId, channelId);
    const late = Math.round((askedAt - to) / MINUTE);
    // "Publish now" gives a post a time right after its last change, which can be
    // some milliseconds later than the answer.
    if (askedAt - to > most + 1000)
      fails(`${said} is sent ${late} minutes late`);
    if (Date.now() < from) fails(`${said} came before its time`);
    const now = wrote
      .get(key)!
      .map((one) => withoutImages(one).replace(/ \{link\}$/, ""));
    if (!now.includes(said)) {
      fails(`${said} goes, and the post says ${now.join(" or ")}`);
    }
    const tries = (tried.get(inRound(postId, channelId)) ?? 0) + 1;
    tried.set(inRound(postId, channelId), tries);
    if (tries > MOST_TRIES && channelId !== "blog") {
      fails(`${said} is tried again and again`);
    }
  }

  /** A teaser of an article that is gone goes at most if it was on its way. */
  function checkPoint(channelId: string, { text, markdown }: Run["input"]) {
    const postId = owner.get((markdown || text).split(" ")[0]);
    const key = placeOf(postId ?? "", channelId);
    // Handed over is all that Masthead can know: it may have begun by then.
    if (postId) lastTry.set(inRound(postId, channelId), Date.now());
    const left = pointless.get(key);
    if (left === undefined) return;
    pointless.set(key, left - 1);
    if (left === 0) {
      fails(`${shortOf(postId)} ${nameOf(channelId)} points to nothing`);
    }
  }
  function takenDown(postId: string): void {
    const { destinations, deliveries } = stateOf(postId);
    const isMain = destinations.some(
      (one) => one.channelId === "blog" && one.role === "MAIN",
    );
    if (!isMain) return;
    for (const { channelId, status } of deliveries) {
      if (channelId === "blog") continue;
      const { deliveryId } =
        outside.running().find((run) => run.channelId === channelId) ?? {};
      // It can be anywhere between its claim and its platform.
      const isGoing = status === "SENDING" && deliveryId === undefined;
      pointless.set(placeOf(postId, channelId), isGoing ? 1 : 0);
    }
  }

  /** Nobody needs the index to learn what became of a post. */
  function checkResults(): void {
    for (const [short, postId] of owner) {
      for (const { channelId, status } of stateOf(postId).deliveries) {
        if (status !== "SENDING" || !outside.isOver(channelId)) continue;
        if (tried.get(inRound(postId, channelId))) {
          fails(`${short} ${nameOf(channelId)} is over, and nobody is told`);
        }
      }
    }
  }

  const opsOf = (postId: string) =>
    api
      .documents("masthead/post")
      .find(({ header }) => header.id === postId)!
      .operations.global.filter(({ error }) => !error)
      .map(({ action }) => action);

  /** Whether the post's history has an approval of exactly this text. */
  function isApproved(postId: string, channelId: string, text: string) {
    const found = api
      .documents("masthead/post")
      .find(({ header }) => header.id === postId)!;
    if (!Post.utils.isDocumentOfType(found)) throw new Error("no post");
    let post = Post.utils.createDocument(found.initialState);
    return opsOf(postId).some((action) => {
      post = Post.reducer(post, action);
      const state = post.state.global;
      const place = state.destinations.find(
        (one) => one.channelId === channelId,
      );
      const delivery = state.deliveries.find(
        (one) => one.channelId === channelId,
      );
      const { verdict } = action.input as { verdict?: string };
      return (
        verdict === "APPROVE" &&
        (state.status === "APPROVED" || delivery?.approved === true) &&
        withoutImages(place?.text ?? "").replace(/ \{link\}$/, "") === text
      );
    });
  }

  function arrives({ channelId, input, round }: Run): void {
    const { markdown } = input;
    const isArticle = channelId === dev;
    const text = withoutImages(isArticle ? markdown : input.text).replace(
      / https:\/\/\S*$/,
      "",
    );
    const postId = owner.get(text.split(" ")[0]);
    if (!postId) return fails(`a text of nobody's: ${input.text}`);
    const key = `${text.split(" ")[0]} ${nameOf(channelId)}`;
    say(`arrives: ${key}`);
    if (!isApproved(postId, channelId, text)) fails(`${key} wasn't approved`);
    if (JSON.stringify(input).includes("{link}")) fails(`${key} has a {link}`);
    checks.push(checkImages(key, postId, markdown));
    const state = stateOf(postId);
    const main = state.destinations.find(({ role }) => role === "MAIN");
    // One that comes back late can find another round, or a draft.
    if (input.link !== undefined && state.publishRound === round) {
      const link = state.deliveries.find(
        (one) => one.channelId === main?.channelId,
      );
      if (link && link.url !== input.link) fails(`${key} has another link`);
    }
    wentOut.set(inRound(postId, channelId, round), Date.now());
    const ops = opsOf(postId);
    // Whatever the round: it is the same post on the same channel.
    const before = arrivals.findLast((one) => one.key === key);
    const words = ops
      .slice(before?.ops ?? 0)
      .filter(({ type, input: said }) => {
        const {
          by,
          status,
          channelId: to,
        } = said as {
          by?: unknown;
          status?: string;
          channelId?: string;
        };
        return (
          type === "RECORD_DELIVERY" &&
          by != null &&
          status === "QUEUED" &&
          to === channelId
        );
      });
    if (before && words.length === 0) fails(`${key} went out twice`);
    // Whoever looked before the last one arrived can't have seen it.
    const seen = looked.get(placeOf(postId, channelId)) ?? [];
    if (before && !seen.some((at) => at >= before.at)) {
      fails(`${key} went out twice, and nobody has looked in between`);
    }
    arrivals.push({ key, round, ops: ops.length, at: Date.now() });
  }

  /** Whether what the posts say of their deliveries is true. */
  function checkClaims(): void {
    for (const [short, postId] of owner) {
      const state = stateOf(postId);
      for (const { channelId, status, error } of state.deliveries) {
        const place = inRound(postId, channelId);
        if (status === "NEEDS_ACTION" && !askedAt.has(place)) {
          askedAt.set(place, Date.now());
        }
        if (channelId === "blog" || channelId === letter) continue;
        const key = `${short} ${nameOf(channelId)}`;
        if (/lost its sealed copy/.test(error ?? "")) {
          fails(`${key} has lost its copy`);
        }
        const isOut = arrivals.some(
          (one) => one.key === key && one.round === state.publishRound,
        );
        if (isOut && status === "FAILED")
          fails(`${key} says failed, and is out`);
        const isGoing = outside.running().some(({ channelId: to, input }) => {
          const [name] = (input.markdown || input.text).split(" ");
          return to === channelId && name === short;
        });
        if (isGoing && status === "FAILED") {
          fails(`${key} says failed, and can still arrive`);
        }
        if (isOut && status !== "UNCLEAR" && /^Nothing was/.test(error ?? "")) {
          fails(`${key} says that nothing was sent`);
        }
        const last = opsOf(postId).findLast(({ type, input }) => {
          const said = input as { channelId?: string; status?: string };
          return (
            type === "RECORD_DELIVERY" &&
            said.channelId === channelId &&
            said.status === "SENT"
          );
        });
        const isWord =
          (last?.input as { by?: unknown } | undefined)?.by != null;
        if (status === "SENT" && !isOut && !isWord) {
          fails(`${key} says sent, and isn't`);
        }
      }
    }
  }

  // ── the process ───────────────────────────────────────────────────────

  const life = new Life();
  const outside = new Outside(
    ...([random, arrives, fails, isCalm] as const),
    (id) =>
      !api
        .publication(driveId)
        .channels.some((channel) => channel.id === id && channel.enabled),
    (run, askedAt) => {
      const { channelId, input } = run;
      checkStart(channelId, input, askedAt);
      const postId = owner.get((input.markdown || input.text).split(" ")[0]);
      if (postId) {
        run.round = stateOf(postId).publishRound;
        lastTry.set(inRound(postId, channelId), Date.now());
      }
      if (run.hangsUntil) say(`${shortOf(postId)} ${nameOf(channelId)} hangs`);
    },
    checkPoint,
    ({ channelId, input: { markdown, text } }, at) => {
      const postId = owner.get((markdown || text).split(" ")[0])!;
      const key = placeOf(postId, channelId);
      wanted.set(key, [...(wanted.get(key) ?? []), { from: at, to: at }]);
    },
  );
  if (!isCalm && chance(25)) {
    const channelId = pick([x, hook, dev]);
    outside.stubborn = {
      channelId,
      says: pick<SendResult>([{ kind: "not-sent", reason: "Busy." }, SLOW]),
    };
    say(`${nameOf(channelId)} never takes anything`);
  }
  for (const id of channels) {
    outside.accounts.set(id, `@${nameOf(id)}`);
    outside.connections.set(id, 1);
  }
  const { read, write } = introduced().client as unknown as {
    read: object;
    write: Record<
      string,
      (...args: unknown[]) => Promise<{ readable: Promise<unknown> }>
    >;
  };
  const execute = write.execute.bind(write);
  write.execute = life.gate(async (...args: unknown[]) => {
    const handle = await execute(...args);
    const readable = life.gate(() => handle.readable)();
    // Nobody may wait for it any more.
    readable.catch(() => {});
    return { ...handle, readable };
  }, "execute");
  life.gateAll(read, [
    ...["get", "getMany", "find", "resolveIdOrSlug"],
    ...["getIncomingRelationships", "getOutgoingRelationshipEdges"],
  ]);
  life.gateAll(api.permissions, [
    ...["getDocumentProtection", "getDocumentPermissions"],
    ...["loadPermissionSnapshots"],
  ]);
  life.gateAll(world.ledger, Object.keys(world.ledger));
  /** Posts whose copies weren't sealed, and whose text somebody changes now. */
  const urgent = new Set<string>();
  /** Something couldn't be written into a post. */
  let isPostBroken = false;
  life.onFault = (name, args) => {
    if (name) say(`${name} fails`);
    if (name === "execute") isPostBroken = true;
    const [first] = name === "seal" ? (args as [SealedRow[]])[0] : [];
    if (first) urgent.add(first.post_id);
  };
  const { available, accountOf, check, outcome, send } = outside;
  const engine = { available, accountOf, check, outcome, send };
  life.gateAll(engine, ["available", "accountOf", "check"]);
  // Its answer may take long, so it doesn't count as under way.
  engine.send = async (...args) => {
    await life.gate(() => Promise.resolve())();
    // Its own steps have gates, so what it waits for ends with the process.
    const result = await outside.send(...args);
    return life.gate(() => Promise.resolve(result))();
  };
  engine.outcome = async (...args) => {
    await life.gate(() => Promise.resolve())();
    const result = await outside.outcome(...args);
    return life.gate(() => Promise.resolve(result))();
  };

  const blog = life.gate(
    (article: Parameters<typeof world.blog.publish>[0]) => {
      const { postId, copy } = article;
      const [short] = copy.markdown.split(" ");
      const text = withoutImages(copy.markdown);
      if (!isApproved(postId, "blog", text)) fails(`${short} wasn't approved`);
      checks.push(checkImages(`${short} blog`, postId, copy.markdown));
      // Some time can pass between the last look and this.
      const most = GRACE + 31 * MINUTE;
      const input = { text: copy.text, markdown: copy.markdown };
      checkStart("blog", input as Run["input"], Date.now(), most);
      wentOut.set(inRound(postId, "blog"), Date.now());
      return world.blog.publish(article);
    },
  );
  /** Another image at each look, and sometimes none. */
  let looks = 0;
  const fetchImage = life.gate((address: string) => {
    if (!isCalm && ++looks % 5 === 0) {
      return Promise.reject(new Passing("Its server is busy."));
    }
    const data = `${address} as of look ${++looks}`;
    return Promise.resolve({
      ...{ name: `${crypto.randomUUID()}.png`, mime_type: "image/png" },
      ...{ bytes: 3, width: 1, height: 1, data, problem: null },
    });
  });

  let scheduler: Scheduler;
  let copier: Copier;
  /** Whoever runs it has turned publishing off, for as long as it runs. */
  let isOff = false;
  const turnPublishing = (off: boolean) => {
    isOff = off;
    vi.stubEnv("MASTHEAD_PUBLISHING", off ? "off" : "on");
  };
  const round = async (isIndexed = false) => {
    if (isIndexed) refresh();
    await copier.sweep();
    if (!isOff) await scheduler.round();
  };
  function start(): void {
    const sleep = life.gate(() => Promise.resolve());
    copier = createCopier({ ledger: world.ledger, fetchImage, sleep });
    const publisher = createPublisher({
      ...world.parts,
      engine: {
        ...engine,
        available: () => engine.available(),
      },
      blog: () => ({ publish: blog }),
      connectionOf: life.gate((id: string) =>
        Promise.resolve(String(outside.connections.get(id))),
      ),
      getFile: life.gate(world.parts.getFile),
      checkHistory: life.gate((): Promise<History> => {
        if (isCalm || isOver || !chance(8))
          return Promise.resolve({ ok: true });
        say("a history can't be read");
        // For a moment, as after a failure, nobody expects anything of it.
        life.failedAt = Date.now();
        return Promise.resolve({ ok: false, later: "Not just now." });
      }),
      sleep: life.gate(() => Promise.resolve()),
    });
    scheduler = createScheduler({
      publisher,
      index: () => ({}) as queries.Index,
      settleSwaps: () => Promise.resolve(),
      isAllowed: () => Promise.resolve(true),
      sleep: life.gate(() => Promise.resolve()),
    });
  }
  // The API can miss it, and then the publisher has to notice.
  vi.mocked(runtime.isStillGoing).mockImplementation((row) =>
    chance(50)
      ? Promise.race([
          scheduler.isStillGoing(row).catch(() => false),
          // It doesn't wait for long.
          (async () => {
            for (let n = 0; n < 20; n++) await turn();
            return false;
          })(),
        ])
      : Promise.resolve(false),
  );
  life.onEnd = () => {
    say("the process is killed");
    asking.clear();
    void scheduler.stop();
    copier.stop();
    outside.crash();
  };
  start();

  let isOver = false;
  async function revive(): Promise<void> {
    await life.begin();
    const lines = (globalThis as Record<symbol, unknown>)[
      Symbol.for("masthead.lines")
    ] as Map<string, unknown>;
    lines.clear();
    pass(pick([0, 1, 10, 45, 200]));
    turnPublishing(!isOver && chance(15));
    say(`another process starts${isOff ? ", with publishing off" : ""}`);
    start();
    if (isOff || chance(60)) return;
    await blindRound();
  }
  /** The index has seen nothing yet, and what has begun needs none. */
  async function blindRound(): Promise<void> {
    index = [];
    const { failures } = life;
    // Not waited for: a process that is killed in it never ends it.
    void round().catch(() => {});
    await life.quiet();
    if (!life.isDead && life.failures === failures) checkResults();
  }

  // ── the index, which can lag behind ───────────────────────────────────

  type Listed = { id: string; state: State; updated_at: string };
  let index: Listed[] = [];
  const refresh = () => {
    index = posts.map((id) => ({
      id,
      state: structuredClone(stateOf(id)),
      updated_at: String(opsOf(id).length),
    }));
  };
  const rowsOf = (list: [Listed, string | null][], now: Date | string) =>
    Promise.resolve(
      list
        .filter(([, at]) => at !== null && at <= new Date(now).toISOString())
        .map(([{ id, updated_at }, at]) => ({
          ...{ id, updated_at, publication_id: "p" },
          ...{ next_look_at: at, schedule_at: at },
        })) as never,
    );
  vi.mocked(queries.duePosts).mockImplementation((_, now) =>
    rowsOf(
      index.map((one) => [one, nextLook(one.state)]),
      now,
    ),
  );
  vi.mocked(queries.passedPosts).mockImplementation((_, now) =>
    rowsOf(
      index
        .filter(({ state }) => /IDEA|DRAFT|REVIEW|CHANGES/.test(state.status))
        .map((one) => [one, one.state.schedule?.slotAt ?? null]),
      now,
    ),
  );
  vi.mocked(queries.lastSweep).mockImplementation(() =>
    Promise.resolve(new Date()),
  );

  // ── people ────────────────────────────────────────────────────────────

  const pass = (minutes: number) =>
    vi.setSystemTime(Date.now() + minutes * MINUTE + 1);
  const now = () => new Date().toISOString();
  let version = 0;
  let begun = 0;
  /** As the door does it, which this run has no signatures for. */
  const byHand = (postId: string, ...list: Parameters<typeof api.write>[1][]) =>
    withLock(publicationLock(driveId as DriveId), () =>
      withLock(postLock(postId), () => api.write(postId, ...list)),
    );
  /** The same for the text of a place, noted before anybody else can write. */
  const rewriteAs = (
    postId: string,
    { channelId, text }: { channelId: string; text: string },
    change: Parameters<typeof api.write>[1],
  ) =>
    withLock(publicationLock(driveId as DriveId), () =>
      withLock(postLock(postId), async () => {
        const key = placeOf(postId, channelId);
        const before = wrote.get(key)!;
        wrote.set(key, [...before, text]);
        await api.write(postId, change);
        // The post refuses it once it is going out.
        const isIn = stateOf(postId).destinations.some(
          (one) => one.channelId === channelId && one.text === text,
        );
        wrote.set(key, isIn ? [text] : before);
      }),
    );
  const mayStart = (state: State) =>
    !["PUBLISHING", "PUBLISHED", "ARCHIVED"].includes(state.status);

  /** A new text, for an article now and then with an image from elsewhere. */
  const textFor = (short: string, channelId: string) => {
    const image = `![i](https://img.example/${++version}.png)`;
    const hasImage = [dev, "blog"].includes(channelId) && chance(40);
    return `${short} v${version}${hasImage ? ` ${image}` : ""}`;
  };
  /** As the door does it with each change of a post in review. */
  const copyImages = async (postId: string) => {
    const publication = api.publication(driveId);
    await wantForReview(kept, postId, stateOf(postId), publication);
    void copier.copy(postId);
  };
  /** As the door judges an approval. The images are those that people see. */
  async function maySee(
    postId: string,
    places: string[],
    signedAt = now(),
    seen?: Map<string, string | null | undefined>,
  ): Promise<boolean> {
    const publication = api.publication(driveId);
    const images = outsideImages(stateOf(postId), publication, places);
    const missing = await missingImages(kept, postId, images, signedAt);
    if (missing.length > 0) {
      say(`${shortOf(postId)} can't be approved: ${missing[0]}`);
      await copyImages(postId);
      return false;
    }
    const rows = images.length > 0 ? await kept.imagesOf(postId) : [];
    for (const { address } of images) {
      const { name } = rows.find((row) => row.address === address)!;
      const data = (await kept.file(name!))?.data;
      const key = `${postId} ${address}`;
      if (seen && seen.get(address) !== data) {
        fails(`${shortOf(postId)} has an image that wasn't there to be seen`);
      }
      if ((approvedImages.get(key) ?? data) !== data) {
        fails(`${shortOf(postId)} has another copy of an approved image`);
      }
      approvedImages.set(key, data);
    }
    return true;
  }
  interface Signed {
    at: string;
    hash: string;
    /** The images that were there. */
    seen: Map<string, string | null | undefined>;
  }
  /** Somebody has pressed the button, and it takes a minute until it arrives. */
  async function signed(postId: string): Promise<Signed | undefined> {
    if (isCalm || !chance(30)) return undefined;
    const signature: Signed = {
      ...{ at: now(), hash: fingerprint(stateOf(postId)), seen: new Map() },
    };
    // What is there from now on, they haven't seen.
    pass(0);
    for (const { state, address, name } of await kept.imagesOf(postId)) {
      if (state !== "copied") continue;
      signature.seen.set(address, (await kept.file(name!))?.data);
    }
    void copier.copy(postId);
    for (let n = 0; n < 30; n++) await turn();
    pass(1);
    return signature;
  }
  async function approve(postId: string, signature?: Signed): Promise<boolean> {
    const state = stateOf(postId);
    // It is for another text by now.
    if (signature && signature.hash !== fingerprint(state)) return false;
    const { at: signedAt = now(), seen } = signature ?? {};
    const places = state.destinations.map((one) => one.channelId);
    if (!(await maySee(postId, places, signedAt, seen))) return false;
    await world.approve(postId, editor, signedAt);
    say(`${shortOf(postId)} is approved`);
    return true;
  }

  async function newPost(): Promise<void> {
    const short = `P${begun++}`;
    const text = (channelId: string) => textFor(short, channelId);
    const main = pick(["blog", hook, letter]);
    const others = channels.filter((id) => id !== main && id !== letter);
    const delay = () => pick(isCalm ? [0, 5, 60] : [0, 0, 5, 60, 1500]);
    const to: Place[] = chance(70)
      ? [
          [main, "MAIN", { text: text(main) }],
          [x, "TEASER", { text: `${text(x)} {link}`, delayMinutes: delay() }],
          ...(chance(50) ? [[dev, "COPY", { text: text(dev) }] as Place] : []),
        ]
      : others.map((id): Place => [
          id,
          id === dev ? "COPY" : "POST",
          { text: text(id) },
        ]);
    // A copy needs a main place.
    const isAlone = !isCalm && chance(isLong ? 70 : 25);
    const places = isAlone
      ? [[pick([x, hook]), "POST", { text: text(x) }] as Place]
      : to.some(([, role]) => role === "MAIN")
        ? to
        : to.filter(([, role]) => role !== "COPY");
    const slotAt = new Date(Date.now() + (1 + upTo(40)) * MINUTE).toISOString();
    const isReady = isCalm || chance(80);
    const postId = await world.post({
      ...{ to: places, slotAt, isApproved: false, hasCopies: false },
    });
    posts.push(postId);
    owner.set(short, postId);
    setSlot(postId, slotAt);
    for (const [id, , more] of places) {
      wrote.set(placeOf(postId, id), [more!.text!]);
    }
    say(
      `${short} for ${slotAt.slice(11, 16)}: ${places.map(([id, role]) => `${nameOf(id)} ${role}`).join(", ")}`,
    );
    await copyImages(postId);
    if (isCalm) await copier.copy(postId);
    if (isReady) await approve(postId, await signed(postId));
  }

  interface Asked {
    name: string;
    args: Record<string, unknown>;
  }
  /** Requests that take their time to arrive. */
  const slow: Asked[] = [];
  const shortOf = (postId: unknown) =>
    [...owner].find(([, id]) => id === postId)?.[0];
  let hasEnded = false;
  const end = () => {
    hasEnded = true;
    void scheduler!.stop();
    copier!.stop();
    return { wrong, story, arrivals: arrivals.length, steps: life.steps };
  };
  /** Whoever pastes a link is asked about it, and says that it works. */
  const answered = async ({ name, args }: Asked) => {
    const { postId, channelId } = args as { postId: string; channelId: string };
    const asked: Asking = { from: Date.now() };
    const said: Asking & { isTaken?: boolean } = asked;
    if (/Confirm|SaveLink/.test(name)) {
      const place = inRound(postId, channelId);
      const earlier = saidOut.get(place);
      // Said twice, the first one counts.
      if (!earlier?.isTaken) {
        said.from = Math.min(said.from, earlier?.from ?? Infinity);
        saidOut.set(place, said);
      }
    }
    // It can be taken at once, if the channel has an address.
    if (args.url) await api.run(name, args, editor).catch(() => {});
    // A process that was killed keeps its locks, and whoever waits for one gives
    // up after a real minute. By then, another run can be on.
    if (hasEnded) return;
    const word = args.url ? { hasOpened: true } : {};
    const before = slots.get(postId)!;
    if (name === "mastheadRetryDelivery") {
      const key = placeOf(postId, channelId);
      const since = Date.parse(String(args.seenAt));
      looked.set(key, [...(looked.get(key) ?? []), since]);
      const mine = wants(postId, channelId);
      mine.from = asked.from;
      return api.run(name, args, editor).finally(() => (mine.to = Date.now()));
    }
    // Without an answer, it can have counted or not.
    const from = Math.min(before.from, asked.from);
    if (name === "mastheadPublishNow") slots.set(postId, { from, to: asked });
    try {
      const answer = await api.run(name, { ...args, ...word }, editor);
      asked.to = Date.now();
      said.isTaken = true;
      if (name === "mastheadPublishNow") {
        slots.set(postId, { from: asked.from, to: asked });
      }
      if (name === "mastheadTakeOffBlog") takenDown(postId);
      return answer;
    } catch (error) {
      asked.to = Date.now();
      if (name === "mastheadPublishNow") {
        const to = Math.max(endOf(before.to), asked.to);
        slots.set(postId, { from, to: { from, to } });
      }
      throw error;
    }
  };
  /** Requests that this process hasn't answered yet. */
  const asking = new Set<Promise<void>>();
  const ask = ({ name, args }: Asked): void => {
    const label = `${name.slice(8)} ${shortOf(args.postId)} ${nameOf(String(args.channelId))}`;
    const task = answered({ name, args }).then(
      () => say(`${label}: ok`),
      (error: { extensions?: { code?: string } }) =>
        say(`${label}: ${error.extensions?.code ?? "?"}`),
    );
    asking.add(task);
    void task.finally(() => asking.delete(task));
  };

  function decide(postId: string, delivery: Delivery): Asked {
    const { channelId, at: seenAt } = delivery;
    const args = { postId, channelId, seenAt, seenStatus: delivery.status };
    const url = `https://daily.substack.com/p/${++version}`;
    return pick<Asked>([
      { name: "mastheadRetryDelivery", args },
      { name: "mastheadRetryDelivery", args },
      { name: "mastheadConfirmDelivery", args: { ...args, url } },
      { name: "mastheadConfirmDelivery", args },
      { name: "mastheadSaveLink", args: { ...args, url } },
      { name: "mastheadSkipDelivery", args },
    ]);
  }

  /** Somebody changes a refused text, and somebody else approves it. */
  async function rewrite(postId: string, { channelId, status }: Delivery) {
    const state = stateOf(postId);
    const place = state.destinations.find(
      (one) => one.channelId === channelId,
    )!;
    const who = (id: string) => ({ by: { id }, at: now() });
    if (status === "FAILED") {
      const text = `${textFor(shortOf(postId)!, channelId)}${place.role === "TEASER" ? " {link}" : ""}`;
      const reopen = { channelId, text, ...who(author) };
      await rewriteAs(postId, reopen, actions.reopenDestination(reopen));
      await copyImages(postId);
    } else {
      if (!(await maySee(postId, [channelId]))) return;
      const word = wants(postId, channelId);
      await byHand(
        postId,
        actions.reviewDestination({
          ...{ channelId, verdict: "APPROVE", rules: world.rulesNow() },
          contentHash: destinationFingerprint(state, channelId),
          ...who(editor),
        }),
      );
      word.to = Date.now();
      if (!isOff) void scheduler.wake(postId);
    }
  }

  /** A new text for a place, which has to be approved again. */
  async function edit(postId: string, { channelId, role }: Placed) {
    const link = role === "TEASER" ? " {link}" : "";
    const text = `${textFor(shortOf(postId)!, channelId)}${link}`;
    const change = { channelId, text, by: { id: author }, at: now() };
    await rewriteAs(postId, change, actions.editDestination(change));
    await copyImages(postId);
    say(`${shortOf(postId)} is edited`);
  }

  /** The start failed, and somebody finds a mistake before the next one. */
  async function hurry(postId: string): Promise<void> {
    if (!["APPROVED", "IN_REVIEW"].includes(stateOf(postId).status)) return;
    const { destinations } = stateOf(postId);
    const last = destinations.at(-1)!;
    await edit(postId, chance(70) ? last : pick(destinations));
    if (stateOf(postId).status === "DRAFT") {
      const who = { by: { id: author }, at: now() };
      await byHand(postId, actions.submit(who));
      await copyImages(postId);
    }
    if (stateOf(postId).status !== "IN_REVIEW") return;
    await copier.copy(postId);
    let isApproved = false;
    await withLock(publicationLock(driveId as DriveId), async () => {
      isApproved = await approve(postId);
    });
    if (isApproved && mayStart(stateOf(postId))) await plan(postId, 2);
  }
  async function plan(postId: string, minutes: number): Promise<void> {
    const slotAt = new Date(Date.now() + minutes * MINUTE).toISOString();
    const time = { slotAt, by: { id: editor }, at: now() };
    // It counts even if the process is killed before it says so.
    const { from, to } = slots.get(postId)!;
    const at = Date.parse(slotAt);
    slots.set(postId, {
      from: Math.min(from, at),
      to: { from, to: Math.max(endOf(to), at) },
    });
    await byHand(postId, actions.schedule(time));
    setSlot(postId, slotAt);
    say(`${shortOf(postId)} has a time: ${slotAt.slice(11, 16)}`);
  }

  async function somebody(): Promise<void> {
    const [found] = urgent;
    if (found !== undefined && chance(70)) {
      urgent.delete(found);
      return hurry(found);
    }
    // The worst moment: what points to the article is on its way.
    const pointing = posts.find((id) => {
      const { deliveries, offBlogAt } = stateOf(id);
      const has = (isHere: (one: Delivery) => boolean) =>
        deliveries.some(isHere);
      return (
        offBlogAt === null &&
        has((one) => one.channelId === "blog" && one.status === "SENT") &&
        has((one) => one.channelId !== "blog" && one.status === "SENDING")
      );
    });
    if (pointing !== undefined && chance(60)) {
      const args = { postId: pointing };
      return ask({ name: "mastheadTakeOffBlog", args });
    }
    // A call that hangs for so long that nobody waits for it any more, and what
    // people do with its post meanwhile.
    const hanging = outside.hanging().flatMap(({ input }) => {
      return owner.get((input.markdown || input.text).split(" ")[0]) ?? [];
    });
    if (hanging.length > 0 && chance(20)) {
      if (!outside.isOn && chance(50)) outside.isOn = true;
      pass(65);
      refresh();
      return isOff ? undefined : round();
    }
    // Everything was left out, and something of it may be out all the same.
    const again = posts.filter(
      (id) =>
        /DRAFT|IN_REVIEW|ARCHIVED/.test(stateOf(id).status) &&
        outside.runs.some(({ input, says }) => {
          const [short] = (input.markdown || input.text).split(" ");
          const isOver = says?.kind === "refused" || says?.kind === "not-sent";
          return owner.get(short) === id && !isOver;
        }),
    );
    if (hanging.length === 0 && begun < most && chance(45)) return newPost();
    if (posts.length === 0) return;
    const postId =
      again.length > 0 && chance(50)
        ? pick(again)
        : hanging.length > 0 && chance(70)
          ? pick(hanging)
          : pick(posts);
    const state = stateOf(postId);
    const open = state.deliveries.filter((one) => ASKED.includes(one.status));
    if (slow.length > 0 && chance(20))
      return ask(slow.splice(upTo(slow.length), 1)[0]);
    // After a restore, they look at the channels, and say what is there.
    const unsent = state.deliveries.filter(
      (one) => !isFinal(one) && one.channelId !== "blog",
    );
    if (isOff && unsent.length > 0 && chance(50)) {
      const { channelId, at: seenAt } = pick(unsent);
      if (chance(40)) {
        const args = { postId, channelId, seenAt };
        return ask({ name: "mastheadSkipDelivery", args });
      }
      const url = `https://daily.substack.com/p/${++version}`;
      const args = { postId, channelId, seenAt, url };
      return ask({ name: "mastheadConfirmDelivery", args });
    }
    if (open.length > 0) {
      const delivery = pick(open);
      if (/FAILED|APPROVAL/.test(delivery.status) && chance(30)) {
        return rewrite(postId, delivery);
      }
      const { channelId, at: seenAt } = delivery;
      const isHanging =
        delivery.status === "UNCLEAR" && hanging.includes(postId);
      if (delivery.status === "UNCLEAR" && chance(40)) {
        const args = { postId, channelId, seenAt };
        return ask({ name: "mastheadSkipDelivery", args });
      }
      const asked: Asked =
        isHanging && chance(60)
          ? {
              name: "mastheadRetryDelivery",
              args: { postId, channelId, seenAt },
            }
          : decide(postId, delivery);
      if (isHanging && /Retry/.test(asked.name) && chance(50)) {
        // Then nobody can tell them that it is still on its way.
        outside.isOn = false;
        say("the engine is off");
      }
      // Then the next try stops before the hand-over, and says nothing of the
      // one before.
      const isSent = [x, hook, dev].includes(delivery.channelId);
      if (/Retry/.test(asked.name) && isSent && chance(30)) {
        await world.enable(delivery.channelId, false);
      }
      ask(asked);
      if (chance(30)) ask(asked);
      if (chance(30)) slow.push(asked);
      return;
    }
    if (chance(isLong ? 2 : 15))
      return ask({ name: "mastheadTakeOffBlog", args: { postId } });
    if (!mayStart(state) && state.status !== "ARCHIVED") return;
    if (state.status === "APPROVED") {
      const what = upTo(3);
      if (what === 0) ask({ name: "mastheadPublishNow", args: { postId } });
      if (what === 1 && !(isLong && chance(70))) {
        // It has to be approved again.
        const place = pick(state.destinations);
        await edit(postId, place);
      }
      return;
    }
    const who = { by: { id: author }, at: now() };
    if (state.status === "ARCHIVED") {
      say(`${shortOf(postId)} is brought back`);
      return byHand(postId, actions.restore(who)).then(() => {});
    }
    if (state.status === "DRAFT" && chance(15)) {
      say(`${shortOf(postId)} is archived`);
      return byHand(postId, actions.archive(who)).then(() => {});
    }
    if (state.status === "DRAFT") {
      await byHand(postId, actions.submit(who));
      await copyImages(postId);
    }
    if (stateOf(postId).status === "IN_REVIEW") {
      // Read, and approved at once, while nobody else can change it, or earlier.
      const signature = await signed(postId);
      await withLock(publicationLock(driveId as DriveId), async () => {
        if (stateOf(postId).status !== "IN_REVIEW") return;
        await approve(postId, signature);
      });
    }
    if (mayStart(stateOf(postId)) && !stateOf(postId).schedule) {
      await plan(postId, 1 + upTo(again.includes(postId) ? 3 : 30));
    }
  }

  async function weather(): Promise<void> {
    const id = pick([x, hook, dev]);
    switch (upTo(5)) {
      case 0:
        outside.isOn = !outside.isOn || chance(50);
        return say(`the engine is ${outside.isOn ? "on" : "off"}`);
      case 1:
        await world.enable(id, chance(60));
        return;
      case 2:
        outside.accounts.set(id, pick([`@${nameOf(id)}`, "@other"]));
        outside.connections.set(id, outside.connections.get(id)! + 1);
        return;
      default:
        return world.connect(id, `@${nameOf(id)}`);
    }
  }

  // ── the run ───────────────────────────────────────────────────────────

  /** A whole round that nothing has interrupted starts whatever is due. */
  async function wholeRound(): Promise<void> {
    refresh();
    const due = posts.filter((id) => {
      const { status, schedule, approvedAt } = stateOf(id);
      if (status !== "APPROVED" || !schedule || !approvedAt) return false;
      const late = Date.now() - Date.parse(schedule.slotAt);
      return late >= 0 && late < GRACE && approvedAt <= schedule.slotAt;
    });
    const passed = posts.filter((id) => {
      const { status, schedule } = stateOf(id);
      return (
        /IDEA|DRAFT|REVIEW|CHANGES/.test(status) &&
        schedule != null &&
        Date.parse(schedule.slotAt) <= Date.now()
      );
    });
    const changes = new Map(passed.map((id) => [id, opsOf(id).length]));
    // After a failure, a post is left alone for up to ten minutes.
    if (life.fault || Date.now() - life.failedAt < 10 * MINUTE) return;
    const { steps: before, failedAt } = life;
    await round();
    await life.quiet();
    if (life.isDead || isOff || before === life.steps) return;
    if (life.failedAt !== failedAt) return;
    for (const id of due) {
      if (stateOf(id).status === "APPROVED") {
        fails(`${shortOf(id)} was due, and a whole round has passed it over`);
      }
    }
    for (const id of passed) {
      // Somebody can have changed it meanwhile.
      const isSame = opsOf(id).length === changes.get(id);
      if (isSame && stateOf(id).schedule) {
        fails(`${shortOf(id)} isn't told as missed`);
      }
    }
  }

  /** Something comes to its end at a platform, or to its turn. */
  async function somethingEnds(): Promise<void> {
    if (outside.answers.length > 0 && chance(60)) return outside.answer(1);
    const running = outside
      .running()
      .filter(({ hangsUntil = 0 }) => hangsUntil <= Date.now());
    const waiting = outside.line.splice(upTo(outside.line.length), 1).at(0);
    if (waiting && chance(60)) {
      // In an emergency, an admin switches the channel off.
      const isOff = chance(20) && world.enable(waiting.channelId, false);
      // It is its turn all the same if that fails.
      await Promise.resolve(isOff).catch(() => {});
      if (chance(20)) pass(150);
      return waiting.go();
    }
    if (waiting) outside.line.push(waiting);
    if (running.length > 0) outside.finish(pick(running));
  }

  /** Nothing fails, and everything goes out by itself, or by hand at once. */
  async function playCalmly(): Promise<void> {
    for (let step = 0; step < 60 && wrong.length === 0; step++) {
      if (begun < 7 && step < 20) await newPost();
      pass(step < 40 ? pick([0, 1, 3]) : 5);
      refresh();
      await round();
      await life.quiet();
      while (outside.running().length > 0) {
        outside.finish(outside.running()[0]);
        await life.quiet();
      }
      for (const postId of posts) {
        const mine = stateOf(postId).deliveries.find(
          ({ status }) => status === "NEEDS_ACTION",
        );
        if (!mine) continue;
        const { channelId, at: seenAt } = mine;
        const url = `https://daily.substack.com/p/${++version}`;
        const args = { postId, channelId, seenAt, url };
        await answered({ name: "mastheadSaveLink", args });
        wentOut.set(inRound(postId, channelId), Date.now());
        await scheduler.wake(postId);
      }
      await Promise.all(checks.splice(0));
      checkClaims();
    }
    for (const [short, postId] of owner) {
      const { status, deliveries, destinations } = stateOf(postId);
      const all = deliveries.map((one) => `${one.status} ${one.error ?? ""}`);
      if (status !== "PUBLISHED") fails(`${short} is ${status}: ${all.join()}`);
      for (const { channelId, status: is } of deliveries) {
        const { channelId: id } = destinations.find(
          (one) => one.channelId === channelId,
        )!;
        const at = wentOut.get(inRound(postId, id)) ?? Infinity;
        const late = at - dueHere(postId, id).to;
        // The clock goes on by up to five minutes at a time.
        if (is !== "SENT" || late > 6 * MINUTE) {
          fails(`${short} ${nameOf(channelId)} is ${is}, ${late} ms late`);
        }
      }
    }
  }

  if (isCalm) {
    await playCalmly();
    return end();
  }

  for (
    let step = 0;
    step < (isLong ? 2 * steps : steps) && wrong.length === 0;
    step++
  ) {
    if (!life.isDead && !life.end && chance(isLong ? 3 : 12)) {
      life.end = { step: life.steps + 1 + upTo(250), isDone: chance(50) };
    }
    if (!life.isDead && !life.fault && chance(isLong ? 6 : 15)) {
      const at = life.steps + 1 + upTo(80);
      const lateBy = pick([5, 50, 200, 600]);
      life.fault = pick<Fault>([
        { step: at, isDone: true },
        { step: at, isDone: false },
        { step: at, isDone: false, only: WRITES, lateBy },
        { step: at, isDone: false, only: ["seal"], lateBy },
        { step: at, isDone: false, only: ["execute"] },
      ]);
    }
    const { failures } = life;
    const what = upTo(100);
    // The process that somebody talks to can be gone in the middle.
    const task =
      what < 38
        ? somebody()
        : what < 60
          ? round(chance(80))
          : what < 78
            ? somethingEnds()
            : what < 95
              ? Promise.resolve(pass(pick([0, 1, 1, 3, 10, 30])))
              : weather();
    task.catch((error: unknown) => {
      // The API has words of its own for what has just failed.
      const isMeant = error instanceof StepFailed || life.failures > failures;
      if (!isMeant) fails(`a step broke: ${String(error)}`);
    });
    if (chance(70)) await life.quiet();
    else for (let n = upTo(12); n > 0; n--) await turn();
    if (life.isDead) await revive();
    else if (isPostBroken) {
      isPostBroken = false;
      await life.quiet();
      // After a failure, a post is left alone for a moment.
      pass(1);
      if (!life.isDead && !isOff) await blindRound();
      if (life.isDead) await revive();
    } else if (chance(10)) {
      await life.quiet();
      if (!life.isDead && !life.end) await wholeRound();
      if (life.isDead) await revive();
    }
    await Promise.all(checks.splice(0));
    checkClaims();
  }

  // ── the end: the world is fine again, and everything has to come to one ─

  isOver = true;
  life.comeThrough();
  [life.end, life.fault] = [undefined, undefined];
  await life.quiet();
  // Whoever has turned publishing off turns it on again, and restarts it.
  if (isOff && !life.isDead) life.kill();
  if (life.isDead) await revive();
  outside.isOn = true;
  for (const id of [x, hook, dev]) {
    await world.enable(id, true);
    await world.connect(id, `@${nameOf(id)}`);
    outside.accounts.set(id, `@${nameOf(id)}`);
  }
  /** A channel that never takes anything isn't tried for ever. */
  async function wearOut({
    channelId,
    says,
  }: NonNullable<Outside["stubborn"]>): Promise<void> {
    outside.stubborn = { channelId, says };
    const short = `P${begun++}`;
    const text = textFor(short, channelId);
    // Somebody's approval from before can still take its minute.
    const slotAt = new Date(Date.now() + 3 * MINUTE).toISOString();
    const postId = await world.post({
      ...{ to: [[channelId, "POST", { text }]], slotAt },
    });
    posts.push(postId);
    owner.set(short, postId);
    setSlot(postId, slotAt);
    wrote.set(placeOf(postId, channelId), [text]);
    say(`${short} for ${nameOf(channelId)}, which takes nothing`);
    for (let n = 0; n < 20 && wrong.length === 0; n++) {
      refresh();
      await scheduler.wake(postId);
      await life.quiet();
      outside.answer();
      await life.quiet();
      for (const { go } of outside.line.splice(0)) await go();
      for (const run of outside.running()) outside.finish(run);
      await life.quiet();
      pass(4);
    }
    const [one] = stateOf(postId).deliveries;
    if (one?.status !== "FAILED") {
      const status = one?.status ?? stateOf(postId).status;
      fails(`${short} is ${status}, and nobody is told`);
    }
    outside.stubborn = undefined;
  }
  const calm = async () => {
    for (const minutes of [0, 1, 1, 5, 20, 60, 180, 1600]) {
      pass(minutes);
      // The index may have missed a change, but not for good.
      refresh();
      for (let n = 0; n < 3; n++) {
        await Promise.all(asking);
        await round();
        await life.quiet();
        outside.answer();
        await life.quiet();
        for (const { go } of outside.line.splice(0)) await go();
        for (const run of outside.running()) outside.finish(run, true);
        await life.quiet();
      }
    }
  };
  /** What waits, and is before nobody's eyes. */
  async function* stuck(): AsyncGenerator<string> {
    for (const [short, postId] of owner) {
      const state = stateOf(postId);
      const { schedule, status, destinations, deliveries } = state;
      const isPast =
        schedule != null && Date.parse(schedule.slotAt) < Date.now();
      if (mayStart(state) && isPast) {
        yield `${short} has a time that has passed, and nobody was told`;
      }
      if (status !== "PUBLISHING") continue;
      const isAsked = (one?: Delivery) => one && ASKED.includes(one.status);
      const main = destinations.find(({ role }) => role === "MAIN");
      const first = deliveries.find((one) => one.channelId === main?.channelId);
      for (const delivery of deliveries) {
        if (isFinal(delivery) || isAsked(delivery)) continue;
        const { channelId } = delivery;
        const moduleOf = modulesOf(api.publication(driveId));
        const waits =
          /QUEUED|WAITING/.test(delivery.status) &&
          releaseTime(state, channelId, moduleOf) === null &&
          isAsked(first);
        if (waits) continue;
        const rows = await kept.rowsOf(postId);
        const row = rows.find((one) => one.channel_id === channelId);
        yield `${short} ${nameOf(channelId)} is stuck on ${delivery.status}: ${JSON.stringify([delivery, first, state.offBlogAt, row])}`;
      }
    }
  }
  if (wrong.length === 0 && outside.stubborn) {
    const { says } = outside.stubborn;
    await wearOut({ channelId: pick([x, hook]), says });
  }
  if (wrong.length === 0) await calm();
  // A request from before the last kill can have come through at the very end.
  if (wrong.length === 0 && !(await stuck().next()).done) await calm();
  checkClaims();
  if (wrong.length === 0) for await (const what of stuck()) fails(what);

  /** Where somebody was told once that they had looked too early. */
  const early = new Set<string>();
  /** Nothing fails any more, so what a person wants to be sent is sent. */
  function checkWish(postId: string, channelId: string): void {
    const { deliveries, destinations } = stateOf(postId);
    const { status, error } = world.deliveryOf(postId, channelId);
    if (["SENT", "SKIPPED"].includes(status)) return;
    // It is out, and gave no link that others wait for.
    if (wentOut.has(inRound(postId, channelId)) && status === "NEEDS_ACTION") {
      return;
    }
    const main = destinations.find(({ role }) => role === "MAIN");
    const first = deliveries.find((one) => one.channelId === main?.channelId);
    const waits = ["QUEUED", "WAITING"].includes(status);
    if (waits && first && !isFinal(first)) return;
    // Only now it is known that the one of an earlier round has arrived.
    const { publishRound } = stateOf(postId);
    const key = `${shortOf(postId)} ${nameOf(channelId)}`;
    const isOut = arrivals.some(
      (one) => one.key === key && one.round !== publishRound,
    );
    if (isOut && /^An earlier version of this post is out/.test(error ?? "")) {
      return;
    }
    // The engine had gone on with it after they looked. They look once more, and
    // then nothing can have come in between.
    const isEarly = /somebody looked at this/.test(error ?? "");
    if (isEarly && !early.has(inRound(postId, channelId))) {
      early.add(inRound(postId, channelId));
      return;
    }
    // The account was another one at the first try.
    if (/posts to .* now|can't tell whether/.test(error ?? "")) return;
    // Somebody has left the main place out.
    if (/has no link that could/.test(error ?? "")) return;
    // It has waited for a main place that took its time.
    if (/^This was due on/.test(error ?? "") && main) return;
    fails(
      `${shortOf(postId)} ${nameOf(channelId)} is wanted, and is ${status}: ${error}`,
    );
  }

  // Somebody looks after all of it, and then it is over.
  for (const id of [x, hook, dev]) await world.connect(id, `@${nameOf(id)}`);
  for (let turns = 0; turns < 12 && wrong.length === 0; turns++) {
    let isDone = true;
    const wanted: [string, string][] = [];
    for (const postId of posts) {
      for (const delivery of stateOf(postId).deliveries) {
        const { channelId, status, at: seenAt } = delivery;
        if (!ASKED.includes(status)) continue;
        isDone = false;
        if (status === "NEEDS_APPROVAL") {
          await rewrite(postId, delivery);
          break;
        }
        const args = { postId, channelId, seenAt };
        const url = `https://daily.substack.com/p/${++version}`;
        const [name, more]: [string, object] =
          status === "NEEDS_ACTION"
            ? ["mastheadSaveLink", { url }]
            : turns < 6
              ? channelId === hook && chance(30)
                ? ["mastheadConfirmDelivery", { url }]
                : ["mastheadRetryDelivery", {}]
              : ["mastheadSkipDelivery", {}];
        const isTaken = await answered({
          ...{ name, args: { ...args, ...more } },
        }).then(...([() => true, () => false] as const));
        if (isTaken && name === "mastheadRetryDelivery") {
          wanted.push([postId, channelId]);
        }
        void scheduler!.wake(postId);
        break;
      }
    }
    if (isDone) break;
    await calm();
    await Promise.all(checks.splice(0));
    checkClaims();
    for (const [postId, channelId] of wanted) checkWish(postId, channelId);
  }
  for (const [short, postId] of wrong.length === 0 ? owner : []) {
    const { status, deliveries } = stateOf(postId);
    if (status === "PUBLISHING") {
      fails(
        `${short} doesn't end: ${deliveries.map((one) => one.status).join()}`,
      );
    }
  }
  const left = (await kept.unfinished()).filter((row) =>
    posts.includes(row.post_id),
  );
  if (wrong.length === 0 && left.length > 0) fails("a row stays unfinished");
  return end();
}

afterEach(() => vi.unstubAllEnvs());

it.each([false, true])(
  `keeps its promises for ${ROUNDS} runs from ${SEED}, in calm weather: %s`,
  async (isCalm) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let arrivals = 0;
    for (let seed = SEED; seed < SEED + ROUNDS; seed++) {
      vi.useFakeTimers({
        ...{ toFake: ["Date"], now: new Date("2027-01-04T08:00:00Z") },
      });
      try {
        const run = await play(seed, isCalm);
        arrivals += run.arrivals;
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
    expect(arrivals).toBeGreaterThan(ROUNDS * 2);
    void admin;
  },
  ROUNDS * 30_000,
);
