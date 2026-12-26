import { modulesOf } from "../../../lib/publication.js";
import { dueOf, outSince } from "./due.js";
import type { Row } from "./ledger.js";
import type { Known } from "./results.js";
import type { Delivery, PublicationState, State } from "./step.js";

const at = (time: string) => `2027-01-04T${time}:00.000Z`;
const moduleOf = modulesOf({
  channels: ["x", "dev", "blog", "substack"].map((id) => ({
    ...{ id, moduleId: id, name: id },
  })),
} as unknown as PublicationState);

const row = (channel_id: string, rest: Partial<Row> = {}) =>
  ({
    ...{ channel_id, state: "ready", unsure: false, result: null },
    ...{
      due_at: null,
      handed_at: null,
      unsure_since: null,
      known_at: null,
      ...rest,
    },
  }) as Row;
const known = (channelId: string, result: Known, rest: Partial<Row> = {}) =>
  row(channelId, { state: "known", result: JSON.stringify(result), ...rest });

/** Planned for 09:00, and started an hour and a half later. */
function post(
  mine: Partial<Delivery> = {},
  main: Partial<Delivery> = {},
  delayMinutes = 10,
): State {
  const one = {
    ...{ url: null, error: null, attempts: 0, at: at("12:00") },
    ...{ approved: true, contributors: [], reviews: [] },
  };
  return {
    ...{ status: "PUBLISHING", schedule: { slotAt: at("09:00") }, body: "" },
    publishingStartedAt: at("10:30"),
    destinations: [
      { channelId: "blog", role: "MAIN", delayMinutes: 0, text: "Hi" },
      { channelId: "x", role: "TEASER", delayMinutes, text: "{link}" },
    ],
    deliveries: [
      { ...one, channelId: "blog", status: "SENT", ...main },
      { ...one, channelId: "x", status: "QUEUED", ...mine },
    ],
  } as unknown as State;
}
const due = (state: State, rows: Row[], channelId = "x") => {
  const time = dueOf(state, channelId, rows, moduleOf);
  return time === null ? null : new Date(time).toISOString();
};
const link = { url: "https://a.example/p/1" };

it("is the time that people chose, however late publishing began", () => {
  expect(due(post(), [], "blog")).toBe(at("09:00"));
});

it("is what the row says, whatever the post says of its tries", () => {
  const mine = row("x", { due_at: at("09:30"), not_before: at("11:00") });
  expect(due(post(), [mine])).toBe(at("09:30"));
});

it("isn't known before the main post has a link", () => {
  expect(due(post(), [])).toBeNull();
  expect(due(post({}, { ...link, status: "NEEDS_ACTION" }), [])).toBeNull();
});

it("counts for a teaser from when its main post went out", () => {
  const sent = { kind: "sent", at: at("09:01"), ...link } as const;
  const rows = [known("blog", sent, { handed_at: at("09:00") })];
  expect(due(post({}, link), rows)).toBe(at("09:11"));
});

it("is the later one of the plan and the link for a copy that only wants a link", () => {
  const state = post({}, link, 0);
  const sent = { kind: "sent", at: at("09:01"), ...link } as const;
  const rows = [known("blog", sent)];
  Object.assign(state.destinations[1], { role: "COPY", channelId: "substack" });
  Object.assign(state.deliveries[1], { channelId: "substack" });
  const isCanonical = moduleOf("substack")?.content.canonical;
  expect(isCanonical).toBe(false);
  expect(due(state, rows, "substack")).toBe(at("09:01"));
  state.destinations[1].delayMinutes = 60;
  expect(due(state, rows, "substack")).toBe(at("10:00"));
});

it("begins anew when people have approved a changed text", () => {
  const changed = {
    contributors: ["a"],
    reviews: [{ at: at("15:00") }],
  } as unknown as Partial<Delivery>;
  const mine = row("x", { due_at: at("09:30") });
  expect(due(post(changed), [mine])).toBe(at("15:00"));
  const later = row("x", { due_at: at("16:00") });
  expect(due(post(changed), [later])).toBe(at("16:00"));
  expect(due(post({ ...changed, approved: false }), [mine])).toBe(at("09:30"));
});

describe("a main post went out", () => {
  const main = { at: at("18:00") };
  const said = (result: Known, rest: Partial<Row> = {}) =>
    new Date(
      outSince(
        main,
        known("blog", result, { handed_at: at("09:00"), ...rest }),
      ),
    ).toISOString();

  it("when the engine's journal says so", () => {
    expect(said({ kind: "sent", at: at("09:02") })).toBe(at("09:02"));
  });
  it("no later than it was handed over, if nobody says when", () => {
    expect(said({ kind: "sent" })).toBe(at("09:00"));
    expect(said({ kind: "unclear", reason: "" })).toBe(at("09:00"));
  });
  it("with the first of several tries, if any can be what is out", () => {
    const tries = { unsure: true, unsure_since: at("08:00") };
    expect(said({ kind: "unclear", reason: "" }, tries)).toBe(at("08:00"));
    // Unless it is known which one it was.
    const sent = { kind: "sent", at: at("09:02") } as const;
    expect(said(sent, tries)).toBe(at("09:02"));
  });
  it("when somebody has saved its link, if Masthead never sent it", () => {
    expect(outSince(main, undefined)).toBe(Date.parse(at("18:00")));
    expect(outSince(main, row("blog"))).toBe(Date.parse(at("18:00")));
    expect(said({ kind: "refused", reason: "" })).toBe(at("18:00"));
  });
});
