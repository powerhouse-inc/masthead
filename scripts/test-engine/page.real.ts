/**
 * Two people work on a post on a real Switchboard, each with a page that knows
 * nothing but `docs/page-api.md`: see `scripts/page-example/page.ts`.
 *
 *     pnpm test:page
 *
 * It uses the ports from MASTHEAD_TEST_PORT on (20600), and otherwise works like
 * `engine.real.ts`: in a copy of the project, with nothing outside this computer.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fingerprint } from "../../document-models/post/fingerprint.js";
import { Post } from "../../document-models/post/index.js";
import type { PagePost, RoomAnswer } from "../../lib/page-copy.js";
import { clockOf, plannedIn, seenIn } from "../../lib/planned.js";
import { pathOfFile } from "../../lib/post-files.js";
import { replanned } from "../../lib/replan.js";
import { slotTimes } from "../../lib/slots.js";
import { Page, Refused, ROOM, type Undated } from "../page-example/page.js";
import { startRenown, type Person } from "./renown.js";
import {
  makeCopy,
  sleep,
  startSwitchboard,
  type Switchboard,
} from "./switchboard.js";

const PORT = Number(process.env.MASTHEAD_TEST_PORT ?? 20600);
const given = process.env.MASTHEAD_TEST_FOLDER;
const folder = given ?? mkdtempSync(join(tmpdir(), "masthead-page-"));
const server = `http://127.0.0.1:${PORT}`;

let renown: Awaited<ReturnType<typeof startRenown>>;
let switchboard: Switchboard | undefined;
let copy: string;
let people: Record<"ada" | "eli" | "bo" | "sam", Person>;
let driveId: string;
/** Bo writes, Eli is an editor, and Ada the admin. */
let [ada, bo, eli]: Page[] = [];

const start = async () => {
  switchboard = await startSwitchboard({
    ...{ copy, folder, port: PORT },
    env: {
      RENOWN_URL: renown.url,
      AUTH_ENABLED: "true",
      DOCUMENT_PERMISSIONS_ENABLED: "true",
      MASTHEAD_FOUNDERS: people.ada.address,
      PUBLIC_URL: server,
      // As in production, where nobody has set a secret for signed addresses.
      NODE_ENV: "production",
    },
  });
};

beforeAll(async () => {
  mkdirSync(folder, { recursive: true });
  renown = await startRenown(PORT + 1);
  await renown.signIn("server", join(folder, "data", ".ph"));
  const [one, two, three, four] = await Promise.all(
    ["ada", "eli", "bo", "sam"].map((name) => renown.person(name)),
  );
  people = { ada: one, eli: two, bo: three, sam: four };
  copy = makeCopy(folder, "1.0.0");
  await start();
});
let isWell = true;
afterEach(({ task }) => {
  if (task.result?.state === "fail") isWell = false;
});
afterAll(async () => {
  await switchboard?.stop();
  switchboard?.clear();
  await renown.stop();
  if (isWell && !given) rmSync(folder, { recursive: true });
  else console.log(`What it wrote is in ${folder}`);
});

// ── what the pages do ─────────────────────────────────────────────────────

/** Without a date: that comes when it is signed. */
const step = ({ type, input }: { type: string; input: unknown }): Undated => {
  const { at: _, ...rest } = input as { at?: string };
  return { type, input: rest };
};
const at = new Date(0).toISOString();
const { actions } = Post;

/** What to name with a change of the text, as the page has the post. */
const seenOf = ({ state }: PagePost) => ({
  expectedRevision: state.contentRevision,
  seenReviews: state.reviews.length,
});
const write = (page: Page, postId: string, text: object) =>
  page.send(
    postId,
    [step(actions.editContent({ ...text, by: page.by, at }))],
    seenOf(page.post(postId)),
  );
