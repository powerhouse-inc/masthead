/** Who gets the images and videos of posts from the API, on a real reactor. */
import { Post } from "../../../document-models/post/index.js";
import { API_PATH, FILE_ROUTE, pathOfFile } from "../../../lib/post-files.js";
import { introduceAttachments } from "../publishing/files.js";
import { PEOPLE, testDatabase } from "../testing.js";
import {
  createTestReactor,
  type Newsroom,
  type TestReactor,
} from "../testing-reactor.js";
import { closeFiles, openFiles, sendFile } from "./files.js";

const { actions } = Post;
const at = "2026-01-01T00:00:00.000Z";
const HASH = "ab".repeat(32);
const REF = `attachment://v1:${HASH}` as const;
const PICTURE = new Uint8Array([1, 2, 3, 4]);

let reactor: TestReactor;
let room: Newsroom;
let postId: string;
let stored: Map<string, Uint8Array<ArrayBuffer>>;
const asked: { ref: string; documentId: string }[] = [];

beforeAll(async () => {
  reactor = await createTestReactor({ relationalDb: testDatabase });
}, 60_000);
beforeEach(async () => {
  asked.length = 0;
  stored = new Map([[REF, PICTURE]]);
  introduceAttachments({
    download(wanted: { ref: string; documentId: string }) {
      asked.push(wanted);
      const bytes = stored.get(wanted.ref);
      if (!bytes) {
        const name = "AttachmentNotFound";
        return Promise.reject(Object.assign(new Error("gone"), { name }));
      }
      const header = { sizeBytes: bytes.length };
      return Promise.resolve({ header, body: new Blob([bytes]).stream() });
    },
  } as unknown as Parameters<typeof introduceAttachments>[0]);
  room = await reactor.newsroom();
  postId = await reactor.newPost(room.driveId, PEOPLE.author);
  await add("image/png");
});
afterEach(() => void vi.restoreAllMocks());
afterAll(() => reactor.stop());

async function add(mimeType: string, id = "gull") {
  const by = { id: PEOPLE.author };
  await reactor.play(
    postId,
    actions.addMedia({
      ...{ id, ref: REF, kind: "IMAGE", alt: "A gull", mimeType },
      ...{ bytes: PICTURE.length, width: 2, height: 2 },
      ...{ aiGenerated: false, by, at },
    }),
  );
}

const show = (address?: string, more: object = {}) =>
  sendFile(
    reactor.subgraph,
    address === undefined
      ? undefined
      : { ...{ address, chainId: 1 }, networkId: "eip155", appKey: "" },
    { driveId: room.driveId, postId, hash: HASH, ...more },
  );
const errorIn = async (response: Response) =>
  ((await response.json()) as { error: string }).error;

it.each(["admin", "editor", "author"] as const)(
  "gives every member the file: %s",
  async (who) => {
    const response = await show(PEOPLE[who]);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-length")).toBe("4");
    // It is for one person, and must not stay in a cache that others use.
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.bytes()).toEqual(PICTURE);
    expect(asked).toEqual([{ ref: REF, documentId: postId }]);
  },
);

it("takes the hash in capitals, too", async () => {
  const hash = HASH.toUpperCase();
  expect((await show(PEOPLE.author, { hash })).status).toBe(200);
});

it("gives it to nobody else, and doesn't say that it is there", async () => {
  expect((await show()).status).toBe(401);
  const stranger = await show(PEOPLE.stranger);
  expect(stranger.status).toBe(404);
  const nowhere = await show(PEOPLE.stranger, { postId: "nowhere" });
  expect(await errorIn(stranger)).toBe(await errorIn(nowhere));
  expect(asked).toEqual([]);
});

it("only goes by files that the post itself has", async () => {
  const other = await reactor.newPost(room.driveId, PEOPLE.author);
  for (const more of [
    ...[{ postId: other }, { postId: "" }, { postId: room.driveId }],
    ...[{ hash: "cd".repeat(32) }, { hash: "" }, { driveId: "nowhere" }],
  ]) {
    expect((await show(PEOPLE.admin, more)).status).toBe(404);
  }
  const elsewhere = await reactor.newsroom();
  const { driveId } = elsewhere;
  expect((await show(PEOPLE.admin, { driveId })).status).toBe(404);
  expect(asked).toEqual([]);
});

it("ends once nobody can see it in the post any more", async () => {
  const by = { id: PEOPLE.author };
  await reactor.play(postId, actions.removeMedia({ id: "gull", by, at }));
  expect((await show(PEOPLE.author)).status).toBe(404);
});

it("says so if the Switchboard has lost it, or can't read it", async () => {
  stored.clear();
  const lost = await show(PEOPLE.author);
  expect(lost.status).toBe(404);
  expect(await errorIn(lost)).toContain("Upload it once more");

  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  introduceAttachments({
    download: () => Promise.reject(new Error("the disk is full")),
  });
  const broken = await show(PEOPLE.author);
  expect(broken.status).toBe(503);
  expect(await errorIn(broken)).not.toContain("disk");
  expect(log).toHaveBeenCalled();
});

it("opens one route, where the page asks", () => {
  const dispose = vi.fn();
  const route = vi.fn((_: { path: string; auth: unknown }) => ({ dispose }));
  const host = { http: { route } } as unknown as Parameters<
    typeof openFiles
  >[0];
  openFiles(host);
  expect(route.mock.calls[0][0]).toMatchObject({
    ...{ method: "GET", path: FILE_ROUTE, auth: "renown-optional" },
  });
  const path = FILE_ROUTE.replace(":driveId", "d")
    .replace(":postId", "p")
    .replace(":hash", HASH);
  expect(pathOfFile("d", "p", HASH)).toBe(`${API_PATH}/${path}`);
  openFiles(host);
  expect(dispose).toHaveBeenCalledTimes(1);
  closeFiles();
  expect(dispose).toHaveBeenCalledTimes(2);
});
