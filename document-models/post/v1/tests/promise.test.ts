import type { Action } from "document-model";
import { describe, expect, it } from "vitest";
import {
  approvalState,
  destinationApprovalState,
  type ReviewRules,
} from "../../approval.js";
import {
  actions,
  ada,
  bo,
  cy,
  di,
  goTo,
  photo,
  type PostDocument,
  record,
  reducer,
  requestChanges,
  review,
  reviewX,
  rules,
  setUp,
  start,
  stateOf,
} from "./helpers.js";

/**
 * The promise, checked against a plain history instead of `approval.ts`.
 * Every text is made of words such as "ada-7", which say who wrote them. Every
 * change has such a word, too, since a new cover or a removed image leaves none
 * in the text. The history holds which words, which exact text and which
 * changes each person approved.
 */
interface Approval {
  reviewer: string;
  /** The whole post, or the changed text of X alone. */
  place: "post" | "x";
  text: string[];
  words: string[];
  /** Every change made until then. */
  changes: string[];
}

const team = [ada, bo, cy, di];
const wordsIn = (text: string[]): string[] =>
  text.join(" ").match(/\b(ada|bo|cy|di)-\d+\b/g) ?? [];

/** Whether a part of `after` is new. A place less changes no words. */
const isChanged = (before: string[], after: string[]) =>
  after.some((part) => !before.includes(part));

/** Everything about the post that gets published, a line for each part. */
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

