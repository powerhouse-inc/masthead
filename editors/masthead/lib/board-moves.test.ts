import { whyStill } from "./looking.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dice as diceOf } from "../dev/random-newsroom.js";
import { sampleNewsroom, type Person } from "../dev/sample.js";
import { atDesk, done, refusal, value } from "../dev/testing.js";
import { isAsLeft, movedSays, sureOf, wayBack } from "./board-after.js";
import { boardRules, type BoardMove } from "./board-moves.js";
import { columnOf, STEPS, type Column } from "./board.js";
import type { MemoryNewsroom } from "./memory-newsroom.js";
import { createMover, type Arrow } from "./moving.js";
import type { Answering, PostDoc } from "./newsroom.js";
import { seenIn, stepSeen } from "./revision.js";
import { roomOf } from "./room.js";
import { slotOf } from "./standing.js";
import { HOUR } from "./time.js";

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-26") }));
afterEach(() => void vi.useRealTimers());

const COLUMNS: Column[] = [...STEPS, "ARCHIVED"];

/** What the screen would know at this moment. */
function boardAt(newsroom: MemoryNewsroom, perRow = 6) {
  const ready = newsroom.snapshot();
  const now = Date.now() + ready.offset;
  const room = roomOf(ready);
  const rules = boardRules(ready.posts, room, now, whyStill(ready), perRow);
  return { ...rules, room, now };
}
const as = (me: Person) => boardAt(sampleNewsroom({ me }));
const postIn = (newsroom: MemoryNewsroom, id: string) =>
  newsroom.snapshot().posts.find((post) => post.id === id)!;

/** Carries it out, as the screen does once the text has been read. */
function carryOut(
  newsroom: MemoryNewsroom,
  post: PostDoc,
  move: BoardMove,
): Answering<unknown> {
  const { actions } = newsroom.snapshot();
  const { id } = post;
  const seen = stepSeen(post.state);
  switch (move.kind) {
    case "submit":
      return actions.submit(id, seenIn(post.state));
    case "resubmit":
      return actions.resubmit(id, seen);
    case "withdraw":
      return actions.withdraw(id, seen);
    case "approve":
      return actions.approve(post);
    case "ask":
      return actions.requestChanges(post, "Not like that.");
    case "schedule": {
      const { at, slotId } = move;
      return actions.schedule(id, { at: new Date(at), slotId });
    }
    case "archive":
      return actions.archive(id, seen);
    case "restore":
      return actions.restore(id);
    case "stay":
      throw new Error("There is nothing to do.");
  }
}

describe("the next step of a post", () => {
  it("is one action, and the board says which", () => {
    const { target, moveTo } = as("noor");
    const look = (id: string, to: Column) => {
      const { verb, says, why } = target(id, to)!;
      return { kind: moveTo(id, to)?.kind, verb, says, why };
    };
    expect(look("zip", "IN_REVIEW")).toEqual({
      kind: "submit",
      verb: "Ask for review",
      says: "It waits for you or Dario then.",
      why: null,
    });
    expect(look("cafe", "IN_REVIEW")).toMatchObject({
      verb: "Ask for review again",
      says: "It waits for Dario then.",
    });
    expect(look("battery", "APPROVED")).toEqual({
      kind: "approve",
      verb: "Read and approve",
      says: "Its text opens first, and you approve it there.",
      why: null,
    });
    expect(look("battery", "CHANGES_REQUESTED")).toMatchObject({
      kind: "ask",
      verb: "Read and send back",
    });
    expect(look("battery", "DRAFT")).toMatchObject({
      kind: "withdraw",
      verb: "Take it back",
      says: "Nobody is asked to read it any more, until it goes to review again.",
    });
    expect(look("bulb", "OUT")).toMatchObject({
      kind: "schedule",
      verb: "Give it a slot",
      says: "It gets the next free one, and goes out on Sun 17 Jan at 10:00. It stays in Approved until then.",
    });
    expect(look("solder", "OUT")).toMatchObject({ kind: "schedule" });
    expect(look("hinge", "ARCHIVED")).toMatchObject({
      kind: "archive",
      says: "It stays online, and is out of the way here.",
    });
    expect(look("holiday", "OUT")).toMatchObject({
      kind: "restore",
      verb: "Bring it back",
    });
  });

  it("says what gets lost", () => {
    const { target } = as("noor");
    expect(target("sewing", "DRAFT")?.says).toBe(
      "Its approval is gone then. It needs another review before it can go out.",
    );
    expect(target("sewing", "ARCHIVED")?.says).toBe(
      "It loses its slot today at 10:00, and doesn’t go out. Brought back, it is a draft.",
    );
    expect(target("chain", "ARCHIVED")?.says).toBe(
      "Nothing goes out. Brought back, it is a draft.",
    );
  });

  it("says before if others have to approve it as well", async () => {
    const newsroom = sampleNewsroom();
    const { actions } = atDesk(newsroom);
    const rules = { requiredApprovals: 2, allowSelfApproval: false };
    await value(actions.setReviewRules(rules));
    newsroom.become("dario");
    expect(boardAt(newsroom).target("battery", "APPROVED")?.says).toBe(
      "Its text opens first, and you approve it there. Somebody else has to approve it, too.",
    );
  });
});

