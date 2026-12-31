/**
 * Images from other servers in a review, on a real reactor: from the door to the
 * copies that members look at.
 */
import type { Action } from "document-model";
import {
  destinationFingerprint,
  fingerprint,
} from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { rulesOf } from "../../../lib/publication.js";
import { findPublication } from "../permissions/find.js";
import { PEOPLE, refusal, testDatabase } from "../testing.js";
import {
  attempt,
  createTestReactor,
  type Newsroom,
  type Step,
  type TestReactor,
} from "../testing-reactor.js";
import { Unusable, type Fetched } from "./files.js";
import type { Copier } from "./images.js";
import { ledgerOf, startCopying, stopCopying } from "./runtime.js";

const { admin, editor, author, reader, stranger } = PEOPLE;
const { actions } = Post;
const at = "2026-01-01T00:00:00.000Z";
const A = "https://a.example/a.png";
const B = "https://b.example/b.png";

let reactor: TestReactor;
let room: Newsroom;
let letter: string;
let copier: Copier;
const host = { relationalDb: testDatabase } as unknown as Parameters<
  typeof startCopying
>[0];
const ledger = ledgerOf(host);
/** What each server shows right now. */
const shows = new Map<string, string | Error | Promise<never>>();
const fetchImage = vi.fn(async (address: string): Promise<Fetched> => {
  const data = await shows.get(address);
  if (data === undefined)
    throw new Unusable("Its website says that it isn't there.");
  if (data instanceof Error) throw data;
  return {
    ...{ name: `${crypto.randomUUID()}.png`, mime_type: "image/png" },
    ...{ bytes: 3, width: 4, height: 5, data, problem: null },
  };
});

beforeAll(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  reactor = await createTestReactor({ relationalDb: testDatabase });
  room = await reactor.newsroom();
  letter = (await room.run("mastheadAddChannel", {
    ...{ moduleId: "substack", name: "Letter" },
    address: "https://daily.substack.com",
  })) as string;
}, 60_000);
beforeEach(() => {
  shows.clear();
  shows.set(A, "AAAA");
  fetchImage.mockClear();
  const sleep = () => Promise.resolve();
  copier = startCopying(host, { ledger, fetchImage, sleep });
});
afterEach(stopCopying);
afterAll(async () => {
  await reactor.stop();
  vi.restoreAllMocks();
});

// ── what people do ────────────────────────────────────────────────────────

const by = (id: string) => ({ by: { id }, at });
const text = (body: string, id: string = author): Action =>
  actions.editContent({ body, ...by(id) });
const submit = actions.submit(by(author));
const rules = async () => {
  const publication = await findPublication(room.driveId);
  const { reviewers, ...rest } = rulesOf(publication!.state.global);
  return { ...rest, reviewers: [...reviewers] };
};
const review =
  (given: Awaited<ReturnType<typeof rules>>, changed: object = {}): Step =>
  (post) =>
    actions.review({
      ...{ id: crypto.randomUUID(), verdict: "APPROVE", rules: given },
      ...{ contentHash: fingerprint({ ...post, ...changed }) },
      ...by(editor),
    });
const approve = async (postId: string) =>
  reactor.send(postId, editor, [review(await rules())]);

interface Listed {
  address: string;
  state: string;
  reason: string | null;
}
const listed = (postId: string, person: string = author) =>
  reactor.run<Listed[]>("mastheadOutsideImages", { postId }, person);

/** A post with this text that the author has sent for review. */
async function submitted(body: string): Promise<string> {
  const postId = await room.post(author);
  const slug = `news-${crypto.randomUUID().slice(0, 8)}`;
  const place = { channelId: "blog", role: "MAIN" as const, delayMinutes: 0 };
  await reactor.send(postId, author, [
    actions.editContent({ title: "News", slug, body, ...by(author) }),
    actions.setDestinations({ destinations: [place], ...by(author) }),
  ]);
  // A draft is nobody's business yet.
  expect(await listed(postId)).toEqual([]);
  expect(await ledger.imagesOf(postId)).toEqual([]);
  await reactor.send(postId, author, [submit]);
  return postId;
}
const missing = (message: RegExp) => ({
  extensions: expect.objectContaining({
    code: "PROBLEMS",
    problems: [
      expect.objectContaining({
        ...{ level: "stop", code: "image-not-copied" },
        message: expect.stringMatching(message) as string,
      }),
    ],
  }) as object,
});

// ── the review ────────────────────────────────────────────────────────────

it("copies the images once the post is in review, and the copy stays", async () => {
  const postId = await submitted(`![a](${A})`);
  await copier.idle();
  shows.set(A, "BBBB");
  expect(await listed(postId)).toEqual([
    {
      ...{ address: A, state: "COPIED", reason: null, mimeType: "image/png" },
      copiedAt: expect.any(String) as string,
      ...{ size: 3, width: 4, height: 5 },
    },
  ]);
  await expect(approve(postId)).resolves.toMatchObject({ status: "APPROVED" });
  const image = await reactor.run(
    "mastheadOutsideImage",
    { postId, address: A },
    author,
  );
  expect(image).toEqual({ mimeType: "image/png", size: 3, data: "AAAA" });
});