const say = (page: Page, postId: string, text: string) => {
  const id = crypto.randomUUID();
  return page.send(postId, [
    step(actions.addComment({ id, text, by: page.by, at })),
  ]);
};
/** The verdict is about the post as it was read, whatever it is by now. */
const review = (page: Page, read: PagePost, comment?: string) => {
  const { rules } = page.copy!.publication;
  return page.send(
    read.id,
    [
      step(
        actions.review({
          id: crypto.randomUUID(),
          verdict: comment === undefined ? "APPROVE" : "REQUEST_CHANGES",
          comment,
          contentHash: fingerprint(read.state),
          rules: { ...rules, reviewers: [...rules.reviewers] },
          ...{ by: page.by, at },
        }),
      ),
    ],
    { seenReviews: read.state.reviews.length },
  );
};
const refused = async (task: Promise<unknown>): Promise<Refused> => {
  const error = await task.catch((thrown: unknown) => thrown);
  if (error instanceof Refused) return error;
  throw new Error("It wasn't refused", { cause: error });
};

let postId: string;

it("lets them in, and nobody else", async () => {
  const created = await new Page(server, "", people.ada).call<{
    driveId: string;
  }>(
    `mutation ($origin: String!) {
      mastheadCreatePublication(
        origin: $origin name: "The Daily" timezone: "Europe/Berlin"
        language: "en" me: { name: "Ada" }
      ) { driveId }
    }`,
    { origin: crypto.randomUUID() },
  );
  ({ driveId } = created);
  [ada, bo, eli] = [people.ada, people.bo, people.eli].map(
    (person) => new Page(server, driveId, person),
  );
  const first = await ada.ask();
  expect(first).toMatchObject({
    me: { id: people.ada.address, name: "Ada", role: "ADMIN" },
    around: {
      ...{ workflowsMissing: null, workflowsNearby: true, warning: null },
      driveAddress: `http://127.0.0.1:${PORT}/d/${driveId}`,
      ai: { key: null, text: null },
    },
  });
  expect(first.around.blogAddress).toMatch(
    new RegExp(`^${server}/.*/blog/the-daily$`),
  );
  for (const [person, name, role] of [
    [people.bo, "Bo", "AUTHOR"],
    [people.eli, "Eli", "EDITOR"],
  ] as const) {
    await ada.run(
      `mutation ($driveId: String!, $id: OID!, $name: String!, $role: MastheadRole!) {
        mastheadAddMember(driveId: $driveId, id: $id, name: $name, role: $role)
      }`,
      { id: person.address, name, role },
    );
  }
  // The answer came after the change, so the copy has it.
  expect(ada.copy!.publication.state.members).toHaveLength(3);
  expect((await bo.ask()).me.role).toBe("AUTHOR");
  await eli.ask();

  const sam = new Page(server, driveId, people.sam);
  const [there, not] = [
    await refused(sam.ask()),
    await refused(new Page(server, "nothing-here", people.sam).ask()),
  ];
  expect(there.code).toBe("FORBIDDEN");
  expect(there.message).toBe(not.message);
  // The marks of others say nothing, either.
  const mark = { since: ada.copy!.mark };
  expect((await refused(sam.call(ROOM, mark))).code).toBe("FORBIDDEN");
});

