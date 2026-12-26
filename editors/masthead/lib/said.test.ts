import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { roomFor, roomWith, withChannel } from "../dev/testing.js";
import { asDoc } from "./memory-posts.js";
import {
  approvedPlaceSays,
  approvedSays,
  plannedSays,
  sentAgainSays,
  sentBackSays,
  undoneSays,
} from "./said.js";
import type { Room } from "./room.js";

const { room } = roomFor("noor");
const at = (time: string) => `2027-01-12T${time}:00.000Z`;
const NOW = Date.parse(at("09:30"));
type Steps = Parameters<typeof buildPost>[1][];
const post = (...more: Steps) =>
  asDoc(
    buildPost(
      {
        id: "p",
        title: "A post",
        author: "mika",
        at: at("06:00"),
        body: "Words.",
        destinations: [
          goesTo.main("blog"),
          goesTo.teaser("x", 30, "Read {link}"),
        ],
      },
      steps.submitted("mika", at("06:01")),
      ...more,
    ),
  );
const slot = (time: string) => steps.slot(at(time), "noor", at("06:02"));
const approved = (time: string, from: Room = room) =>
  steps.approved("noor", at(time), from.rules);
const off = (id: string) => withChannel(room, id, { enabled: false });

describe("what a request for changes says", () => {
  const by = (...ids: string[]) => ({
    ...post(),
    state: {
      ...post().state,
      author: { id: ids[0] },
      contributors: ids.map((id) => ({ id, approvedBy: [] })),
    },
  });

  it("names whoever has to change it", () => {
    expect(sentBackSays(by("mika", "noor"), room)).toBe(
      "Sent “A post” back to Mika.",
    );
    expect(sentBackSays(by("noor", "dario", "mika"), room)).toBe(
      "Sent “A post” back to Dario and Mika.",
    );
    expect(sentBackSays(by("noor"), room)).toBe(
      "Sent “A post” back. It is yours to change.",
    );
  });
});

describe("what an approval says", () => {
  it("says when the post goes out", () => {
    const done = post(slot("16:00"), approved("09:00"));
    expect(approvedSays("approved", done, room, NOW)).toBe(
      "“A post” is approved. It goes out today at 16:00.",
    );
    expect(approvedSays("approved", done, off("x"), NOW)).toBe(
      "“A post” is approved. It goes out today at 16:00. X gets nothing until it is switched on.",
    );
    expect(approvedSays("approved", done, off("blog"), NOW)).toBe(
      "“A post” is approved. Blog gets nothing until it is switched on. X waits for the link from the blog.",
    );
  });

  it("says that it needs a slot, or a new one", () => {
    expect(approvedSays("approved", post(approved("09:00")), room, NOW)).toBe(
      "“A post” is approved. It still needs a slot.",
    );
    const passed =
      "“A post” is approved, but its slot has passed. Choose a new one.";
    // The server hasn't looked at the slot yet, and then it has.
    const late = post(slot("09:00"), approved("09:29"));
    expect(approvedSays("approved", late, room, NOW)).toBe(passed);
    const missed = post(
      slot("09:00"),
      steps.missed(at("09:01")),
      approved("09:29"),
    );
    expect(approvedSays("approved", missed, room, NOW)).toBe(passed);
  });

  it("says that nothing goes out if the document refuses the post", () => {
    const why =
      "Nothing of it goes out like this, because of the text for Discord. There is no link to put in place of {link}. Take {link} out of the text.";
    const open = [
      steps.placed("mika", at("06:03"), [
        goesTo.main("blog"),
        goesTo.alone("discord", "Look: {link}"),
      ]),
      approved("09:00"),
    ];
    const set = post(slot("16:00"), ...open);
    expect(approvedSays("approved", set, room, NOW)).toBe(
      `“A post” is approved. ${why}`,
    );
    expect(approvedSays("approved", post(...open), room, NOW)).toBe(
      `“A post” is approved. It still needs a slot. ${why}`,
    );
    expect(plannedSays(set, room, NOW)).toBe(
      `“A post” has its slot today at 16:00, and misses it unless it is changed. ${why}`,
    );
  });

  it("says who else has to approve it", () => {
    const two = roomWith({ requiredApprovals: 2 }, "noor");
    const half = post(slot("16:00"), approved("09:00", two));
    expect(approvedSays("waiting", half, two, NOW)).toBe(
      "You approved “A post”. It still waits for Dario.",
    );
    const three = roomWith({ requiredApprovals: 3 }, "noor");
    expect(approvedSays("waiting", half, three, NOW)).toBe(
      "You approved “A post”. Too few others can approve it as well.",
    );
  });
});