describe("a post that comes back to what went out long ago", () => {
  it("says so before and after", async () => {
    const newsroom = sampleNewsroom();
    const { target, moveTo, room, now } = boardAt(newsroom);
    expect(target("holiday", "OUT")?.says).toBe(
      "It is out again, among the older posts.",
    );
    const move = moveTo("holiday", "OUT")!;
    await value(newsroom.snapshot().actions.restore("holiday"));
    const back = postIn(newsroom, "holiday");
    expect(movedSays(move, back, room, now)).toBe(
      "“Closed over the holidays” is back in Out, among the older posts.",
    );
    // This one went out last week.
    await value(newsroom.snapshot().actions.archive("hinge"));
    expect(boardAt(newsroom).target("hinge", "OUT")?.says).toBe(
      "It is out again.",
    );
    await value(newsroom.snapshot().actions.restore("hinge"));
    expect(movedSays(move, postIn(newsroom, "hinge"), room, now)).toBe(
      "“A hinge is a small machine” is back in Out.",
    );
  });
});

describe("why a post can't go there", () => {
  const why = (me: Person, id: string, to: Column) => {
    const { target, moveTo } = as(me);
    expect(moveTo(id, to)).toBeNull();
    return target(id, to)?.why;
  };

  it("is that a step was left out", () => {
    expect(why("noor", "zip", "APPROVED")).toBe(
      "Somebody has to review it first. Move it to In review.",
    );
    expect(why("noor", "zip", "OUT")).toBe("It has to be approved first.");
    expect(why("noor", "zip", "CHANGES_REQUESTED")).toBe(
      "Only a post in review can be sent back.",
    );
    expect(why("noor", "piano", "DRAFT")).toBe(
      "It becomes a draft by itself, as soon as somebody writes its text.",
    );
    expect(why("noor", "zip", "IDEA")).toBe("Only a new post is an idea.");
    expect(why("noor", "cafe", "DRAFT")).toBe(
      "Its writers have it already. Change the text, then ask for a review again.",
    );
    expect(why("noor", "hinge", "DRAFT")).toBe(
      "It is out. What the platforms have stays there.",
    );
    expect(why("noor", "holiday", "DRAFT")).toBe(
      "It was out already, so it comes back to Out.",
    );
  });

  it("is what still stands in the way of a review", () => {
    expect(why("noor", "piano", "IN_REVIEW")).toMatch(
      /^It isn’t ready for a review\. .+/,
    );
    // The teaser on LinkedIn needs a sign-in.
    const { state } = postIn(sampleNewsroom(), "tractor");
    expect(state.destinations.map(({ channelId }) => channelId)).toContain(
      "linkedin",
    );
    expect(why("noor", "tractor", "IN_REVIEW")).toMatch(/ more\.$/);
  });

  it("is who may approve what", () => {
    expect(why("noor", "kettle", "APPROVED")).toBe(
      "You can’t approve your own words. It waits for Dario.",
    );
    expect(why("wren", "battery", "APPROVED")).toBe(
      "Authors write. Editors and admins approve.",
    );
    expect(why("wren", "battery", "ARCHIVED")).toBe(
      "Only editors and admins can put a post away.",
    );
    expect(why("wren", "bulb", "OUT")).toBe(
      "Editors and admins choose the slot.",
    );
  });

  it("isn't an approval of one's own, or having written some of it", async () => {
    const newsroom = sampleNewsroom();
    const rules = { requiredApprovals: 2, allowSelfApproval: false };
    await value(newsroom.snapshot().actions.setReviewRules(rules));
    const read = postIn(newsroom, "battery");
    await value(newsroom.snapshot().actions.approve(read));
    const { target, moveTo } = boardAt(newsroom);
    expect(target("battery", "APPROVED")?.why).toBe(
      "You have approved it already. It waits for Dario.",
    );
    expect(moveTo("battery", "CHANGES_REQUESTED")?.kind).toBe("ask");
    expect(target("battery", "CHANGES_REQUESTED")?.says).toBe(
      "Its text opens first, and you say there what should change. That takes your approval back.",
    );
    // Noor has changed the kettle post herself.
    expect(moveTo("kettle", "CHANGES_REQUESTED")?.kind).toBe("ask");
    expect(why("wren", "battery", "CHANGES_REQUESTED")).toBe(
      "Only editors and admins send a post back.",
    );
  });

  it("is that it goes there by itself", () => {
    expect(why("noor", "sewing", "OUT")).toBe(
      "It goes out by itself, today at 10:00.",
    );
    expect(why("noor", "tram", "OUT")).toBe(
      "It has its slot on Thu 14 Jan at 10:00. LinkedIn gets nothing until somebody signs in there again.",
    );
    expect(why("noor", "sewing", "IN_REVIEW")).toBe(
      "It is approved. It comes back here by itself if somebody changes the text.",
    );
  });
});