it("has them write one post together, and nobody overwrites the other", async () => {
  const created = await bo.run<{ postId: string }>(
    `mutation ($driveId: String!, $origin: String!) {
      mastheadCreatePost(
        driveId: $driveId origin: $origin title: "Gulls" status: DRAFT
        destinations: [{ channelId: "blog", role: MAIN, delayMinutes: 0 }]
      ) { postId contentRevision }
    }`,
    { origin: crypto.randomUUID() },
  );
  ({ postId } = created);
  await write(bo, postId, { slug: "gulls", body: "The gulls are back." });
  await eli.ask();
  const seen = eli.post(postId);
  expect(seen.changedBy).toBe(bo.desk.address);

  await write(eli, postId, { body: "The gulls are back. Nobody knows why." });
  // Bo hasn't asked since, and writes on what he sees.
  const mine = write(bo, postId, { body: "The gulls are back again." });
  const clash = await refused(mine);
  expect(clash).toMatchObject({ code: "CONFLICT" });
  // The newer one comes from the same copy as everything else.
  await bo.ask();
  const newer = bo.post(postId);
  expect(newer.state.contentRevision).toBe(clash.more.contentRevision);
  expect(newer.revision).toBeGreaterThan(seen.revision);
  expect(newer.authors.body).toEqual([
    { by: bo.desk.address, length: 20 },
    { by: eli.desk.address, length: 17 },
  ]);
  await write(bo, postId, { body: `${newer.state.body} Ask Cy.` });

  const brief = (page: Page, text: string) =>
    page.send(
      postId,
      [step(actions.editBrief({ brief: text, by: page.by, at }))],
      { seenBrief: page.post(postId).state.brief },
    );
  await eli.ask();
  await brief(eli, "Interview Cy");
  expect((await refused(brief(bo, "Look at the harbour"))).more.brief).toBe(
    true,
  );
});

it("tells each what the other has open", async () => {
  const look = (page: Page, isWriting: boolean) =>
    page.call(
      `mutation ($driveId: String!, $postId: OID, $isWriting: Boolean, $page: String) {
        mastheadLookAt(driveId: $driveId, postId: $postId, isWriting: $isWriting, page: $page)
      }`,
      { postId, isWriting, page: "1" },
    );
  await look(bo, true);
  await look(eli, false);
  const [here] = (await eli.ask()).here;
  expect(here).toEqual({ postId, personId: bo.desk.address, isWriting: true });
  expect((await bo.ask()).here).toEqual([
    { postId, personId: eli.desk.address, isWriting: false },
  ]);
});

it("takes an image, and shows it to members only", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const hash = createHash("sha256").update(png).digest("hex");
  const as = async (page: { desk: Pick<Person, "token"> }) => ({
    authorization: `Bearer ${await page.desk.token()}`,
  });
  const reserved = await fetch(`${server}/attachments/reservations`, {
    method: "POST",
    headers: { ...(await as(bo)), "content-type": "application/json" },
    body: JSON.stringify({
      ...{ mimeType: "image/png", fileName: "gull.png", extension: "png" },
      ...{ clientHash: hash, sizeBytes: png.length },
    }),
  });
  expect(reserved.status).toBe(201);
  const { reservationId } = (await reserved.json()) as {
    reservationId: string;
  };
  const sent = await fetch(
    `${server}/attachments/reservations/${reservationId}`,
    {
      method: "PUT",
      headers: {
        ...(await as(bo)),
        "content-type": "application/octet-stream",
      },
      body: png,
    },
  );
  expect(sent.ok).toBe(true);
  const media = {
    ...{ id: "gull", ref: `attachment://v1:${hash}` as const },
    ...{ kind: "IMAGE" as const, alt: "A gull", mimeType: "image/png" },
    ...{ bytes: png.length, width: 1, height: 1, aiGenerated: false },
  };
  const { state } = bo.post(postId);
  const change = await bo.send(
    postId,
    [step(actions.addMedia({ ...media, by: bo.by, at }))],
    { seenReviews: state.reviews.length },
  );
  expect(change.madeOn).toBe(state.contentRevision);

  const address = server + pathOfFile(driveId, postId, hash);
  const show = async (page: { desk: Pick<Person, "token"> }) =>
    fetch(address, { headers: await as(page) });
  let shown = await show(eli);
  // A new file can be missing for a moment.
  for (let tries = 0; !shown.ok && tries < 20; tries++) {
    await sleep(250);
    shown = await show(eli);
  }
  expect(shown.status).toBe(200);
  expect(shown.headers.get("content-type")).toBe("image/png");
  expect(Buffer.from(await shown.arrayBuffer()).equals(png)).toBe(true);
  expect((await show({ desk: people.sam })).status).toBe(404);
  expect((await fetch(address)).status).toBe(401);
  // This Switchboard can't sign addresses, as many can't. It works without.
  const signed = `${server}/attachments/${hash}/download-target?documentId=${postId}`;
  expect((await fetch(signed, { headers: await as(eli) })).status).toBe(503);
});

