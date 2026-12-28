/** How long and how much a room keeps, and what it looks at again. */
import { Post } from "../../../document-models/post/index.js";
import type { RoomAnswer } from "../../../lib/page-copy.js";
import type { DriveId } from "../permissions/find.js";
import { postTables } from "../post-tables.js";
import { createNewsroom, PEOPLE, refusal, testDatabase } from "../testing.js";
import { MOST_RESTING } from "./copy.js";
import { forgetRooms, roomFor } from "./rooms.js";
import { setSiteAddress } from "./site.js";

const { admin, editor, author } = PEOPLE;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

let api: Awaited<ReturnType<typeof createNewsroom>>["api"];
let driveId: string;
beforeEach(async () => {
  forgetRooms();
  ({ api, driveId } = await createNewsroom({ relationalDb: testDatabase }));
});
afterEach(() => {
  setSiteAddress(undefined);
  vi.useRealTimers();
});

const run = <T>(name: string, args: object, who: string = admin) =>
  api.run<T>(name, { driveId, ...args }, who);
const ask = (args: object = {}, who: string = author) =>
  run<RoomAnswer>("mastheadRoom", args, who);
const newPost = async () => {
  const { postId } = await run<{ postId: string }>("mastheadCreatePost", {
    ...{ origin: crypto.randomUUID(), title: "News", status: "DRAFT" },
  });
  return postId;
};

it("gives at most 500 older posts at once, the newest first, and keeps no more", async () => {
  const COUNT = 1_200;
  const model = await newPost();
  await ask();
  const [post] = api.documents("masthead/post", driveId);
  if (!Post.utils.isDocumentOfType(post)) throw new Error("no post");
  const now = Date.now();
  const rows = Array.from({ length: COUNT }, (_, index) => ({
    id: `old-${index}`,
    at: new Date(now - 40 * DAY - index * MINUTE).toISOString(),
  }));
  const { global } = post.state;
  for (const { id, at } of rows) {
    api.addDocument(driveId, {
      ...post,
      header: { ...post.header, id, lastModifiedAtUtcIso: at },
      state: { ...post.state, global: { ...global, status: "ARCHIVED" } },
    } as typeof post);
  }
  const db = await postTables({ relationalDb: testDatabase });
  const { global: revision = 0 } = post.header.revision;
  await db
    .insertInto("room")
    .values(
      rows.map(({ id, at }) => ({
        ...{ post_id: id, publication_id: global.publicationId!, revision },
        ...{ rests_since: at, authors: "{}", changed_by: null },
      })),
    )
    .execute();
  forgetRooms();

  let answer = await ask();
  expect(answer.posts.map(({ id }) => id)).toEqual([model]);
  const room = await roomFor(driveId as DriveId);
  const kept = () => rows.filter(({ id }) => room.post(id)).length;
  const wanted = new Date(now - 100 * DAY).toISOString();
  const seen: string[] = [];
  for (const length of [MOST_RESTING, MOST_RESTING, 200]) {
    answer = await ask({ since: answer.mark, from: wanted });
    expect(answer.posts).toHaveLength(length);
    seen.push(...answer.posts.map(({ id }) => id).sort());
    // Whoever asks again gets the next ones, until there is nothing before.
    const last = rows[seen.length - 1];
    expect(answer.from).toBe(seen.length === COUNT ? null : last.at);
    expect(kept()).toBeLessThanOrEqual(MOST_RESTING);
  }
  expect(MOST_RESTING).toBe(500);
  const parts = [0, 500, 1000].flatMap((from) =>
    rows
      .slice(from, from + 500)
      .map(({ id }) => id)
      .sort(),
  );
  expect(seen).toEqual(parts);

  // After a restart a page has to ask on for what it had.
  forgetRooms();
  answer = await ask({ since: answer.mark });
  expect(answer.isAll).toBe(true);
  const again = answer.posts.map(({ id }) => id);
  expect(again).toHaveLength(MOST_RESTING + 1);
  while (answer.from !== null) {
    const from = new Date(0).toISOString();
    answer = await ask({ since: answer.mark, from });
    expect(answer.isAll).toBe(false);
    again.push(...answer.posts.map(({ id }) => id));
  }
  expect(again.sort()).toEqual([model, ...seen].sort());
}, 60_000);