/** What goes to X. */
function xText(document: PostDocument): string[] {
  const { body, coverId, destinations, media } = stateOf(document);
  const x = destinations.find(({ channelId }) => channelId === "x");
  const picture = media.find(({ id }) => id === (x?.mediaId ?? coverId));
  return [`text ${x?.text ?? body}`, `media ${picture?.alt}`];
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
  document = setUp(
    actions.addMedia({ ...photo, alt: "ada-1", by: ada, at: timeAt(0) }),
    goTo(
      { channelId: "blog", role: "MAIN", delayMinutes: 0 },
      { channelId: "x", role: "TEASER", text: "ada-2", delayMinutes: 0 },
    ),
  );
  rules: ReviewRules;
  approvals: Approval[] = [];
  /** A word for each accepted change, which says who made it. */
  changes = ["ada-1", "ada-2"];
  /**
   * Who asked for changes to the post, or to X alone, as it is now, and hasn't
   * approved it since.
   */
  requests = { post: new Set<string>(), x: new Set<string>() };
  /** X has a change that isn't approved. */
  pending = false;
  started = 0;
  /** Those of `started` that began after their slot. */
  startedLater = 0;
  released = 0;
  mainsSkipped = 0;
  /** How often nothing but a request held back the post, or X. */
  held = { post: 0, x: 0 };
  /** Edits that published nothing new while somebody asked for changes. */
  restated = 0;
  /** When the post became approved. */
  private approvedAt = 0;
  private clock = 0;
  private wordCount = 2;

  constructor(
    private random: () => number,
    private people = team,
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
  now = () => timeAt(++this.clock);
  status = () => stateOf(this.document).status;
  delivery = () =>
    stateOf(this.document).deliveries.find(
      ({ channelId }) => channelId === "x",
    );

  /** One of the post's images, or none. */
  anyMedia = () =>
    this.pick([null, ...stateOf(this.document).media.map(({ id }) => id)]);

  /** Tries the action and tells whether the post accepted it. */
  accepts(action: Action): boolean {
    const next = reducer(this.document, action);
    if (next.operations.global.at(-1)?.error !== undefined) return false;
    this.document = next;
    return true;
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
    const acted = { by, at: this.now() };
    const role = this.pick(["TEASER", "COPY"] as const);
    const before = postText(this.document);
    const accepted = this.accepts(
      this.pick([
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
      ]),
    );
    if (accepted && isChanged(before, postText(this.document))) {
      this.changes.push(word);
      this.requests.post.clear();
    }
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
    const before = postText(this.document);
    const accepted = this.accepts(
      actions.editDestination({
        channelId,
        text: swap(text ?? null, body.trim() === "" ? null : body),
        mediaId: swap(mediaId ?? null, coverId ?? null),
        by,
        at: this.now(),
      }),
    );
    if (!accepted || !isChanged(before, postText(this.document))) return;
    // It is a change all the same, so others have to approve it.
    this.changes.push(`${by.id}-${++this.wordCount}`);
    if (this.requests.post.size > 0) this.restated += 1;
  }

  approve(by = this.pick(this.people)) {
    const { rules } = this;
    const accepted = this.accepts(review(by, { rules, at: this.now() }));
    if (!accepted) return;
    const text = postText(this.document);
    this.remember(by.id, "post", text);
    if (this.status() === "APPROVED") {
      this.approvedAt = this.clock;
      this.assertApproved("post", text);
    } else if (approvalState(stateOf(this.document), rules).missing === 0) {
      this.held.post += 1;
    }
  }

  requestChanges() {
    const by = this.pick(this.people);
    const { rules } = this;
    if (this.accepts(requestChanges(by, { rules, at: this.now() }))) {
      this.approvals = this.approvals.filter((a) => a.reviewer !== by.id);
      this.requests.post.add(by.id);
    }
  }

  startPublishing() {
    const at = this.now();
    const { rules } = this;
    // Sometimes the slot was a moment ago.
    const slot = Math.max(0, this.clock - this.pick([0, 0, 0, 1, 3]));
    const slotAt = timeAt(slot);
    const schedule = actions.schedule({ slotAt, by: ada, at });
    if (!this.accepts(schedule)) return;
    const deliveries = stateOf(this.document).destinations.map(
      ({ channelId }) => ({
        channelId,
        status:
          channelId === "x"
            ? this.pick(["QUEUED", "WAITING"] as const)
            : "QUEUED",
      }),
    );
    if (!this.accepts(start({ deliveries, rules, at }))) return;
    this.started += 1;
    if (slot < this.clock) this.startedLater += 1;
    expect(this.approvedAt).toBeLessThanOrEqual(slot);
    this.assertApproved("post", postText(this.document));
  }

  /** Records a status for a channel. A pending change can only be skipped. */
  record(channelId: string, status: Parameters<typeof record>[1]) {
    const pending = channelId === "x" && this.pending;
    const before = this.delivery()?.status;
    if (!this.accepts(record(channelId, status, { at: this.now() }))) return;
    if (pending) expect(status).toBe("SKIPPED");
    if (channelId === "blog" && status === "SKIPPED" && before !== undefined) {
      this.assertWithoutMain(before);
    }
    // Nothing went out, and the post is a draft again.
    if (stateOf(this.document).deliveries.length === 0) {
      this.pending = false;
      this.requests.x.clear();
      this.forgetX();
    }
  }

  /** Without the main post, nothing waits for its link any more. */
  private assertWithoutMain(before: string) {
    this.mainsSkipped += 1;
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
    const before = xText(this.document);
    const old = before[0]?.slice("text ".length);
    const accepted = this.accepts(
      actions.reopenDestination({
        channelId: "x",
        // Sometimes nothing changes, for another try.
        ...(this.chance(0.7) && {
          text: this.pick([word, `${old} ${word}`, undefined]),
          mediaId: this.pick([this.anyMedia(), undefined]),
        }),
        by,
        at: this.now(),
      }),
    );
    if (!accepted) return;
    this.pending = true;
    if (isChanged(before, xText(this.document))) {
      this.changes.push(word);
      this.requests.x.clear();
    }
    // If nothing goes out in the end, the draft counts as a new text.
    this.requests.post.clear();
    this.forgetX();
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
    const accepted = this.accepts(
      actions.reviewDestination({
        channelId: "x",
        verdict,
        comment: "Because",
        rules,
        by,
        at: this.now(),
      }),
    );
    if (!accepted) return;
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
    this.remember(by.id, "x", text);
    const x = this.delivery();
    if (x?.status === "QUEUED") {
      this.pending = false;
      this.released += 1;
      this.assertApproved("x", text);
    } else if (x && destinationApprovalState(x, rules).missing === 0) {
      this.held.x += 1;
    }
  }

  private remember(reviewer: string, place: Approval["place"], text: string[]) {
    const changes = [...this.changes];
    this.approvals.push({
      reviewer,
      place,
      text,
      words: wordsIn(text),
      changes,
    });
    this.requests[place].delete(reviewer);
  }

  /** How many different people of `approvals` may review right now. */
  private count(approvals: Approval[], except?: string) {
    const people = new Set(approvals.map(({ reviewer }) => reviewer));
    return this.rules.reviewers.filter((id) => id !== except && people.has(id))
      .length;
  }

  /** The promise itself. */
  private assertApproved(place: Approval["place"], text: string[]) {
    const { requiredApprovals, allowSelfApproval, reviewers } = this.rules;
    // Nobody who may review still asks for changes to it.
    const open = reviewers.filter((id) => this.requests[place].has(id));
    expect(open, "open requests for changes").toStrictEqual([]);
    // Enough people approved exactly this text. A place may have gone since.
    const exact = this.approvals.filter(
      (approval) =>
        approval.place === place &&
        text.every((part) => approval.text.includes(part)),
    );
    expect(this.count(exact)).toBeGreaterThanOrEqual(requiredApprovals);
    if (allowSelfApproval) return;
    // And enough others approved each word of it, and each change.
    for (const [kind, all] of [
      ["words", wordsIn(text)],
      ["changes", this.changes],
    ] as const) {
      for (const word of all) {
        const approvals = this.approvals.filter((a) => a[kind].includes(word));
        expect(
          this.count(approvals, word.split("-")[0]),
          `approvals of ${word} among the ${kind}`,
        ).toBeGreaterThanOrEqual(requiredApprovals);
      }
    }
  }

  submit = () => this.accepts(actions.submit({ by: ada, at: this.now() }));
  withdraw = () => this.accepts(actions.withdraw({ by: ada, at: this.now() }));
  returnToReview = () =>
    this.accepts(actions.returnToReview({ reason: "Rules", at: this.now() }));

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

/** A time that many seconds into the day. */
function timeAt(seconds: number): string {
  const clock = [seconds / 3600, (seconds / 60) % 60, seconds % 60].map(
    (part) => String(Math.floor(part)).padStart(2, "0"),
  );
  return `2026-12-25T${clock.join(":")}Z`;
}

/** Applies the actions, and goes on after a rejected one. */
const tryAll = (document: PostDocument, list: Action[]) =>
  list.reduce((current, action) => reducer(current, action), document);

describe("Post v1 the promise", { timeout: 30_000 }, () => {
  it("publishes only words that the required others approved, in any order of actions", () => {
    let started = 0;
    let startedLater = 0;
    let released = 0;
    let mainsSkipped = 0;
    const held = { post: 0, x: 0 };
    let restated = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const run = new Run(randomFrom(seed));
      for (let step = 0; step < 60; step++) {
        if (run.chance(0.1)) run.changeRules();
        if (run.chance(0.6)) run.proceed();
        else run.disturb();
      }
      started += run.started;
      startedLater += run.startedLater;
      released += run.released;
      mainsSkipped += run.mainsSkipped;
      held.post += run.held.post;
      held.x += run.held.x;
      restated += run.restated;
    }
    // The runs do get to the interesting part.
    expect(started).toBeGreaterThan(200);
    expect(startedLater).toBeGreaterThan(20);
    expect(released).toBeGreaterThan(50);
    expect(mainsSkipped).toBeGreaterThan(50);
    expect(held.post).toBeGreaterThan(50);
    expect(held.x).toBeGreaterThan(0);
    expect(restated).toBeGreaterThan(50);
  });

  it("never locks out a team of two that needs one approval", () => {
    const small = rules({ reviewers: [ada.id, bo.id] });
    const act = { by: ada, at: timeAt(0) };
    let checked = 0;
    const reopened = { all: 0, asked: 0 };
    for (let seed = 1; seed <= 60; seed++) {
      const run = new Run(randomFrom(seed), [ada, bo]);
      for (let step = 0; step < 40; step++) {
        if (run.chance(0.6)) run.proceed();
        else run.disturb();
        const x = run.delivery();
        if (x?.status === "NEEDS_APPROVAL") {
          // A changed destination, too, needs no more than the two of them.
          if (destinationApprovalState(x, small).changesRequestedBy.length) {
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
  });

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
          if (destinationApprovalState(x, loose).count > 2) covered.x += 1;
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
