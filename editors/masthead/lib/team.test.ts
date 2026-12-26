import { describe, expect, it } from "vitest";
import {
  approvalState,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { roomFor, roomWith } from "../dev/testing.js";
import type { Room } from "./room.js";
import { approversFor, teamSays } from "./team.js";

/** Whether the document's own rule approves a post of theirs, if all these do. */
function isEnough(author: string, by: readonly string[], rules: ReviewRules) {
  const { post } = roomFor("noor");
  const { state } = post("zip");
  const contentHash = fingerprint(state);
  const written = {
    ...state,
    contributors: [{ ...state.contributors[0], id: author, approvedBy: [] }],
    reviews: by.map((id, index) => ({
      id: String(index),
      reviewer: { id, name: id },
      verdict: "APPROVE" as const,
      contentRevision: state.contentRevision,
      contentHash,
      comment: null,
      at: "2027-01-12T09:00:00.000Z",
    })),
  };
  return approvalState(written, rules).approved;
}

const EVERYBODY = ["noor", "dario", "kim", "lou"];

const texts = (room: Room) => teamSays(room).map(({ text }) => text);

describe("who can approve whose posts", () => {
  it("is what the document's own rule says, for every rule", () => {
    for (const requiredApprovals of [1, 2, 3, 4, 5]) {
      for (const allowSelfApproval of [true, false]) {
        const room = roomWith(
          { requiredApprovals, allowSelfApproval, reviewers: EVERYBODY },
          "noor",
        );
        for (const { id } of room.publication.members) {
          const who = approversFor(id, room.rules);
          const isPossible = who.length >= requiredApprovals;
          expect(isEnough(id, who, room.rules)).toBe(isPossible);
        }
      }
    }
  });
});

describe("what the rules mean for this team", () => {
  it("names who approves whom, those with the same people together", () => {
    const { room } = roomFor("noor");
    expect(texts(room)).toEqual([
      "Your posts need Dario.",
      "Dario’s posts need you.",
      "Mika’s and Wren’s posts need you or Dario.",
    ]);
  });

  it("counts where one isn't enough", () => {
    const room = roomWith(
      { requiredApprovals: 2, reviewers: EVERYBODY },
      "dario",
    );
    expect(texts(room)).toContain(
      "Mika’s and Wren’s posts need two of Noor, you, Kim and Lou.",
    );
  });

  it("says first whose posts nobody could approve", () => {
    const { room } = roomFor("dario");
    const strict = { ...room, rules: { ...room.rules, requiredApprovals: 2 } };
    expect(teamSays(strict)[0]).toEqual({
      text: "Nobody could approve Noor’s posts and yours: they need two people besides the writer, and there is one.",
      isStuck: true,
    });
  });

  it("knows somebody who is alone", () => {
    const { room } = roomFor("noor");
    const members = room.publication.members.slice(0, 1);
    const alone = {
      ...room,
      publication: { ...room.publication, members },
      rules: { ...room.rules, reviewers: ["noor"] },
    };
    expect(teamSays(alone)).toEqual([
      {
        text: "Nobody could approve your posts: they need somebody besides you, and there is nobody.",
        isStuck: true,
      },
    ]);
    const free = {
      ...alone,
      rules: { ...alone.rules, allowSelfApproval: true },
    };
    expect(texts(free)).toEqual(["You can approve your own posts."]);
  });
});
