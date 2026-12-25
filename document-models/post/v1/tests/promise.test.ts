import type { Action } from "document-model";
import { describe, expect, it } from "vitest";
import {
  approvalState,
  destinationApprovalState,
  type ReviewRules,
} from "../../approval.js";
import {
  actionOf,
  actions,
  ada,
  apply,
  bo,
  cy,
  di,
  goTo,
  photo,
  type PostDocument,
  record,
  requestChanges,
  review,
  reviewX,
  rules,
  setUp,
  start,
  stateOf,
  type Step,
} from "./helpers.js";

/**
 * The promise, checked against a plain history instead of `approval.ts`.
 * Every text is made of words such as "ada-7", which say who wrote them. Every
 * change has such a word, too, since a new cover or a removed image leaves none
 * in the text. The history holds which words, which exact text and which
 * changes each person approved.
 *
 * People may also write another date on an action than the true one. The post
 * is then made anew from all actions in the order of their dates, as the
 * reactor does, and so is this history. What somebody approved stays what they
 * had before them when they signed.
 */
interface Approval {
  reviewer: string;
  /** The whole post, or the changed text of X alone. */
  place: "post" | "x";
  /** What would go out, as they saw it. */
  text: string[];
  /** The words they saw, also those of images that nothing uses yet. */
  words: string[];
  /** Every change made until then. */
  changes: string[];
}

/** An action as it was signed, also if the post refused it. */
interface Entry {
  /** The date on it, in seconds into the day. */
  time: number;
  action: Action;
  /** Notes in the history what it did, once it is accepted. */
  note: (before: PostDocument) => void;
  accepted: boolean;
}

const team = [ada, bo, cy, di];
const wordsIn = (text: string[]): string[] =>
  text.join(" ").match(/\b(ada|bo|cy|di)-\d+\b/g) ?? [];

/** Whether a part of `after` is new. A place less changes no words. */
const isChanged = (before: string[], after: string[]) =>
  after.some((part) => !before.includes(part));

/** Everything in the post that may get published, a line for each part. */
function postText(document: PostDocument): string[] {
  const { title, body, media, coverId, destinations } = stateOf(document);
  return [
    `title ${title}`,
    `body ${body}`,
    `cover ${coverId}`,
    `media ${media.map(({ id }) => id).join(" ")}`,
    ...media.map(({ id, alt }) => `media ${id} ${alt}`),
    ...destinations.map(
      ({ channelId, role, text, mediaId }) =>
        `${channelId} ${role} ${mediaId} ${text}`,
    ),
  ];
}

/** What a place gets, or the post's own body and cover. */
function outcome(
  document: PostDocument,
  place: { text?: string | null; mediaId?: string | null } = {},
) {
  const { body, coverId, media } = stateOf(document);
  const picture = media.find(({ id }) => id === (place.mediaId ?? coverId));
  return { text: `text ${place.text ?? body}`, media: `media ${picture?.alt}` };
}

/** What would go out if publishing started, a line for each part. */
function published(document: PostDocument): string[] {
  const { title, destinations } = stateOf(document);
  const own = outcome(document);
  return [
    `title ${title}`,
    `own ${own.text}`,
    `own ${own.media}`,
    ...destinations.map((destination) => {
      const { text, media } = outcome(document, destination);
      return `${destination.channelId} ${destination.role} ${media} ${text}`;
    }),
  ];
}

/** What goes to X. */
function xText(document: PostDocument): string[] {
  const { text, media } = outcome(
    document,
    stateOf(document).destinations.find(({ channelId }) => channelId === "x"),
  );
  return [text, media];
}

/** Random numbers that are the same in every run (mulberry32). */
function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