describe("what a slot for a post says", () => {
  it("promises that it goes out only if it is approved", () => {
    expect(plannedSays(post(slot("16:00"), approved("09:00")), room, NOW)).toBe(
      "“A post” goes out today at 16:00.",
    );
    expect(plannedSays(post(slot("16:00")), room, NOW)).toBe(
      "“A post” has its slot today at 16:00. It goes out if it is approved by then.",
    );
    expect(
      plannedSays(post(slot("16:00"), approved("09:00")), off("x"), NOW),
    ).toBe(
      "“A post” goes out today at 16:00. X gets nothing until it is switched on.",
    );
  });
});

describe("what is said of a place whose text was changed", () => {
  const changed = (channelId: string, ...more: Steps) =>
    post(
      slot("09:00"),
      approved("08:00"),
      steps.started(at("09:00"), room.rules, room.moduleOf),
      ...(channelId === "x"
        ? [
            steps.delivered("blog", "SENT", at("09:00"), {
              url: "https://putright.example/a-post",
            }),
          ]
        : []),
      steps.delivered(channelId, "FAILED", at("09:01"), { error: "No." }),
      steps.changedPlace(
        "mika",
        at("09:10"),
        channelId,
        channelId === "x" ? "Other words: {link}" : "Other words.",
      ),
      ...more,
    );
  const yes = (channelId: string, from: Room = room) =>
    steps.approvedPlace("noor", at("09:20"), from.rules, channelId);
  const says = (channelId: string, now = NOW, from = room) =>
    approvedPlaceSays(
      "approved",
      changed(channelId, yes(channelId)),
      channelId,
      from,
      now,
    );

  it("is when it goes there", () => {
    expect(says("blog")).toBe(
      "The change to “A post” is approved. It goes to Blog now.",
    );
    expect(says("x")).toBe(
      "The change to “A post” is approved. It goes to X now.",
    );
    expect(says("x", Date.parse(at("09:25")))).toBe(
      "The change to “A post” is approved. It goes to X today at 09:30.",
    );
    expect(says("blog", NOW, off("blog"))).toBe(
      "The change to “A post” is approved. Blog gets nothing until it is switched on.",
    );
  });

  it("is that it needs the link first", () => {
    const early = post(
      slot("09:00"),
      approved("08:00"),
      steps.started(at("09:00"), room.rules, room.moduleOf),
      steps.delivered("x", "FAILED", at("09:01"), { error: "No." }),
      steps.changedPlace("mika", at("09:10"), "x", "Other words: {link}"),
      yes("x"),
    );
    expect(approvedPlaceSays("approved", early, "x", room, NOW)).toBe(
      "The change to “A post” is approved. It goes to X once the link is here.",
    );
  });

  it("is who else has to approve it", () => {
    const two = roomWith({ requiredApprovals: 2 }, "noor");
    const half = changed("x", yes("x", two));
    expect(approvedPlaceSays("waiting", half, "x", two, NOW)).toBe(
      "You approved the change to “A post”. It still waits for Dario.",
    );
  });
});

describe("what sending again says", () => {
  const again = post(
    slot("09:00"),
    approved("08:00"),
    steps.started(at("09:00"), room.rules, room.moduleOf),
    steps.delivered("blog", "FAILED", at("09:01"), { error: "No." }),
    steps.delivered("blog", "QUEUED", at("09:30")),
  );

  it("is that it is on its way, if it is", () => {
    expect(sentAgainSays(again, "blog", room, NOW)).toBe(
      "“A post” is on its way to Blog again.",
    );
    expect(sentAgainSays(again, "blog", off("blog"), NOW)).toBe(
      "“A post”: Blog gets nothing until it is switched on.",
    );
  });

  it("is that it never goes there, if the main post is off the blog", () => {
    const gone = (channelId: string, from: Room = room) =>
      sentAgainSays(
        post(
          slot("09:00"),
          approved("08:00"),
          steps.started(at("09:00"), room.rules, room.moduleOf),
          steps.delivered("blog", "SENT", at("09:00"), {
            url: "https://putright.example/a-post",
          }),
          steps.delivered("x", "UNCLEAR", at("09:01")),
          steps.offBlog("noor", at("09:10")),
          steps.delivered("x", "QUEUED", at("09:30")),
        ),
        channelId,
        from,
        NOW,
      );
    const never =
      "“A post”: There is no link to the main post, so X gets nothing. Leave X out.";
    expect(gone("x")).toBe(never);
    // Switched on again, it wouldn't get it either.
    expect(gone("x", off("x"))).toBe(never);
  });
});

describe("after Undo", () => {
  it("says so if the post needs a slot again", () => {
    const slot = steps.slot(at("16:00"), "noor", at("07:00"));
    expect(undoneSays(post(slot))).toBe("Undone for “A post”.");
    // It may have missed its slot before, and the document has forgotten that.
    expect(undoneSays(post())).toBe(
      "Undone. “A post” has no slot again and needs one.",
    );
  });
});