describe("a post that stays where it is", () => {
  it("is on its way, or somebody else's", () => {
    expect(as("noor").whyNot("glue")).toBe(
      "“Three glues, one broken mug” is going out, so nothing can move it now.",
    );
    expect(as("mika").whyNot("battery")).toBe(
      "This is Wren’s post. Wren and the editors can move it.",
    );
    expect(as("mika").whyNot("zip")).toBeNull();
    expect(as("mika").whyNot("hinge")).toBe(
      "“A hinge is a small machine” is out. Only editors and admins can put it away.",
    );
    expect(as("noor").whyNot("nobody")).toBe("This post isn’t there any more.");
  });

  it("is any while the connection is gone", () => {
    const newsroom = sampleNewsroom();
    expect(boardAt(newsroom).paused).toBeNull();
    newsroom.setOnline(false);
    const { whyNot, paused } = boardAt(newsroom);
    expect(paused).toBe(
      "You are offline. You can move posts once the connection is back.",
    );
    expect(whyNot("zip")).toBe(paused);
    // This one wouldn't move with a connection, either.
    expect(whyNot("glue")).toMatch(/is going out/);
  });
});

describe("choosing with the arrow keys", () => {
  const walk = (perRow: number, from: Column, ...arrows: Arrow[]) => {
    const { next } = boardAt(sampleNewsroom(), perRow);
    return arrows.map((arrow) => {
      const to = next("zip", from, arrow);
      if (to !== null) from = to as Column;
      return to;
    });
  };

  it("starts with the next step", () => {
    const { startOf } = as("noor");
    expect(startOf("chain")).toBe("IN_REVIEW");
    expect(startOf("battery")).toBe("APPROVED");
    expect(startOf("cafe")).toBe("IN_REVIEW");
    expect(startOf("bulb")).toBe("OUT");
    expect(startOf("hinge")).toBe("OUT");
    expect(startOf("holiday")).toBe("OUT");
  });

  it("goes along the columns, and to the row below where there is one", () => {
    expect(walk(6, "DRAFT", "left", "left", "right", "down")).toEqual([
      "IDEA",
      null,
      "DRAFT",
      null,
    ]);
    expect(walk(3, "DRAFT", "down", "right", "right", "up")).toEqual([
      "APPROVED",
      "OUT",
      null,
      "IN_REVIEW",
    ]);
    expect(walk(1, "DRAFT", "down", "up", "up", "up")).toEqual([
      "IN_REVIEW",
      "DRAFT",
      "IDEA",
      null,
    ]);
  });

  it("has a button for the archive, for those who may use it", () => {
    expect(as("noor").aside?.("zip")).toEqual({
      key: "ARCHIVED",
      label: "Archive it",
    });
    expect(as("noor").aside?.("holiday")).toBeNull();
    expect(as("mika").aside?.("zip")).toBeNull();
  });
});