class Run {
  private first = setUp(
    actions.addMedia({ ...photo, alt: "ada-1", by: ada, at: timeAt(0) }),
    goTo(
      { channelId: "blog", role: "MAIN", delayMinutes: 0 },
      { channelId: "x", role: "TEASER", text: "ada-2", delayMinutes: 0 },
    ),
  );
  document = this.first;
  rules: ReviewRules;
  approvals: Approval[] = [];
  /** A word for each accepted change, which says who made it. */
  changes = ["ada-1", "ada-2"];
  /**
   * Who brought each word into the post, the last time it came. With wrong
   * dates, that can be somebody who copied it before it was written.
   */
  owners = new Map([
    ["ada-1", "ada"],
    ["ada-2", "ada"],
  ]);
  /**
   * Who asked for changes to the post, or to X alone, as it is now, and hasn't
   * approved it since.
   */
  requests = { post: new Set<string>(), x: new Set<string>() };
  /** X has a change that isn't approved. */
  pending = false;
  /** How often it came to what these tests are about. */
  counts = {
    started: 0,
    /** Those of `started` that began after their slot. */
    startedLater: 0,
    released: 0,
    mainsSkipped: 0,
    /** Nothing but a request held back the post, or X. */
    heldPost: 0,
    heldX: 0,
    /** Edits that published nothing new while somebody asked for changes. */
    restated: 0,
    /** Actions slipped in before an approval that was already given. */
    slippedIn: 0,
    /** Those of `slippedIn` that took the post's approval away. */
    undone: 0,
  };
  /** When the post became approved. */
  private approvedAt = 0;
  private clock = 0;
  private wordCount = 2;
  private log: Entry[] = [];
  private replaying = false;