it("lets nobody approve an image that isn't copied yet", async () => {
  shows.set(A, new Promise<never>(() => {}));
  const postId = await submitted(`![a](${A})`);
  expect(await listed(postId)).toMatchObject([
    { address: A, state: "COPYING", reason: null },
  ]);
  await expect(approve(postId)).rejects.toMatchObject(
    missing(/a\.example\/a\.png is still being copied/),
  );
  await expect(
    reactor.run("mastheadOutsideImage", { postId, address: A }, author),
  ).rejects.toMatchObject(refusal("IMAGE_NOT_FOUND", /isn't copied/));
});

it("says which one can't be copied, and tries again if somebody wants it", async () => {
  const postId = await submitted(`![a](${A}) ![b](${B})`);
  await copier.idle();
  expect(await listed(postId)).toMatchObject([
    { address: A, state: "COPIED" },
    {
      address: B,
      state: "FAILED",
      reason: "Its website says that it isn't there.",
    },
  ]);
  await expect(approve(postId)).rejects.toMatchObject(
    missing(
      /b\.example\/b\.png can't be copied\. Its website says that it isn't there/,
    ),
  );
  shows.set(B, "BBBB");
  const again = { postId, address: B };
  await expect(
    reactor.run("mastheadCopyImage", again, author),
  ).resolves.toMatchObject({ state: "COPYING", reason: null });
  await copier.idle();
  // Nothing takes the place of a copy.
  shows.set(B, "CCCC");
  await expect(
    reactor.run("mastheadCopyImage", again, editor),
  ).resolves.toMatchObject({ state: "COPIED" });
  await copier.idle();
  await expect(
    reactor.run("mastheadOutsideImage", again, author),
  ).resolves.toMatchObject({ data: "BBBB" });
  await expect(approve(postId)).resolves.toMatchObject({ status: "APPROVED" });
});

it("copies what a change during the review brings, before it can be approved", async () => {
  const postId = await submitted("Text");
  await approve(postId);
  shows.set(B, new Promise<never>(() => {}));
  await reactor.send(postId, author, [text(`![b](${B})`)]);
  await expect(approve(postId)).rejects.toMatchObject(missing(/b\.png/));
});

it("copies for a change and an approval in one call, though it refuses that", async () => {
  const postId = await submitted("Text");
  const selfApproval = (allowSelfApproval: boolean) =>
    room.run("mastheadSetReviewRules", {
      ...{ requiredApprovals: 1, allowSelfApproval },
    });
  await selfApproval(true);
  const body = `![a](${A})`;
  const both = [text(body, editor), review(await rules(), { body })];
  await expect(reactor.send(postId, editor, both)).rejects.toMatchObject(
    missing(/a\.png/),
  );
  await selfApproval(false);
  await copier.idle();
  expect((await ledger.imagesOf(postId))[0]).toMatchObject({
    ...{ address: A, state: "copied" },
  });
});

it("has the images of a changed place copied, too", async () => {
  const postId = await submitted("Text");
  const places = [
    { channelId: "blog", role: "MAIN" as const, delayMinutes: 0 },
    { channelId: letter, role: "COPY" as const, delayMinutes: 0 },
  ];
  await reactor.send(postId, author, [
    actions.setDestinations({ destinations: places, ...by(author) }),
  ]);
  await approve(postId);
  await reactor.run("mastheadPublishNow", { postId }, editor);
  const { state } = await reactor.readPost(postId);
  const now = new Date().toISOString();
  await expect(
    attempt(reactor.client, postId, [
      actions.startPublishing({
        deliveries: [
          { channelId: "blog", status: "QUEUED" },
          { channelId: letter, status: "FAILED", error: "Too long" },
        ],
        contentHash: fingerprint(state.global),
        ...{ rules: await rules(), at: now },
      }),
    ]),
  ).resolves.toBe("applied");

  shows.set(B, new Error("no answer"));
  const change = { channelId: letter, text: `Short ![b](${B})` };
  const seenPlaces = [{ channelId: letter, at: now }];
  await reactor.send(
    ...([postId, editor] as const),
    [actions.reopenDestination({ ...change, ...by(editor) })],
    { seenPlaces },
  );
  await copier.idle();
  const given = await rules();
  const approvePlace: Step = (post) =>
    actions.reviewDestination({
      ...{ channelId: letter, verdict: "APPROVE", rules: given },
      contentHash: destinationFingerprint(post, letter),
      ...by(admin),
    });
  await expect(
    reactor.send(postId, admin, [approvePlace]),
  ).rejects.toMatchObject(
    missing(/b\.png isn't copied yet\. Its website does/),
  );
  shows.set(B, "BBBB");
  await reactor.run("mastheadCopyImage", { postId, address: B }, author);
  await copier.idle();
  await reactor.send(postId, admin, [approvePlace]);
  const after = await reactor.readPost(postId);
  expect(after.state.global.deliveries[1].status).toBe("QUEUED");
});

it("is for members, and to try again for whoever may write", async () => {
  const postId = await submitted(`![a](${A})`);
  await copier.idle();
  const image = { postId, address: A };
  await expect(listed(postId, stranger)).rejects.toMatchObject(
    refusal("POST_NOT_FOUND", /./),
  );
  await expect(
    reactor.run("mastheadOutsideImage", image, stranger),
  ).rejects.toMatchObject(refusal("POST_NOT_FOUND", /./));
  // Another author reads it, and can't change it.
  await expect(
    reactor.run("mastheadOutsideImage", image, reader),
  ).resolves.toMatchObject({ data: "AAAA" });
  await expect(
    reactor.run("mastheadCopyImage", image, reader),
  ).rejects.toMatchObject(refusal("FORBIDDEN", /editor or admin/));
  await expect(
    reactor.run("mastheadCopyImage", image, admin),
  ).resolves.toMatchObject({ state: "COPIED" });
  await expect(
    reactor.run("mastheadOutsideImage", { postId, address: B }, author),
  ).rejects.toMatchObject(refusal("IMAGE_NOT_FOUND", /isn't copied/));
});