it("looks again after 10 seconds whether the drive is still closed", async () => {
  await ask();
  api.permissions.protected.delete(driveId);
  const goTo = (ms: number) =>
    vi.useFakeTimers({ toFake: ["Date"], now: start + ms });
  const start = Date.now();
  goTo(9 * SECOND);
  await ask();
  goTo(10 * SECOND);
  for (const who of [author, admin]) {
    await expect(ask({}, who)).rejects.toMatchObject(
      refusal("DRIVE_OPEN", /isn't protected/),
    );
  }
  await expect(
    run("mastheadLookAt", { postId: null }, author),
  ).rejects.toMatchObject(refusal("DRIVE_OPEN", /isn't protected/));
  api.permissions.protected.add(driveId);
  // Nobody has to wait once it is closed again.
  await ask();
});

it("lets go of a room that nobody has used for 10 minutes", async () => {
  vi.useFakeTimers({
    toFake: ["Date", "setInterval", "clearInterval"],
    now: Date.now(),
  });
  const { mark } = await ask();
  vi.advanceTimersByTime(9 * MINUTE);
  expect((await ask({ since: mark })).isAll).toBe(false);
  vi.advanceTimersByTime(9 * MINUTE);
  expect((await ask({ since: mark })).isAll).toBe(false);
  vi.advanceTimersByTime(12 * MINUTE);
  expect((await ask({ since: mark })).isAll).toBe(true);
});

it("goes by the role that somebody has when the answer leaves", async () => {
  const settings = { moduleId: "substack", name: "Letter" };
  await run("mastheadAddChannel", {
    ...{ ...settings, address: "https://daily.substack.com" },
  });
  const role = (role: string) =>
    run("mastheadSetMemberRole", { id: editor, role });
  await role("ADMIN");
  await api.permissions.grantPermission(
    ...([driveId, PEOPLE.stranger, "WRITE", admin] as const),
  );
  forgetRooms();
  expect((await ask({}, editor)).around!.warning).not.toBeNull();
  let isFirst = true;
  setSiteAddress(async () => {
    if (!isFirst) return null;
    isFirst = false;
    // What only admins see is being put together, and the role is gone.
    await role("AUTHOR");
    await ask({}, author);
    return null;
  });
  const answer = await ask({}, editor);
  expect(isFirst).toBe(false);
  expect(answer.me.role).toBe("AUTHOR");
  expect(answer.around!.warning).toBeNull();
});

describe("who has a post open", () => {
  const look = (postId: string | null, page: string) =>
    run("mastheadLookAt", { postId, page }, editor);
  const seen = async () => (await ask()).here.map(({ postId }) => postId);

  it("counts 10 pages of one person, those that spoke last", async () => {
    const [first, second] = [await newPost(), await newPost()];
    await look(first, "page 0");
    for (let page = 1; page < 10; page++) await look(second, `page ${page}`);
    expect((await seen()).sort()).toEqual([first, second].sort());
    await look(second, "page 10");
    expect(await seen()).toEqual([second]);
  });

  it("goes by the first 100 characters of a page's name", async () => {
    const [first, second] = [await newPost(), await newPost()];
    const name = "x".repeat(99);
    await look(first, `${name}a`);
    await look(second, `${name}b`);
    expect((await seen()).sort()).toEqual([first, second].sort());
    await look(null, `${name}b and more`);
    expect(await seen()).toEqual([first]);
    await look(second, `${name}a${"y".repeat(100_000)}`);
    expect(await seen()).toEqual([second]);
  });
});
