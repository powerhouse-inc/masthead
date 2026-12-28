/**
 * What an earlier visit has left on the device, and what somebody can do with it
 * before the server answers: on the real API, with real signatures.
 */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { PEOPLE } from "../../../../subgraphs/masthead-api/testing.js";
import {
  createTestReactor,
  type TestReactor,
} from "../../../../subgraphs/masthead-api/testing-reactor.js";
import { forgetRooms } from "../../../../subgraphs/masthead-api/room/rooms.js";
import { createKeeping, tidyCopies } from "../../lib/live/kept-copy.js";
import { memoryShelf, type Shelf } from "../../lib/live/shelf.js";
import { seenIn, stepSeen } from "../../lib/revision.js";
import {
  BASE,
  deskOf,
  openPage,
  switchboardOn,
  type ApiPage,
  type TestSwitchboard,
} from "./on-api.js";
import { refusal, value } from "./world.js";

// Each has a reactor to wait for, also on a busy computer.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const DAY = 86_400_000;
const BLOG = { channelId: "blog", role: "MAIN", delayMinutes: 0 } as const;
const OFFLINE = {
  code: "OFFLINE",
  message: "You are offline, so nothing was changed.",
};

let reactor: TestReactor;
let switchboard: TestSwitchboard;
const pages: ApiPage[] = [];
beforeAll(async () => {
  reactor = await createTestReactor();
  switchboard = switchboardOn(reactor);
});
afterAll(async () => {
  for (const page of pages) page.close();
  await reactor.stop();
});

async function visit(
  shelf: Shelf,
  driveId: string,
  address: string,
  { isCut = false, later = 0 } = {},
): Promise<ApiPage> {
  const now = () => Date.now() + later;
  const page = await openPage({
    ...{ switchboard, driveId, isCut },
    desk: await deskOf(reactor, address),
    keeping: createKeeping({ shelf, address, driveId, base: BASE, now }),
  });
  pages.push(page);
  return page;
}
const isKept = (shelf: ReturnType<typeof memoryShelf>, text: string) =>
  vi.waitFor(() => expect(JSON.stringify(shelfText(shelf))).toContain(text), {
    timeout: 10_000,
    interval: 50,
  });
const shelfText = ({ entries }: ReturnType<typeof memoryShelf>) =>
  [...entries.values()].map((one) => {
    const { posts } = one as { posts?: Map<string, unknown> };
    return posts ? [...posts.values()] : one;
  });

/** Bo has a post in review, and closes the page. */
async function before() {
  const { driveId } = await reactor.create(PEOPLE.admin);
  for (const [id, name, role] of [
    [PEOPLE.author, "Bo", "AUTHOR"],
    [PEOPLE.editor, "Eli", "EDITOR"],
  ]) {
    const member = { driveId, id, name, role };
    await reactor.run("mastheadAddMember", member, PEOPLE.admin);
  }
  const shelf = memoryShelf();
  const bo = await visit(shelf, driveId, PEOPLE.author);
  const { postId, madeOn } = await value(
    bo.actions.createPost({
      ...{ title: "Gulls", status: "DRAFT", destinations: [BLOG] },
    }),
  );
  const text = { slug: "gulls", body: "The gulls are back." };
  await value(bo.actions.editPost(postId, text, madeOn));
  await value(bo.actions.submit(postId, seenIn(bo.post(postId).state)));
  await isKept(shelf, "IN_REVIEW");
  bo.close();
  const eli = await visit(memoryShelf(), driveId, PEOPLE.editor);
  return { shelf, driveId, postId, eli };
}

it("shows everything after a reload without a network, and changes nothing", async () => {
  const { shelf, driveId, postId, eli } = await before();
  const bo = await visit(shelf, driveId, PEOPLE.author, { isCut: true });
  await vi.waitFor(() => expect(bo.ready().online).toBe(false));
  expect(Math.abs(bo.ready().asOf! - Date.now())).toBeLessThan(60_000);
  const { state } = bo.post(postId);
  expect(state.body).toBe("The gulls are back.");
  const { actions } = bo;
  for (const act of [
    actions.editPost(postId, { body: "Mine." }, seenIn(state)),
    actions.withdraw(postId, stepSeen(state)),
    actions.comment(postId, "Hm."),
    actions.approve(bo.post(postId)),
    actions.createPost({ title: "T", status: "IDEA", destinations: [] }),
  ]) {
    expect(await refusal(act)).toEqual(OFFLINE);
  }
  // Meanwhile somebody approves it. Then the network is back.
  await value(eli.actions.approve(eli.post(postId)));
  const { posts } = bo.ready();
  bo.setOnline(true);
  await vi.waitFor(() => expect(bo.ready().asOf).toBeUndefined(), 20_000);
  expect(bo.ready().online).toBe(true);
  expect(bo.ready().posts).not.toBe(posts);
  expect(bo.post(postId).state.status).toBe("APPROVED");
  // What was on the screen before names what it was made from.
  const late = actions.editPost(postId, { body: "Mine." }, seenIn(state));
  expect(await refusal(late)).toMatchObject({ code: "CONFLICT" });
  expect(bo.post(postId).state.status).toBe("APPROVED");
});