  constructor(
    private random: () => number,
    private people = team,
    /** How often somebody writes a wrong date. */
    private dishonest = 0,
  ) {
    this.rules = {
      requiredApprovals: 1,
      allowSelfApproval: false,
      reviewers: people.map(({ id }) => id),
    };
  }

  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.random() * list.length)];
  }
  chance = (probability: number) => this.random() < probability;
  status = () => stateOf(this.document).status;
  delivery = () =>
    stateOf(this.document).deliveries.find(
      ({ channelId }) => channelId === "x",
    );

  /** One of the post's images, or none. */
  anyMedia = () =>
    this.pick([null, ...stateOf(this.document).media.map(({ id }) => id)]);

  /** The date that a person writes on an action. The scheduler's is right. */
  private claimed(): number {
    const isFirst = this.log.length === 0;
    if (this.dishonest === 0 || isFirst || !this.chance(this.dishonest)) {
      return ++this.clock;
    }
    if (this.chance(0.1)) return this.clock + 3.5;
    const reviews = this.log.filter(({ action }) =>
      action.type.startsWith("REVIEW"),
    );
    const before = this.pick(
      reviews.length > 0 && this.chance(0.7) ? reviews : this.log,
    );
    return before.time - 0.5;
  }

  /**
   * Signs an action with that date, for the post as it is now, and tells
   * whether the post accepted it.
   */
  private act(
    time: number,
    step: (at: string) => Step,
    note: Entry["note"] = () => {},
  ): boolean {
    const action = actionOf(this.document, step(timeAt(time)));
    const entry: Entry = { time, action, note, accepted: false };
    const isLast = this.log.every((other) => other.time <= time);
    this.log.push(entry);
    if (isLast) this.take(entry);
    else this.replay(entry);
    return entry.accepted;
  }

  private take(entry: Entry) {
    const before = this.document;
    const next = apply(before, entry.action);
    entry.accepted = next.operations.global.at(-1)?.error === undefined;
    if (!entry.accepted) return;
    this.document = next;
    const { by } = entry.action.input as { by?: { id: string } };
    const old = wordsIn(postText(before));
    for (const word of wordsIn(postText(next))) {
      if (by && !old.includes(word)) this.owners.set(word, by.id);
    }
    entry.note(before);
  }

  /** Makes the post anew from all actions, also those it refused before. */
  private replay(added: Entry) {
    const goesOut = () => this.canStart() || this.isPublishing();
    const wentOut = goesOut();
    this.log.sort((one, other) => one.time - other.time);
    this.document = this.first;
    this.approvals = [];
    this.changes = ["ada-1", "ada-2"];
    this.owners = new Map(this.changes.map((word) => [word, "ada"]));
    this.requests = { post: new Set(), x: new Set() };
    this.pending = false;
    this.replaying = true;
    for (const entry of this.log) this.take(entry);
    this.replaying = false;

    // The start of a post that is publishing was checked on the way here.
    if (this.canStart()) this.assertApproved("post", published(this.document));
    const later = this.log.slice(this.log.indexOf(added) + 1);
    if (later.some(({ action }) => action.type.startsWith("REVIEW"))) {
      this.count("slippedIn");
      if (wentOut && !goesOut()) this.count("undone");
    }
  }

  private isPublishing = () =>
    ["PUBLISHING", "PUBLISHED"].includes(this.status());

  /** Whether publishing could start now, in the slot that suits it best. */
  private canStart(): boolean {
    if (this.isPublishing()) return false;
    const at = timeAt(this.clock + 10);
    const deliveries = stateOf(this.document).destinations.map(
      ({ channelId }) => ({ channelId, status: "QUEUED" as const }),
    );
    const started = tryAll(this.document, [
      actions.schedule({ slotAt: at, by: ada, at }),
      start({ deliveries, rules: this.rules, at }),
    ]);
    return stateOf(started).status === "PUBLISHING";
  }

  private count(what: keyof Run["counts"]) {
    if (!this.replaying) this.counts[what] += 1;
  }

  /** Changes the rules, or who may review. */
  changeRules() {
    const reviewers = team.map(({ id }) => id);
    this.rules = {
      requiredApprovals: this.pick([1, 1, 2, 3]),
      allowSelfApproval: this.chance(0.25),
      reviewers: reviewers.filter(() => this.chance(0.8)),
    };
  }

  edit() {
    const by = this.pick(this.people);
    const word = `${by.id}-${++this.wordCount}`;
    const { body } = stateOf(this.document);
    // Adds a word, or rewrites a part of what others wrote.
    const text = this.chance(0.7) ? `${body} ${word}` : `${word}`;
    const time = this.claimed();
    const acted = { by, at: timeAt(time) };
    const role = this.pick(["TEASER", "COPY"] as const);
    const action = this.pick([
      actions.editContent({ body: text, ...acted }),
      actions.editContent({ title: word, ...acted }),
      actions.addMedia({ ...photo, id: word, alt: word, ...acted }),
      actions.updateMedia({ id: this.anyMedia() ?? "", alt: word, ...acted }),
      actions.removeMedia({ id: this.anyMedia() ?? "", ...acted }),
      actions.setCover({ mediaId: this.anyMedia(), ...acted }),
      actions.editDestination({
        channelId: "x",
        text: this.pick([word, null]),
        mediaId: this.anyMedia(),
        ...acted,
      }),
      actions.removeDestination({ channelId: "x", ...acted }),
      actions.setDestinations({
        destinations: [
          { channelId: "blog", role: "MAIN", delayMinutes: 0 },
          { channelId: "x", role, text: word, delayMinutes: 5 },
        ],
        ...acted,
      }),
    ]);
    this.act(
      time,
      () => action,
      (before) => {
        if (!isChanged(postText(before), postText(this.document))) return;
        this.changes.push(word);
        this.requests.post.clear();
      },
    );
  }

  /**
   * Gives a destination the body or the cover as its own, or takes its own
   * away where it is the same. What gets published stays as it is, so whoever
   * asked for changes still does.
   */
  restate() {
    const by = this.pick(this.people);
    const { body, coverId, destinations } = stateOf(this.document);
    if (destinations.length === 0) return;
    const { channelId, text, mediaId } = this.pick(destinations);
    const swap = (own: string | null, shared: string | null) =>
      own === null ? shared : own === shared ? null : own;
    const change = {
      channelId,
      text: swap(text ?? null, body.trim() === "" ? null : body),
      mediaId: swap(mediaId ?? null, coverId ?? null),
      by,
    };
    const word = `${by.id}-${++this.wordCount}`;
    this.act(
      this.claimed(),
      (at) => actions.editDestination({ ...change, at }),
      (before) => {
        if (!isChanged(postText(before), postText(this.document))) return;
        // It is a change all the same, so others have to approve it.
        this.changes.push(word);
        // With another date, it may well change what gets published.
        if (isChanged(published(before), published(this.document))) {
          this.requests.post.clear();
        } else if (this.requests.post.size > 0) this.count("restated");
      },
    );
  }

  approve(by = this.pick(this.people)) {
    const { rules } = this;
    const seen = this.seen("post");
    const time = this.claimed();
    this.act(
      time,
      (at) => review(by, { rules, at }),
      () => {
        this.remember(by.id, "post", seen);
        if (this.status() === "APPROVED") {
          this.approvedAt = time;
          this.assertApproved("post", published(this.document), rules);
        } else if (approvalState(stateOf(this.document), rules).missing === 0) {
          this.count("heldPost");
        }
      },
    );
  }

  requestChanges() {
    const by = this.pick(this.people);
    const { rules } = this;
    this.act(
      this.claimed(),
      (at) => requestChanges(by, { rules, at }),
      () => {
        this.approvals = this.approvals.filter((a) => a.reviewer !== by.id);
        this.requests.post.add(by.id);
      },
    );
  }

  startPublishing() {
    const now = ++this.clock;
    const { rules } = this;
    // Sometimes the slot was a moment ago.
    const slot = Math.max(0, now - this.pick([0, 0, 0, 1, 3]));
    const slotAt = timeAt(slot);
    const schedule = (at: string) => actions.schedule({ slotAt, by: ada, at });
    if (!this.act(now, schedule)) return;
    const deliveries = stateOf(this.document).destinations.map(
      ({ channelId }) => ({
        channelId,
        status:
          channelId === "x"
            ? this.pick(["QUEUED", "WAITING"] as const)
            : "QUEUED",
      }),
    );
    this.act(
      now,
      (at) => start({ deliveries, rules, at }),
      () => {
        this.count("started");
        if (slot < now) this.count("startedLater");
        expect(this.approvedAt).toBeLessThanOrEqual(slot);
        this.assertApproved("post", published(this.document), rules);
      },
    );
  }

  /** Records a status for a channel. A pending change can only be skipped. */
  record(channelId: string, status: Parameters<typeof record>[1]) {
    this.act(
      ++this.clock,
      (at) => record(channelId, status, { at }),
      (before) => {
        if (channelId === "x" && this.pending) expect(status).toBe("SKIPPED");
        const x = stateOf(before).deliveries.find((d) => d.channelId === "x");
        if (channelId === "blog" && status === "SKIPPED" && x !== undefined) {
          this.assertWithoutMain(x.status);
        }
        // Nothing went out, and the post is a draft again.
        if (stateOf(this.document).deliveries.length === 0) {
          this.pending = false;
          this.requests.x.clear();
          this.forgetX();
        }
      },
    );
  }

  /** Without the main post, nothing waits for its link any more. */
  private assertWithoutMain(before: string) {
    this.count("mainsSkipped");
    const x = stateOf(this.document).destinations.find(
      ({ channelId }) => channelId === "x",
    );
    const goesAlong =
      x?.role === "TEASER"
        ? !["SENDING", "UNCLEAR", "SENT"].includes(before)
        : before === "WAITING";
    // There is no delivery any more if everything was skipped.
    const after = this.delivery()?.status ?? "SKIPPED";
    expect(after).toBe(goesAlong ? "SKIPPED" : before);
  }

  reopen() {
    const by = this.pick(this.people);
    const word = `${by.id}-${++this.wordCount}`;
    const old = xText(this.document)[0]?.slice("text ".length);
    const change = {
      channelId: "x",
      // Sometimes nothing changes, for another try.
      ...(this.chance(0.7) && {
        text: this.pick([word, `${old} ${word}`, undefined]),
        mediaId: this.pick([this.anyMedia(), undefined]),
      }),
      by,
    };
    this.act(
      this.claimed(),
      (at) => actions.reopenDestination({ ...change, at }),
      (before) => {
        this.pending = true;
        if (isChanged(xText(before), xText(this.document))) {
          this.changes.push(word);
          this.requests.x.clear();
        }
        // If nothing goes out in the end, the draft counts as a new text.
        this.requests.post.clear();
        this.forgetX();
      },
    );
  }

  /** Approvals of X as it was until now hold for the words it had, no more. */
  private forgetX() {
    for (const approval of this.approvals) {
      if (approval.place === "x")
        Object.assign(approval, { text: [], changes: [] });
    }
  }

  reviewX(verdict: "APPROVE" | "REQUEST_CHANGES") {
    const by = this.pick(this.people);
    const { rules } = this;
    const seen = this.seen("x");
    this.act(
      this.claimed(),
      (at) => reviewX(by, { verdict, comment: "Because", rules, at }),
      () => {
        const text = xText(this.document);
        if (verdict === "REQUEST_CHANGES") {
          this.requests.x.add(by.id);
          const refused = wordsIn(text);
          for (const approval of this.approvals) {
            if (approval.reviewer !== by.id) continue;
            approval.words = approval.words.filter((w) => !refused.includes(w));
            approval.changes = [];
            if (approval.place === "x") approval.text = [];
          }
          return;
        }
        this.remember(by.id, "x", seen);
        const x = this.delivery();
        if (x?.status === "QUEUED") {
          this.pending = false;
          this.count("released");
          this.assertApproved("x", text, rules);
        } else if (
          x &&
          destinationApprovalState(stateOf(this.document), x, rules).missing ===
            0
        ) {
          this.count("heldX");
        }
      },
    );
  }

  /** What somebody who signs a verdict now has before them. */
  private seen(place: Approval["place"]) {
    const { document } = this;
    if (place === "x") {
      return { text: xText(document), words: wordsIn(xText(document)) };
    }
    return { text: published(document), words: wordsIn(postText(document)) };
  }

  private remember(
    reviewer: string,
    place: Approval["place"],
    seen: Pick<Approval, "text" | "words">,
  ) {
    const changes = [...this.changes];
    this.approvals.push({ reviewer, place, ...seen, changes });
    this.requests[place].delete(reviewer);
  }

  /** The promise itself. */
  private assertApproved(
    place: Approval["place"],
    text: string[],
    { requiredApprovals, allowSelfApproval, reviewers } = this.rules,
  ) {
    /** How many different people of `approvals` may review. */
    const peopleIn = (approvals: Approval[], except?: string) => {
      const people = new Set(approvals.map(({ reviewer }) => reviewer));
      return reviewers.filter((id) => id !== except && people.has(id)).length;
    };
    // Nobody who may review still asks for changes to it.
    const open = reviewers.filter((id) => this.requests[place].has(id));
    expect(open, "open requests for changes").toStrictEqual([]);
    // Enough people approved exactly this text. A place may have gone since.
    const exact = this.approvals.filter(
      (approval) =>
        approval.place === place &&
        text.every((part) => approval.text.includes(part)),
    );
    expect(
      peopleIn(exact),
      `approvals of exactly ${text.join(", ")}`,
    ).toBeGreaterThanOrEqual(requiredApprovals);
    if (allowSelfApproval) return;
    // And enough others approved each word of it, and each change.
    for (const [kind, all] of [
      ["words", wordsIn(text)],
      ["changes", this.changes],
    ] as const) {
      for (const word of all) {
        const approvals = this.approvals.filter((a) => a[kind].includes(word));
        expect(
          peopleIn(approvals, this.owners.get(word) ?? word.split("-")[0]),
          `approvals of ${word} among the ${kind}`,
        ).toBeGreaterThanOrEqual(requiredApprovals);
      }
    }
  }

  submit = () =>
    this.act(this.claimed(), (at) => actions.submit({ by: ada, at }));
  withdraw = () =>
    this.act(this.claimed(), (at) => actions.withdraw({ by: ada, at }));
  returnToReview = () =>
    this.act(++this.clock, (at) =>
      actions.returnToReview({ reason: "Rules", at }),
    );

  /** The usual next step, so that runs get far. */
  proceed() {
    const status = this.status();
    if (status === "IN_REVIEW") this.approve();
    else if (status === "APPROVED") {
      // The rules of that moment count, not those of the approval.
      if (this.chance(0.5)) this.changeRules();
      this.startPublishing();
    } else if (status === "CHANGES_REQUESTED" && this.chance(0.5)) {
      this.restate();
    } else if (status !== "PUBLISHING") this.submit();
    else if (this.delivery()?.status === "FAILED") this.reopen();
    else if (this.pending) this.reviewX("APPROVE");
    else this.record("x", "FAILED");
  }

  /** Something else, often at a bad moment. */
  disturb() {
    this.pick([
      () => this.edit(),
      () => this.edit(),
      () => this.restate(),
      () => this.restate(),
      () => this.approve(),
      () => this.requestChanges(),
      () => this.requestChanges(),
      () => this.requestChanges(),
      () => this.withdraw(),
      () => this.returnToReview(),
      () => this.startPublishing(),
      () => this.reopen(),
      () => this.reviewX("REQUEST_CHANGES"),
      () => this.record("x", this.pick(["QUEUED", "SENDING", "FAILED"])),
      () => this.record("x", "SKIPPED"),
      () => this.record("blog", "SKIPPED"),
    ])();
  }
}

