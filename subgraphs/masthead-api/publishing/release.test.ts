import { modulesOf } from "../../../lib/publication.js";
import type { Copy } from "./copies.js";
import { dueOf } from "./due.js";
import type { Row } from "./ledger.js";
import { decisionOn, whenBroken, type Place } from "./release.js";
import type { Delivery, PublicationState, State } from "./step.js";

/** Publishing started then, and everything is seen from there. */
const START = Date.parse("2027-01-04T09:00:00.000Z");
const after = (minutes: number) =>
  new Date(START + minutes * 60_000).toISOString();

type Destination = State["destinations"][number];

const place = (
  channelId: string,
  role: Destination["role"],
  delayMinutes = 0,
) => ({ channelId, role, delayMinutes }) as Destination;

const delivery = (
  channelId: string,
  status: Delivery["status"],
  rest: Partial<Delivery> = {},
) =>
  ({
    ...{ channelId, status, url: null, error: null, attempts: 0 },
    ...{ at: after(0), approved: true, contributors: [], reviews: [] },
    ...rest,
  }) as Delivery;

const copy = (moduleId: string, more: Partial<Copy> = {}): Copy => ({
  ...{ moduleId, role: "POST", title: "News", text: "Hi", html: "<p>Hi</p>" },
  ...{ markdown: "Hi", excerpt: "", tags: [], isCanonical: false },
  ...{ media: [], images: [], approvedAt: after(-60) },
  facts: {
    publication: {
      ...{ name: "The Daily", slug: "daily", tagline: "", language: "en" },
      timezone: "Europe/Berlin",
    },
    ...{ slug: "news", author: null },
  },
  ...more,
});

const ROW = { unsure: false, not_before: null, failures: 0 };

const settings = {
  timezone: "Europe/Berlin",
  channels: ["x", "dev", "blog", "substack"].map((id) => ({
    ...{ id, moduleId: id, name: id },
  })),
} as unknown as PublicationState;

const image: Copy["images"] = [
  { source: "src:https://a.example/a.png", shown: "a.png", name: "x.png" },
];

const dueIn = (state: State, ...rows: Row[]) =>
  dueOf(state, "x", rows, modulesOf(settings));

/** A post for X alone, as it is `minutes` after the start. */
function alone(
  minutes: number,
  mine: Partial<Delivery> = {},
  more: Partial<Place> = {},
): Place {
  const one = delivery("x", "QUEUED", mine);
  const state = {
    ...{ status: "PUBLISHING", publishingStartedAt: after(0), body: "" },
    ...{ offBlogAt: null, destinations: [place("x", "POST")] },
    deliveries: [one],
  } as unknown as State;
  return {
    ...{ state, due: dueIn(state) },
    ...{ delivery: one, row: ROW },
    ...{ copy: copy("x"), settings, trouble: undefined, isTaken: false },
    ...{ isOn: { ok: true }, mediaBase: "https://media.example" },
    now: START + minutes * 60_000,
    ...more,
  };
}

/** The same with a main place on Substack, which X points to. */
function pointing(
  minutes: number,
  main: Partial<Delivery>,
  {
    role = "TEASER",
    delay = 0,
    status = "WAITING",
    ...more
  }: Partial<Place> & {
    role?: "TEASER" | "COPY";
    delay?: number;
    status?: Delivery["status"];
  } = {},
): Place {
  const one = delivery("x", status);
  const base = alone(minutes, {}, more);
  const state: State = {
    ...base.state,
    destinations: [place("substack", "MAIN"), place("x", role, delay)],
    deliveries: [delivery("substack", "SENT", main), one],
  };
  // The channel has said when it went out.
  const row = {
    ...{ channel_id: "substack", state: "known", due_at: null },
    result: JSON.stringify({ kind: "sent", at: state.deliveries[0].at }),
  } as Row;
  return {
    ...{ ...base, state, due: dueIn(state, row), delivery: one },
    copy: copy("x", { role, text: "Read {link}" }),
  };
}

const off = { ok: false as const, reason: "Workflows are off." };