it("lets nobody approve words that they haven't read", async () => {
  await bo.send(postId, [step(actions.submit({ by: bo.by, at }))]);
  // Eli wrote some of it herself, so Ada reads it.
  await ada.ask();
  const read = ada.post(postId);
  await write(bo, postId, { body: `${read.state.body} And one more.` });
  // The hash is of what Ada has read.
  expect((await refused(review(ada, read))).more.errorName).toBe("OtherText");
  await ada.ask();
  const { status } = await review(ada, ada.post(postId));
  expect(status).toBe("APPROVED");
  const { state, approved } = ada.post(postId);
  expect(state.status).toBe("APPROVED");
  expect(approved?.body).toBe(state.body);

  // Bo, with the page of before, would take the approval back unseen.
  const unseen = await refused(write(bo, postId, { title: "The gulls" }));
  expect(unseen).toMatchObject({ code: "CONFLICT" });
  expect(unseen.more.reviews).toBe(state.reviews.length);
});

it("moves a slot along with its post, and nobody sees half of it", async () => {
  const slotId = await ada.run<string>(
    `mutation ($driveId: String!) {
      mastheadSaveSlot(driveId: $driveId, weekday: 2, time: "09:00")
    }`,
  );
  const { slots, timezone } = ada.copy!.publication.state;
  const week = 7 * 24 * 60 * 60_000;
  const [time] = slotTimes(
    ...([slots, timezone!] as const),
    new Date(Date.now() + week),
    new Date(Date.now() + 3 * week),
  );
  await eli.run(
    `mutation ($postId: OID!, $slotAt: DateTime!, $slotId: OID) {
      mastheadSchedule(postId: $postId, slotAt: $slotAt, slotId: $slotId) { postId }
    }`,
    { postId, slotAt: time.at.toISOString(), slotId },
  );
  await ada.ask();
  const { publication, posts } = ada.copy!;
  const slot = { id: slotId, weekday: 2, time: "10:30" };
  const now = Date.now() + ada.offset;
  const { posts: plan, taken } = plannedIn(
    ...([[...posts.values()], publication.rules, now] as const),
  );
  const after = {
    ...publication.state,
    slots: publication.state.slots.map((one) => ({ ...one, ...slot })),
  };
  const seen = seenIn(
    replanned(plan, clockOf(publication.state), clockOf(after), now, taken),
  );
  expect(seen).toHaveLength(1);

  // Eli's page asks all the time meanwhile.
  const watch = { isOver: false };
  const states = new Set<string>();
  const watching = (async () => {
    while (!watch.isOver) {
      const { posts: all, publication: its } = await eli.ask();
      const { slotAt } = all.get(postId)!.state.schedule!;
      states.add(`${its.state.slots[0].time} ${slotAt}`);
    }
  })();
  await ada.run(
    `mutation (
      $driveId: String! $slot: MastheadSlotChangeInput
      $seen: [MastheadSeenPostInput!]!
    ) { mastheadReplan(driveId: $driveId, slot: $slot, seen: $seen) }`,
    { slot, seen },
  );
  await sleep(300);
  watch.isOver = true;
  await watching;
  expect(states.size).toBe(2);
  expect(ada.post(postId).state.schedule!.slotAt).toBe(
    seen[0].to!.toISOString(),
  );
  // It is still approved: only its time has changed.
  expect(ada.post(postId).state.status).toBe("APPROVED");
});