it("begins with the old copy, and asks only for what is new", async () => {
  const { shelf, driveId, postId, eli } = await before();
  await value(eli.actions.comment(postId, "Nice."));
  const bo = await visit(shelf, driveId, PEOPLE.author);
  await vi.waitFor(() => expect(bo.ready().asOf).toBeUndefined());
  expect(bo.post(postId).state.comments).toHaveLength(1);
  const [first] = bo.requests.filter(({ body }) =>
    body.includes("mastheadRoom("),
  );
  const { variables } = JSON.parse(first.body) as { variables: object };
  expect(variables).toHaveProperty("since", expect.any(String));
});

it("goes on from a copy that is days old, whatever became of the post", async () => {
  const { shelf, driveId, postId, eli } = await before();
  const { state } = eli.post(postId);
  const words = { title: "Another title" };
  await value(eli.actions.editPost(postId, words, seenIn(state)));
  const seen = stepSeen(eli.post(postId).state);
  await value(eli.actions.archive(postId, seen));
  // The Switchboard has started anew meanwhile.
  forgetRooms();
  const later = 9 * DAY;
  const bo = await visit(shelf, driveId, PEOPLE.author, { isCut: true, later });
  expect(bo.post(postId).state).toMatchObject({
    ...{ title: "Gulls", status: "IN_REVIEW" },
  });
  bo.setOnline(true);
  await vi.waitFor(() => expect(bo.ready().asOf).toBeUndefined(), 20_000);
  expect(bo.post(postId).state).toMatchObject({
    ...{ title: "Another title", status: "ARCHIVED" },
  });
});

it("is gone after a month, and there is nothing to see without a network", async () => {
  const { shelf, driveId } = await before();
  const visiting = visit(shelf, driveId, PEOPLE.author, {
    ...{ isCut: true, later: 31 * DAY },
  });
  await expect(visiting).rejects.toThrow('"status":"failed"');
  expect(shelf.entries.size).toBe(0);
});

it("goes with somebody who is no member any more", async () => {
  const { shelf, driveId } = await before();
  const out = { driveId, id: PEOPLE.author };
  await reactor.run("mastheadRemoveMember", out, PEOPLE.admin);
  const bo = await visit(shelf, driveId, PEOPLE.author);
  // It is shown until the server says no, which takes a moment.
  await vi.waitFor(
    () => expect(bo.newsroom.snapshot().status).toBe("not-a-member"),
    20_000,
  );
  expect(shelf.entries.size).toBe(0);
});

it("is for nobody else who signs in on this device", async () => {
  const { shelf, driveId } = await before();
  const visiting = visit(shelf, driveId, PEOPLE.editor, { isCut: true });
  await expect(visiting).rejects.toThrow('"status":"failed"');
  await tidyCopies(shelf, PEOPLE.editor, Date.now());
  expect(shelf.entries.size).toBe(0);
});

it("works as before where the device keeps nothing", async () => {
  const { driveId, postId } = await before();
  const no = () => Promise.reject(new Error("QuotaExceededError"));
  const none: Shelf = { get: no, set: no, delete: no, keys: no };
  const bo = await visit(none, driveId, PEOPLE.author);
  expect(bo.ready().asOf).toBeUndefined();
  await value(bo.actions.comment(postId, "All is well."));
  // Nor does one that never answers hold anything up.
  const never = () => new Promise<never>(() => undefined);
  const stuck: Shelf = { get: never, set: never, delete: never, keys: never };
  const again = await visit(stuck, driveId, PEOPLE.author);
  await value(again.actions.comment(postId, "Still."));
});

it("is one for two tabs, which can both go on without a network", async () => {
  const { shelf, driveId, postId } = await before();
  const tabs = await Promise.all(
    [1, 2].map(() => visit(shelf, driveId, PEOPLE.author)),
  );
  await value(tabs[0].actions.comment(postId, "From the first."));
  await tabs[1].catchUp();
  await value(tabs[1].actions.comment(postId, "From the second."));
  await isKept(shelf, "From the second.");
  for (const tab of tabs) tab.close();
  const both = await Promise.all(
    [1, 2].map(() => visit(shelf, driveId, PEOPLE.author, { isCut: true })),
  );
  for (const tab of both) {
    expect(tab.post(postId).state.comments.length).toBeGreaterThan(0);
    tab.setOnline(true);
    await vi.waitFor(() => expect(tab.ready().asOf).toBeUndefined(), 20_000);
    expect(tab.post(postId).state.comments).toHaveLength(2);
  }
});