describe("what can't be taken back", () => {
  const sure = (id: string, to: Column) => {
    const { moveTo, room, now } = as("noor");
    const post = postIn(sampleNewsroom(), id);
    const move = moveTo(id, to)!;
    return {
      title: sureOf(post, move, room, now)?.title,
      back: wayBack(post, move, room),
    };
  };

  it("is asked about first", () => {
    const [back, title] = [null, "Take it back to drafts?"];
    expect(sure("sewing", "DRAFT")).toEqual({ title, back });
    expect(sure("sewing", "ARCHIVED")).toEqual({ title: "Put it away?", back });
    expect(sure("zip", "ARCHIVED")).toEqual({ title: "Put it away?", back });
  });

  it("isn't asked about if there is a way back, or nothing is lost", () => {
    const title = undefined;
    expect(sure("zip", "IN_REVIEW")).toEqual({ title, back: "withdraw" });
    expect(sure("battery", "DRAFT")).toEqual({ title, back: "submit" });
    expect(sure("hinge", "ARCHIVED")).toEqual({ title, back: "restore" });
    expect(sure("holiday", "OUT")).toEqual({ title, back: "archive" });
    // It is no idea any more once it comes back, and nobody minds that much.
    expect(sure("chain", "ARCHIVED")).toEqual({ title, back: null });
    // From here, taking it back leads to the drafts and not to where it was.
    expect(sure("cafe", "IN_REVIEW")).toEqual({ title, back: null });
  });
});

describe("what others do meanwhile", () => {
  it("is nothing that Undo may undo", async () => {
    const newsroom = sampleNewsroom({ me: "mika" });
    const before = postIn(newsroom, "zip");
    await value(
      newsroom.snapshot().actions.submit("zip", seenIn(before.state)),
    );
    const left = postIn(newsroom, "zip");
    expect(isAsLeft(before, left)).toBe(false);
    newsroom.become("dario");
    await value(newsroom.snapshot().actions.comment("zip", "On it."));
    expect(isAsLeft(left, postIn(newsroom, "zip"))).toBe(true);
    await value(newsroom.snapshot().actions.approve(postIn(newsroom, "zip")));
    expect(isAsLeft(left, postIn(newsroom, "zip"))).toBe(false);
  });

  it("is told to whoever has the post in hand, and nothing moves", async () => {
    const newsroom = sampleNewsroom({ me: "wren" });
    const said: string[] = [];
    const drop = vi.fn(() => Promise.resolve(true));
    const rules = () => ({ ...boardAt(newsroom), drop });
    const voice = {
      tell: (text: string) => void said.push(text),
      refuse: (text: string) => void said.push(text),
    };
    const mover = createMover(rules(), voice);
    mover.pickUp("battery", "drag");
    mover.aimAt("DRAFT");
    // Dario approves it, and Wren lets go in the same moment.
    newsroom.become("dario");
    const read = postIn(newsroom, "battery");
    await value(newsroom.snapshot().actions.approve(read));
    newsroom.become("wren");
    mover.follow(rules());
    await mover.drop();
    expect(drop).not.toHaveBeenCalled();
    expect(mover.held()).toMatchObject({
      how: "choose",
      aim: "DRAFT",
      news: "Dario has just approved it.",
    });
    expect(said.at(-1)).toBe(
      "Dario has just approved it. Drafts. Its approval is gone then. It needs another review before it can go out.",
    );
  });

  it("never takes an approval back that nobody has seen", async () => {
    const newsroom = sampleNewsroom({ me: "wren" });
    const read = postIn(newsroom, "battery");
    const seen = stepSeen(read.state);
    newsroom.become("dario");
    await value(newsroom.snapshot().actions.approve(read));
    newsroom.become("wren");
    const { actions } = newsroom.snapshot();
    const refused = await refusal(actions.withdraw("battery", seen));
    expect(refused.message).toMatch(/reviewed/);
    expect(postIn(newsroom, "battery").state.status).toBe("APPROVED");
    newsroom.become("noor");
    await refusal(newsroom.snapshot().actions.archive("battery", seen));
    expect(postIn(newsroom, "battery").state.status).toBe("APPROVED");
  });
});

/**
 * Whatever has happened, a column that the board offers is one that the newsroom
 * accepts, and what it says of it comes true. What it doesn't offer wouldn't
 * have worked.
 */