it("costs next to nothing to ask when nothing has changed", async () => {
  await bo.ask();
  const times: number[] = [];
  let size = 0;
  for (let count = 0; count < 40; count++) {
    const begin = performance.now();
    const answer = await bo.call<RoomAnswer>(ROOM, { since: bo.copy!.mark });
    times.push(performance.now() - begin);
    size = JSON.stringify(answer).length;
    expect(answer.posts).toEqual([]);
  }
  const [median, slow] = [20, 38].map((n) => times.sort((a, b) => a - b)[n]);
  console.log(
    `Nothing new: ${median.toFixed(1)} ms, at most ${slow.toFixed(1)} ms, ${size} bytes`,
  );
  expect(median).toBeLessThan(200);
});

it("goes on after a kill, with both pages as they were", async () => {
  const before = bo.copy!;
  const sending = say(eli, postId, "Before the kill");
  await sleep(40);
  await switchboard?.stop("SIGKILL");
  switchboard?.clear();
  await expect(bo.ask()).rejects.toThrow();
  // Whatever is on the screen stays there.
  expect(bo.copy).toBe(before);

  // Bo's page asks the whole time, also while the Switchboard starts.
  const watch = { isOver: false };
  const said = new Map<string, number>();
  const watching = (async () => {
    while (!watch.isOver) {
      const had = bo.copy;
      const what = await bo.ask().then(
        () => "a copy",
        (error: unknown) => {
          // Nothing that a start says takes it away.
          expect(bo.copy).toBe(had);
          return error instanceof Refused ? error.code : "no answer";
        },
      );
      said.set(what, (said.get(what) ?? 0) + 1);
      expect(bo).toMatchObject({
        ...{ status: "ready", online: what === "a copy" },
      });
      await sleep(20);
    }
  })();
  // Told once it is over: until then nobody waits for it.
  watching.catch(() => undefined);
  await start();
  await sleep(500);
  watch.isOver = true;
  await watching;
  process.stdout.write(
    `While it started: ${JSON.stringify(Object.fromEntries(said))}\n`,
  );
  expect(said.get("no answer")).toBeGreaterThan(0);
  expect(said.get("a copy")).toBeGreaterThan(0);

  // Eli's page has sent the same call until there was an answer.
  await sending;
  const now = await bo.ask();
  await eli.ask();
  expect(now.mark.split(".")[0]).not.toBe(before.mark.split(".")[0]);
  const [was, is] = [before.posts.get(postId)!, now.posts.get(postId)!];
  expect(is.revision).toBeGreaterThanOrEqual(was.revision);
  expect(is.authors).toEqual(was.authors);
  expect(is.approved).toEqual(was.approved);
  await say(bo, postId, "After it");
  expect(bo.post(postId).state.comments.map(({ text }) => text)).toEqual([
    ...was.state.comments.map(({ text }) => text),
    ...["Before the kill", "After it"],
  ]);
});

it("shuts the door behind somebody at once", async () => {
  await ada.run(
    `mutation ($driveId: String!, $id: OID!) {
      mastheadRemoveMember(driveId: $driveId, id: $id)
    }`,
    { id: bo.desk.address },
  );
  expect((await refused(bo.ask())).code).toBe("FORBIDDEN");
  expect((await refused(say(bo, postId, "Still here?"))).code).toBe(
    "POST_NOT_FOUND",
  );
  await eli.ask();
  expect(eli.copy!.here).toEqual([]);
});

it("has said nothing of the post in its log, and asked nobody outside", () => {
  const log = readFileSync(join(folder, "switchboard.log"), "utf8");
  for (const word of ["Nobody knows why", "Interview Cy", "Before the kill"]) {
    expect(log).not.toContain(word);
  }
  const outside = join(folder, "outside.log");
  const hosts = existsSync(outside) ? readFileSync(outside, "utf8") : "";
  // Not even for the list of the AI's models, since there is no key.
  expect(hosts).not.toContain("openrouter");
});
