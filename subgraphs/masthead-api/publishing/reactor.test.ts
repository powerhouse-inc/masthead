/**
 * The publisher on a real reactor: people sign what they do and send it through
 * the door, the policies hold, and the history is checked for real.
 */
import type { Action } from "document-model";
import {
  destinationFingerprint,
  fingerprint,
} from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import { rulesOf } from "../../../lib/publication.js";
import { checkHistory } from "../permissions/audit.js";
import { findPublication } from "../permissions/find.js";
import { PEOPLE, testDatabase } from "../testing.js";
import {
  createTestReactor,
  dated,
  type Newsroom,
  type Step,
  type TestReactor,
} from "../testing-reactor.js";
import {
  partsOf,
  startPublishing,
  stopPublishing,
  type Host,
} from "./runtime.js";
import type { Scheduler } from "./scheduler.js";
import { FakeBlog, FakeEngine, REFUSED, SENT } from "./testing.js";

const { admin, editor, author } = PEOPLE;
const { actions } = Post;
const at = "2026-01-01T00:00:00.000Z";

let reactor: TestReactor;
let room: Newsroom;
let hook: string;
let engine: FakeEngine;
let scheduler: Scheduler;
const log = vi.spyOn(console, "error").mockImplementation(() => {});

beforeAll(async () => {
  reactor = await createTestReactor({ relationalDb: testDatabase });
  room = await reactor.newsroom();
  hook = (await room.run("mastheadAddChannel", {
    ...{ moduleId: "webhook", name: "Hook" },
  })) as string;
  const connected = { id: hook, state: "CONNECTED" as const };
  const handle = await reactor.client.write.execute(
    ...([room.publicationId, "main"] as const),
    [Publication.actions.setChannelConnection(connected)],
  );
  await handle.readable;
}, 60_000);
beforeEach(async () => {
  engine = new FakeEngine();
  const blog = new FakeBlog();
  const host = {
    relationalDb: testDatabase,
    http: { baseUrl: "https://switchboard.example" },
  } as unknown as Host;
  scheduler = await startPublishing(host, {
    ...partsOf(host),
    engine,
    blog: () => blog,
  });
});
afterEach(async () => {
  await stopPublishing();
  log.mockClear();
});
afterAll(() => reactor.stop());

const rulesNow = async () => {
  const publication = await findPublication(room.driveId);
  const rules = rulesOf(publication!.state.global);
  return { ...rules, reviewers: [...rules.reviewers] };
};
const stateOf = async (id: string) => (await reactor.readPost(id)).state.global;
const statuses = async (id: string) =>
  (await stateOf(id)).deliveries.map(({ status }) => status);

/** Bo's post with a teaser, which Eli has approved. */
async function approvedPost(): Promise<string> {
  const id = await room.post(author);
  const by = { id: author };
  const slug = `news-${id
    .slice(0, 8)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "x")}`;
  await reactor.act(id, author, [
    actions.editContent({ title: "News", body: "Bo's text", slug, by, at }),
    actions.setDestinations({
      destinations: [
        { channelId: "blog", role: "MAIN", delayMinutes: 0 },
        {
          channelId: hook,
          role: "TEASER",
          text: "Read {link}",
          delayMinutes: 0,
        },
      ],
      ...{ by, at },
    }),
    actions.submit({ by, at }),
  ]);
  const rules = await rulesNow();
  const approve: Step = (post) =>
    actions.review({
      ...{ id: crypto.randomUUID(), verdict: "APPROVE", rules, at },
      ...{ contentHash: fingerprint(post), by: { id: editor } },
    });
  await reactor.act(id, editor, [approve]);
  return id;
}

it("takes a post from the door to its places, and its history stays sound", async () => {
  const postId = await approvedPost();
  await reactor.run("mastheadPublishNow", { postId }, editor);
  await scheduler.idle();
  expect(await stateOf(postId)).toMatchObject({ status: "PUBLISHED" });
  expect(engine.arrived).toHaveLength(1);
  const { slug } = await stateOf(postId);
  expect(engine.arrived[0].input.text).toBe(
    `Read https://daily.example/${slug}`,
  );
  const [server] = (await reactor.operations(postId, "global")).filter(
    ({ action }) => action.type === "RECORD_DELIVERY",
  );
  expect(server.action.context?.signer?.app.key).toBe(reactor.key);
  expect(await checkHistory(postId, room.publicationId)).toEqual({ ok: true });
});

it("sends nothing of a post whose history somebody has changed", async () => {
  const postId = await approvedPost();
  const { header } = await reactor.readPost(postId);
  // Eli's own client puts an edit in under the approval, past the door.
  const eli = await reactor.person(editor);
  const early = Date.parse(header.lastModifiedAtUtcIso) - 1;
  const edit: Action = actions.editBrief({ brief: "Hm", by: eli.by, at });
  await reactor.sync(postId, eli, dated(edit, early));
  await reactor.run("mastheadPublishNow", { postId }, editor).catch(() => {});
  await scheduler.idle();
  expect(engine.tries).toEqual([]);
  expect((await stateOf(postId)).status).toBe("APPROVED");
  const held = await room.run("mastheadHeld", {});
  expect(held).toContainEqual(
    expect.objectContaining({
      ...{ postId, passes: false },
      reason: expect.stringMatching(/history was changed/) as string,
    }),
  );
});

it("sends a changed text once somebody else has approved it, at once", async () => {
  const postId = await approvedPost();
  const fates = [REFUSED, SENT];
  engine.fate = () => fates.shift()!;
  await reactor.run("mastheadPublishNow", { postId }, editor);
  await scheduler.idle();
  expect(await statuses(postId)).toEqual(["SENT", "FAILED"]);
  await reactor.act(postId, editor, [
    actions.reopenDestination({
      ...{ channelId: hook, text: "Shorter: {link}", by: { id: editor }, at },
    }),
  ]);
  const rules = await rulesNow();
  const approve: Step = (post) =>
    actions.reviewDestination({
      ...{ channelId: hook, verdict: "APPROVE", rules, by: { id: admin }, at },
      contentHash: destinationFingerprint(post, hook),
    });
  await reactor.act(postId, admin, [approve]);
  await scheduler.idle();
  expect(await statuses(postId)).toEqual(["SENT", "SENT"]);
  expect(engine.arrived.map(({ input }) => input.text)).toEqual([
    expect.stringMatching(/^Shorter: https:/),
  ]);
});
