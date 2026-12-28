/** What the page does while the Switchboard starts, without a Switchboard. */
import type { RoomAnswer } from "../../lib/page-copy.js";
import { Page, Refused } from "./page.js";

const answer = (mark: string, isAll = true) =>
  ({
    ...{ mark, isAll, time: new Date().toISOString(), from: null },
    me: { id: "0x1", name: "Bo", role: "AUTHOR" },
    publication: isAll ? { id: "daily", revision: 1, state: {} } : null,
    around: isAll ? { warning: null } : null,
    posts: isAll
      ? [{ id: "gulls", revision: 1, changedAt: "2026-01-01T00:00:00.000Z" }]
      : [],
    ...{ gone: [], here: [] },
  }) as unknown as RoomAnswer;

const json = (body: object, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
const room = (mark: string, isAll?: boolean) => () =>
  json({ data: { mastheadRoom: answer(mark, isAll) } });
const refusal = (code: string) => () =>
  json({ errors: [{ message: "No.", extensions: { code } }] });
const nobody = () => Promise.reject(new TypeError("fetch failed"));

let replies: (() => Promise<Response>)[];
let sent: { query: string; variables: { since?: string } }[];
beforeEach(() => {
  [replies, sent] = [[], []];
  vi.stubGlobal("fetch", (_: string, { body }: { body: string }) => {
    sent.push(JSON.parse(body) as (typeof sent)[number]);
    return (replies.shift() ?? nobody)();
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const newPage = () =>
  new Page("http://switchboard.test", "drive", {
    address: "0x1",
    token: () => Promise.resolve("token"),
    sign: (_, actions) => Promise.resolve(actions),
  });

/** All that a Switchboard says while it starts, and the drive's own codes. */
const passing = {
  "no answer": [nobody, false],
  "another server's page": [
    () => Promise.resolve(new Response("starting", { status: 503 })),
    false,
  ],
  "a 401 without a code": [
    () => json({ error: "Authentication failed" }, 401),
    false,
  ],
  "an API that isn't there yet": [refusal("GRAPHQL_VALIDATION_FAILED"), false],
  NOT_READY: [refusal("NOT_READY"), false],
  DRIVE_OPEN: [refusal("DRIVE_OPEN"), true],
  DRIVE_LINKED: [refusal("DRIVE_LINKED"), true],
  NOT_SET_UP: [refusal("NOT_SET_UP"), true],
  BUSY: [refusal("BUSY"), true],
  INTERNAL_SERVER_ERROR: [refusal("INTERNAL_SERVER_ERROR"), true],
} as const;

it.each(Object.entries(passing))(
  "keeps its copy after %s, and goes on with the next answer",
  async (_, [reply, online]) => {
    const page = newPage();
    replies = [room("a.1"), reply, room("b.1")];
    const copy = await page.ask();
    expect(page).toMatchObject({ status: "ready", online: true });
    await expect(page.ask()).rejects.toThrow();
    expect(page.copy).toBe(copy);
    expect(page).toMatchObject({ status: "ready", online });
    await page.ask();
    expect(page).toMatchObject({ status: "ready", online: true });
    expect(page.copy?.mark).toBe("b.1");
    // It asks with what it has, the whole time.
    expect(sent.map(({ variables }) => variables.since)).toEqual([
      ...[undefined, "a.1", "a.1"],
    ]);
  },
);

it("asks on after a restart until it has the older posts that it had", async () => {
  const from = (mark: string, isAll: boolean, since: string | null) => () =>
    json({
      data: { mastheadRoom: { ...answer(mark, isAll), from: since } },
    });
  for (const had of ["2026-01-01T00:00:00.000Z", null]) {
    const page = newPage();
    sent = [];
    replies = [
      ...[
        from("a.1", true, had),
        from("b.1", true, "2026-06-01T00:00:00.000Z"),
      ],
      ...[
        from("b.2", false, "2026-03-01T00:00:00.000Z"),
        from("b.3", false, had),
      ],
    ];
    await page.ask();
    const copy = await page.ask();
    expect(copy).toMatchObject({ mark: "b.3", from: had });
    const goal = had ?? "1970-01-01T00:00:00.000Z";
    expect(sent.map(({ variables }) => variables)).toMatchObject([
      ...[{}, { since: "a.1" }],
      ...[
        { since: "b.1", from: goal },
        { since: "b.2", from: goal },
      ],
    ]);
  }
});

it("says what is wrong as long as it has no copy, and goes on by itself", async () => {
  const page = newPage();
  expect(page.status).toBe("loading");
  for (const [reply, status] of [
    [nobody, "loading"],
    [refusal("GRAPHQL_VALIDATION_FAILED"), "loading"],
    [refusal("NOT_READY"), "not-ready"],
    [refusal("DRIVE_OPEN"), "failed"],
    [refusal("DRIVE_LINKED"), "failed"],
    [refusal("NOT_SET_UP"), "no-publication"],
  ] as const) {
    replies = [reply];
    await expect(page.ask()).rejects.toThrow();
    expect(page.status).toBe(status);
  }
  replies = [room("a.1")];
  await page.ask();
  expect(page.status).toBe("ready");
});

it("leaves only if the person is signed out, or no member any more", async () => {
  for (const [code, status] of [
    ["UNAUTHENTICATED", "signed-out"],
    ["FORBIDDEN", "not-a-member"],
    ["NOT_A_MEMBER", "not-a-member"],
  ]) {
    const page = newPage();
    replies = [room("a.1"), refusal(code)];
    await page.ask();
    await expect(page.ask()).rejects.toBeInstanceOf(Refused);
    expect(page.status).toBe(status);
  }
});

it("sends the very same signed call again while the Switchboard starts", async () => {
  vi.useFakeTimers();
  const page = newPage();
  const done = () => json({ data: { mastheadSend: { status: "DRAFT" } } });
  replies = [
    ...[room("a.1"), nobody, refusal("NOT_READY"), done],
    // And once it is done, it asks until the copy has it.
    ...[refusal("NOT_READY"), room("b.1")],
  ];
  await page.ask();
  const sending = page.send("gulls", [{ type: "ADD_COMMENT", input: {} }]);
  await vi.advanceTimersByTimeAsync(10_000);
  await expect(sending).resolves.toEqual({ status: "DRAFT" });
  const calls = sent.filter(({ query }) => query.includes("mastheadSend"));
  expect(calls).toHaveLength(3);
  expect(calls[1]).toEqual(calls[0]);
  expect(calls[2]).toEqual(calls[0]);
  expect(page.copy?.mark).toBe("b.1");
});

it("gives up after a minute", async () => {
  vi.useFakeTimers();
  const page = newPage();
  replies = [room("a.1")];
  await page.ask();
  const sending = page.send("gulls", [{ type: "ADD_COMMENT", input: {} }]);
  const ended = expect(sending).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(62_000);
  await ended;
  expect(page).toMatchObject({ status: "ready", online: false });
});