it.each<[string, Place, string, (string | RegExp)?]>([
  // ── when ──
  ["goes at its time", alone(0), "claim"],
  ["not before it", alone(-1), "wait"],
  [
    "not before the channel wants it",
    alone(5, {}, { row: { ...ROW, not_before: after(6) } }),
    "wait",
  ],
  [
    "but then",
    alone(6, {}, { row: { ...ROW, not_before: after(6) } }),
    "claim",
  ],
  ["not without its approval", alone(5, { approved: false }), "wait"],
  // ── the main post's link ──
  [
    "a teaser waits for the link",
    pointing(5, { status: "NEEDS_ACTION" }),
    "wait",
  ],
  [
    "and goes with it",
    pointing(5, { url: "https://a.example/p/1", at: after(5) }),
    "claim",
  ],
  [
    "after its delay",
    pointing(9, { url: "https://a.example/p/1", at: after(5) }, { delay: 5 }),
    "wait",
  ],
  [
    "a copy that still wants a link waits for the main place",
    pointing(5, { status: "SENDING" }, { role: "COPY", status: "QUEUED" }),
    "wait",
  ],
  [
    "and fails if that brings none",
    pointing(5, { status: "SENT" }, { role: "COPY", status: "QUEUED" }),
    "fail",
    /has no link/,
  ],
  // ── what stops it ──
  [
    "a channel that is off",
    alone(5, {}, { trouble: "My X is switched off." }),
    "fail",
    "My X is switched off.",
  ],
  [
    "images that nobody could load",
    alone(
      5,
      {},
      {
        copy: copy("dev", { images: image }),
        mediaBase: "http://localhost:4001",
      },
    ),
    "fail",
    /no public https address.*Nothing was posted/,
  ],
  [
    "but the blog serves them itself",
    alone(
      5,
      {},
      {
        copy: copy("blog", { images: image }),
        mediaBase: "http://localhost:4001",
      },
    ),
    "claim",
  ],
  // ── the engine ──
  ["the engine may just be starting", alone(1, {}, { isOn: off }), "wait"],
  [
    "later the post says why it waits",
    alone(5, {}, { isOn: off }),
    "wait",
    "Workflows are off.",
  ],
  [
    "and after two hours it fails",
    alone(121, {}, { isOn: off }),
    "fail",
    /due on 4 January at 10:00\. It wasn't sent, because workflows were off: Workflows are off\. Send/,
  ],
  // ── too late ──
  ["it goes up to two hours late", alone(120), "claim"],
  ["and not after that", alone(120.1), "fail", /due on 4 January at 10:00/],
  [
    "which counts from the main post's link and the delay",
    pointing(
      190,
      { url: "https://a.example/p/1", at: after(5) },
      { delay: 65 },
    ),
    "claim",
  ],
  [
    "so that a teaser isn't sent much later either",
    pointing(
      191,
      { url: "https://a.example/p/1", at: after(5) },
      { delay: 65 },
    ),
    "fail",
    /due on 4 January at 11:10/,
  ],
  [
    "from when the channel wanted it",
    alone(180, {}, { due: START + 60 * 60_000 }),
    "claim",
  ],
  [
    "but nothing that Masthead has noted itself makes it due anew",
    alone(
      121,
      { at: after(119), error: "Nothing was sent. Busy." },
      { row: { ...ROW, not_before: after(120), failures: 2 } },
    ),
    "fail",
    /at 10:00\. It wasn't sent, because every try until then failed\. The last one: Nothing was sent\. Busy\. Send it now/,
  ],
  [
    "but a person can publish by hand at any time",
    alone(5000, {}, { copy: copy("substack") }),
    "ask",
  ],
  [
    "the blog needs no engine",
    alone(5, {}, { isOn: off, copy: copy("blog") }),
    "claim",
  ],
  // ── by hand ──
  [
    "a person publishes it",
    alone(5, {}, { copy: copy("substack"), isOn: off }),
    "ask",
  ],
  // ── what a crash has left ──
  ["it was claimed, and never sent", alone(5, {}, { isTaken: true }), "claim"],
  [
    "but not for more than an hour",
    alone(61, {}, { isTaken: true }),
    "fail",
    /For an hour.*Nothing was posted/,
  ],
  [
    "and an earlier try may be out",
    alone(61, {}, { isTaken: true, row: { ...ROW, unsure: true } }),
    "fail",
    /Look at the channel/,
  ],
])("%s", (_, given, kind, reason) => {
  const decision = decisionOn(given);
  expect(decision.kind).toBe(kind);
  const said = "reason" in decision ? decision.reason : undefined;
  if (reason instanceof RegExp) expect(said).toMatch(reason);
  else expect(said).toBe(reason);
});

it.each<[string, Place, string, RegExp?]>([
  ["isn't told before its time", alone(-1), "wait"],
  ["nor in the first minutes", alone(2), "wait"],
  ["then is, while it is tried again", alone(3), "wait", /couldn't get this/],
  ["and is over after an hour", alone(61), "fail", /^Nothing was posted\./],
  ["unless it waits for the link", pointing(61, {}), "wait"],
])("a place that can't be made ready %s", (_, given, kind, reason) => {
  const decision = whenBroken(given);
  expect(decision.kind).toBe(kind);
  const said = "reason" in decision ? decision.reason : undefined;
  if (reason) expect(said).toMatch(reason);
  else expect(said).toBeUndefined();
});

it("fills the main post's link in", () => {
  const url = "https://a.example/p/1";
  const decision = decisionOn(pointing(5, { url, at: after(5) }));
  expect(decision).toMatchObject({
    input: { text: `Read ${url}`, link: url },
  });
});