/** A time that many seconds, or half seconds, into the day. */
function timeAt(seconds: number): string {
  return new Date(Date.UTC(2026, 11, 25) + seconds * 1000).toISOString();
}

/** Applies the actions, and goes on after a rejected one. */
const tryAll = (document: PostDocument, list: Step[]) =>
  list.reduce(apply, document);

describe("Post v1 the promise", { timeout: 30_000 }, () => {
  /** Lets that many posts go through 60 random steps, and adds their counts. */
  function runAll(posts: number, dishonest = 0) {
    const total = new Run(randomFrom(0)).counts;
    for (let seed = 1; seed <= posts; seed++) {
      const run = new Run(randomFrom(seed), team, dishonest);
      for (let step = 0; step < 60; step++) {
        if (run.chance(0.1)) run.changeRules();
        if (run.chance(0.6)) run.proceed();
        else run.disturb();
      }
      for (const key of Object.keys(total) as (keyof typeof total)[]) {
        total[key] += run.counts[key];
      }
    }
    return total;
  }

  it("publishes only words that the required others approved, in any order of actions", () => {
    const counts = runAll(600);
    // The runs do get to the interesting part.
    expect(counts.started).toBeGreaterThan(200);
    expect(counts.startedLater).toBeGreaterThan(20);
    expect(counts.released).toBeGreaterThan(50);
    expect(counts.mainsSkipped).toBeGreaterThan(50);
    expect(counts.heldPost).toBeGreaterThan(50);
    expect(counts.heldX).toBeGreaterThan(0);
    expect(counts.restated).toBeGreaterThan(50);
  });

  it("does so whatever dates people write on their actions", () => {
    const counts = runAll(300, 0.15);
    expect(counts.started).toBeGreaterThan(200);
    expect(counts.released).toBeGreaterThan(50);
    expect(counts.slippedIn).toBeGreaterThan(500);
    expect(counts.undone).toBeGreaterThan(50);
  });

  it.each([
    ["", 0],
    [", whatever dates they write", 0.15],
  ])(
    "never locks out a team of two that needs one approval%s",
    (_, dishonest) => {
      const small = rules({ reviewers: [ada.id, bo.id] });
      const act = { by: ada, at: timeAt(0) };
      let checked = 0;
      const reopened = { all: 0, asked: 0 };
      for (let seed = 1; seed <= 60; seed++) {
        const run = new Run(randomFrom(seed), [ada, bo], dishonest);
        for (let step = 0; step < 40; step++) {
          if (run.chance(0.6)) run.proceed();
          else run.disturb();
          const x = run.delivery();
          if (x?.status === "NEEDS_APPROVAL") {
            // A changed destination, too, needs no more than the two of them.
            if (
              destinationApprovalState(stateOf(run.document), x, small)
                .changesRequestedBy.length
            ) {
              reopened.asked += 1;
            }
            const queued = tryAll(run.document, [
              reviewX(ada, { rules: small }),
              reviewX(bo, { rules: small }),
              reviewX(ada, { rules: small }),
            ]);
            const after = stateOf(queued).deliveries.find(
              ({ channelId }) => channelId === "x",
            );
            expect(after?.status, `seed ${seed}`).toBe("QUEUED");
            reopened.all += 1;
          }
          if (["PUBLISHING", "PUBLISHED"].includes(run.status())) continue;
          const inReview = tryAll(run.document, [
            actions.withdraw(act),
            actions.submit(act),
          ]);
          // Without a text or a destination it can't be submitted.
          if (stateOf(inReview).status !== "IN_REVIEW") continue;
          // Whatever happened before, both of them approving is enough.
          const approved = tryAll(inReview, [
            review(ada, { rules: small }),
            review(bo, { rules: small }),
            review(ada, { rules: small }),
          ]);
          expect(stateOf(approved).status, `seed ${seed}`).toBe("APPROVED");
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(300);
      expect(reopened.all).toBeGreaterThan(100);
      expect(reopened.asked).toBeGreaterThan(10);
    },
  );

  it("never locks out a team when the rules get looser", () => {
    const loose = rules();
    // Twice, since a writer's approval may have to wait for the others'.
    const everyone = [...team, ...team];
    const act = { by: ada, at: timeAt(0) };
    const covered = { post: 0, x: 0 };
    let checked = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const run = new Run(randomFrom(seed));
      run.rules = rules({ requiredApprovals: 3 });
      for (let step = 0; step < 40; step++) {
        if (run.chance(0.7)) run.proceed();
        else run.disturb();
        const { document } = run;
        const x = run.delivery();
        if (x?.status === "NEEDS_APPROVAL") {
          // More approvals than are needed now, so nobody's is decisive.
          if (destinationApprovalState(stateOf(document), x, loose).count > 2)
            covered.x += 1;
          const all = tryAll(
            document,
            everyone.map((by) => reviewX(by, { rules: loose })),
          );
          const after = stateOf(all).deliveries.find(
            ({ channelId }) => channelId === "x",
          );
          expect(after?.status, `seed ${seed}`).toBe("QUEUED");
          checked += 1;
          continue;
        }
        const inReview =
          run.status() === "IN_REVIEW"
            ? document
            : tryAll(document, [actions.withdraw(act), actions.submit(act)]);
        if (stateOf(inReview).status !== "IN_REVIEW") continue;
        if (approvalState(stateOf(inReview), loose).count > 2) {
          covered.post += 1;
        }
        const all = tryAll(
          inReview,
          everyone.map((by) => review(by, { rules: loose })),
        );
        expect(stateOf(all).status, `seed ${seed}`).toBe("APPROVED");
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(300);
    expect(covered.post).toBeGreaterThan(0);
    expect(covered.x).toBeGreaterThan(0);
  });
});
