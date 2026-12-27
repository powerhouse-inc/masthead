/** What open pages see of the publisher and the blog, with the next question. */
import type { BaseSubgraph } from "@powerhousedao/reactor-api";
import { Post } from "../../../document-models/post/index.js";
import {
  withAnswer,
  type PageCopy,
  type RoomAnswer,
} from "../../../lib/page-copy.js";
import { createSites } from "../blog/sites.js";
import { afterChange } from "../room/news.js";
import { forgetRooms } from "../room/rooms.js";
import { PEOPLE, testDatabase } from "../testing.js";
import { connectRooms, disconnectRooms } from "./rooms.js";
import {
  createWorld,
  day,
  REFUSED,
  SENT,
  unclear,
  type World,
} from "./testing.js";

const { editor, author } = PEOPLE;
let world: World;
let x: string;
let copy: PageCopy | null;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  forgetRooms();
  connectRooms({ relationalDb: testDatabase } as unknown as BaseSubgraph);
  world = await createWorld();
  x = await world.channel("x");
  world.engine.accounts.set(x, "@ada");
  copy = null;
});
afterEach(() => {
  disconnectRooms();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** What an open page has once it has asked for what is new. */
async function page(id: string) {
  const since = copy?.mark;
  const args = { driveId: world.driveId, ...(since && { since }) };
  copy = withAnswer(
    copy,
    await world.api.run<RoomAnswer>("mastheadRoom", args, editor),
  );
  return copy.posts.get(id)!;
}

describe("where a post may be out", () => {
  it("is told while it is on its way, and once it is there", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    expect((await page(id)).mayBeOut).toEqual([]);
    // The clock goes on while somebody waits.
    const near = expect.stringMatching(/T09:00:0/) as string;
    const answer = Promise.withResolvers<typeof SENT>();
    world.engine.fate = () => answer.promise;
    world.clock("09:00");
    await world.publisher.look(id);
    await vi.waitFor(async () =>
      expect((await page(id)).mayBeOut).toEqual([
        { channelId: x, state: "SENDING", at: near, url: null },
      ]),
    );
    answer.resolve(SENT);
    await world.publisher.idle();
    expect((await page(id)).mayBeOut).toEqual([
      {
        ...{ channelId: x, state: "SENT", at: near },
        url: "https://social.example/1",
      },
    ]);
  });

  it("isn't told of what was refused", async () => {
    world.engine.fate = () => REFUSED;
    const id = await world.post({ to: [[x, "POST"]] });
    await world.at("09:00", id);
    expect((await page(id)).mayBeOut).toEqual([]);
  });

  it("stays with a draft, for whoever approves it, also in the next round", async () => {
    world.engine.fate = () => unclear(true);
    const id = await world.post({ to: [[x, "POST"]] });
    await world.at("09:00", id);
    await world.says(id, x, "SKIPPED");
    const maybe = [
      { channelId: x, state: "UNCLEAR", at: day("09:00"), url: null },
    ];
    expect(await page(id)).toMatchObject({
      ...{ state: { status: "DRAFT" }, mayBeOut: maybe },
    });
    // Sending it for a review clears what the post itself says of it.
    const who = { by: { id: author }, at: new Date().toISOString() };
    await world.api.write(id, Post.actions.submit(who));
    // As after every write through the door.
    afterChange(id);
    expect(await page(id)).toMatchObject({
      state: { status: "IN_REVIEW", returnReason: null },
      mayBeOut: maybe,
    });
    await world.approve(id);
    await world.schedule(id, day("09:10"));
    await world.at("09:10", id);
    expect(await page(id)).toMatchObject({
      ...{ state: { publishRound: 2 }, mayBeOut: maybe },
    });
  });

  it("changes without any change of the document", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = () => unclear(false);
    await world.at("09:00", id);
    const { revision } = await page(id);
    const row = await world.row(id, x);
    const result = JSON.stringify({ kind: "sent", at: day("09:00") });
    await world.ledger.change(row, { result, unsure: false });
    const after = await page(id);
    expect(after.revision).toBe(revision);
    expect(after.mayBeOut).toMatchObject([{ state: "SENT" }]);
  });

  it("isn't told of an article that was taken off the blog", async () => {
    const id = await world.post({ to: [["blog", "MAIN"]] });
    await world.at("09:00", id);
    expect((await page(id)).mayBeOut).toMatchObject([
      { channelId: "blog", state: "SENT" },
    ]);
    const { row, ledger } = world;
    await ledger.change(await row(id, "blog"), {
      ...{ off_at: day("09:05"), off_by: editor },
    });
    expect((await page(id)).mayBeOut).toEqual([]);
  });
});

it("a page sees what becomes of images from other servers", async () => {
  const url = "https://a.example/cat.png";
  world.showing.at = () => new Error("The server is down.");
  const id = await world.post({
    ...{ to: [["blog", "MAIN"]], body: `![cat](${url})` },
    ...{ isApproved: false, hasCopies: false, slotAt: null },
  });
  // Nobody has noted it yet, as after a crash: the first question does.
  expect((await page(id)).outside).toEqual([
    { url, state: "COPYING", why: null },
  ]);
  const [image] = await world.ledger.imagesOf(id);
  const problem = "There is nothing at this address.";
  await world.ledger.changeImage(image, { state: "failed", problem });
  expect((await page(id)).outside).toEqual([
    { url, state: "FAILED", why: problem },
  ]);
  world.showing.at = () => "the cat";
  await world.api.run(
    "mastheadCopyImage",
    { postId: id, address: url },
    editor,
  );
  expect((await page(id)).outside).toMatchObject([{ url, state: "COPYING" }]);
  await world.copier.copy(id);
  expect((await page(id)).outside).toEqual([
    { url, state: "COPIED", why: null },
  ]);
});

it("a page has the address of a site of one's own", async () => {
  const address = "https://blog.example.com/{slug}";
  const id = await world.post({ to: [[x, "POST"]] });
  await page(id);
  await createSites(testDatabase).save(world.publicationId, {
    ...{ address, refreshUrl: null },
  });
  await page(id);
  expect(copy!.around.blogAddress).toBe(address);
});