describe("what the board offers is what the newsroom does", () => {
  it("in random series of moves", async () => {
    const seen: Partial<
      Record<BoardMove["kind"] | "refused" | "undone", number>
    > = {};
    const count = (what: keyof typeof seen) =>
      (seen[what] = (seen[what] ?? 0) + 1);
    const people = ["noor", "dario", "dario", "mika", "wren"] as const;

    for (let seed = 1; seed <= 40; seed++) {
      const dice = diceOf(seed);
      const newsroom = sampleNewsroom();
      if (dice.chance(0.4)) {
        const rules = dice.pick([
          { requiredApprovals: 1, allowSelfApproval: true },
          { requiredApprovals: 2, allowSelfApproval: false },
          { requiredApprovals: 2, allowSelfApproval: true },
        ]);
        await value(newsroom.snapshot().actions.setReviewRules(rules));
      }
      for (let step = 0; step < 40; step++) {
        newsroom.become(dice.pick(people));
        if (dice.chance(0.08)) {
          newsroom.skip(dice.pick([1, 5, 30]) * HOUR);
          if (dice.chance(0.7)) newsroom.tick();
        }
        const board = boardAt(newsroom);
        const post = dice.pick(newsroom.snapshot().posts);
        const to = dice.pick(COLUMNS);
        const where = `seed ${seed}, step ${step}: ${post.id} (${post.state.status}) to ${to} as ${board.room.me.id}`;
        const { id, state } = post;
        const target = board.target(id, to)!;
        const move = board.moveTo(id, to);
        const whyNot = board.whyNot(id) ?? target.why;
        expect(move === null, where).toBe(whyNot !== null);

        if (move === null) {
          count("refused");
          const act = attempt(newsroom, post, to);
          if (act) {
            await done(act);
            const now = postIn(newsroom, id).state;
            const isThere = columnOf(now) === to && columnOf(state) !== to;
            expect(isThere, `${where}: ${whyNot}`).toBe(false);
          }
          continue;
        }
        count(move.kind);
        if (move.kind === "stay") {
          expect(columnOf(state), where).toBe(to);
          continue;
        }
        const back = wayBack(post, move, board.room);
        const asks = sureOf(post, move, board.room, board.now) !== null;
        // Either there is a way back, or a question, or nothing gets lost.
        if (asks) expect(back, where).toBeNull();
        const answer = await done(carryOut(newsroom, post, move));
        expect(answer.ok, `${where}: ${JSON.stringify(answer)}`).toBe(true);
        const after = postIn(newsroom, id);
        const said = movedSays(
          move,
          after,
          roomOf(newsroom.snapshot()),
          board.now,
        );

        if (move.kind === "schedule") {
          expect(slotOf(after.state), where).toBe(move.at);
          expect(columnOf(after.state), where).toBe("APPROVED");
        } else if (move.kind === "approve") {
          const isLast = !target.says.includes("Somebody else");
          expect(columnOf(after.state) === "APPROVED", where).toBe(isLast);
        } else {
          expect(columnOf(after.state), where).toBe(to);
        }
        if (move.kind === "submit") {
          expect(said.replace("“", ""), where).toContain(
            target.says.replace(" then.", "."),
          );
        }
        if (back !== null) {
          count("undone");
          const { actions } = newsroom.snapshot();
          await value(
            back === "withdraw" || back === "archive"
              ? actions[back](id, stepSeen(postIn(newsroom, id).state))
              : back === "submit"
                ? actions.submit(id, seenIn(postIn(newsroom, id).state))
                : actions.restore(id),
          );
          const again = postIn(newsroom, id).state;
          for (const key of [
            "status",
            "schedule",
            "contentRevision",
            "returnReason",
            "missedAt",
          ] as const) {
            // What is out has no use for its slot any more.
            if (key === "schedule" && state.publishedAt) continue;
            expect(again[key], `${where}, taken back`).toEqual(state[key]);
          }
          // Whoever was asked is asked again, and nobody else.
          expect(boardAt(newsroom).target(id, "APPROVED"), where).toEqual(
            board.target(id, "APPROVED"),
          );
        }
      }
    }
    const kinds = ["submit", "resubmit", "withdraw", "approve", "ask"] as const;
    const others = ["schedule", "archive", "restore", "stay"] as const;
    for (const what of [...kinds, ...others, "refused", "undone"] as const) {
      expect(seen[what] ?? 0, what).toBeGreaterThanOrEqual(5);
    }
  });
});

/** The action that such a move would be, whether or not it is allowed. */
function attempt(
  newsroom: MemoryNewsroom,
  post: PostDoc,
  to: Column,
): Answering<unknown> | null {
  const { actions } = newsroom.snapshot();
  const { id, state } = post;
  switch (to) {
    case "IDEA":
    case "OUT":
      return null;
    case "DRAFT":
      return state.status === "ARCHIVED"
        ? state.publishedAt === null
          ? actions.restore(id)
          : null
        : actions.withdraw(id, stepSeen(state));
    case "IN_REVIEW":
      return actions.submit(id, seenIn(state));
    case "CHANGES_REQUESTED":
      return actions.requestChanges(post, "Not like that.");
    case "APPROVED":
      return actions.approve(post);
    case "ARCHIVED":
      return actions.archive(id);
  }
}
