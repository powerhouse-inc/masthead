import { afterEach, describe, expect, it, vi } from "vitest";
import { Post } from "../../document-models/post/index.js";
import {
  duePosts,
  publicationOfDrive,
  scheduledPosts,
  slotTaken,
  slugTaken,
} from "./queries.js";
import { listen } from "../../subgraphs/masthead-api/room/news.js";
import {
  approval,
  AUTHOR,
  contentHashOf,
  KEY,
  createIndex,
  newPost,
  newPublication,
  RULES,
  scheduled,
  written,
} from "./testing.js";

let index: Awaited<ReturnType<typeof createIndex>> | undefined;

async function start(options?: Parameters<typeof createIndex>[0]) {
  index = await createIndex(options);
  return index;
}

afterEach(async () => {
  await index?.processor.onDisconnect();
  await index?.db.destroy();
  index = undefined;
});

const SLOT = "2027-01-04T09:00:00Z";
const SLOT_AS_STORED = "2027-01-04T09:00:00.000Z";
const later = (minutes: number) =>
  new Date(Date.parse(SLOT) + minutes * 60_000).toISOString();

async function approved(id: string, slot = SLOT, slug = "hello") {
  const { documents, change } = index!;
  await change(id, ...written(slug), scheduled(slot, "slot-1"));
  await change(id, ...approval(documents.get(id)!));
}

async function room() {
  const made = await start();
  await made.add(newPublication("pub-1", "drive-1"));
  return made;
}

/** What the rooms of the API hear while something runs. */
async function heardIn(task: () => Promise<unknown>) {
  const heard: unknown[] = [];
  const nothing = () => Promise.resolve();
  listen({
    ...{
      before: () => Promise.resolve(() => undefined),
      after: () => undefined,
      begun: nothing,
    },
    ...{ made: () => undefined, together: (_id, _ids, run) => run() },
    heard: (...what) => void heard.push(what),
  });
  await task();
  return heard;
}

const due = async (when: string, limit = 10) =>
  (await duePosts(index!.store, when, limit)).map(({ id }) => id);

describe("PostIndex", () => {
  it("tells the rooms of what is done past the API, whatever it does itself", async () => {
    const { processor } = await room();
    const operation = (type: string, scope: string, input: object = {}) =>
      ({
        operation: { index: 4, action: { type, scope, input } },
        context: { documentId: "post-1", scope, documentType: "masthead/post" },
      }) as never;
    const heard = await heardIn(() =>
      processor.onOperations([
        operation("ADD_COMMENT", "global"),
        operation("CREATE_DOCUMENT", "document"),
        operation("DELETE_DOCUMENT", "document", { documentId: "post-2" }),
      ]),
    );
    expect(heard).toEqual([
      ["post-1", 5],
      ["post-2", null],
    ]);
  });

  it("writes a row for a new publication and post", async () => {
    const { add, posts, store } = await room();

    await add(newPost("post-1"));

    expect(await posts()).toEqual([
      {
        id: "post-1",
        publication_id: "pub-1",
        drive_id: "drive-1",
        status: "DRAFT",
        schedule_at: null,
        slot_id: null,
        slug: null,
        title: "Hello",
        author_id: AUTHOR,
        content_revision: expect.any(Number) as number,
        has_open_deliveries: false,
        next_look_at: null,
        updated_at: expect.any(String) as string,
      },
    ]);
    expect(
      await store.selectFrom("publications").selectAll().execute(),
    ).toEqual([
      {
        id: "pub-1",
        drive_id: "drive-1",
        slug: "the-daily",
        name: "The Daily",
        updated_at: expect.any(String) as string,
      },
    ]);
    expect(await publicationOfDrive(store, "drive-1")).toBe("pub-1");
    expect(await publicationOfDrive(store, "drive-2")).toBeUndefined();
  });

  it("follows edits, the schedule and the approval", async () => {
    const { add, posts, store } = await room();
    await add(newPost("post-1"));

    await approved("post-1");

    expect(await posts()).toMatchObject([
      {
        status: "APPROVED",
        slug: "hello",
        schedule_at: SLOT_AS_STORED,
        slot_id: "slot-1",
        next_look_at: SLOT_AS_STORED,
      },
    ]);
    expect(await due(later(-1))).toEqual([]);
    expect(await due(later(0))).toEqual(["post-1"]);
    expect(await slotTaken(store, "pub-1", SLOT)).toBe(true);
    expect(await slotTaken(store, "pub-1", later(0))).toBe(true);
    expect(await slotTaken(store, "pub-1", later(1))).toBe(false);
    expect(await slotTaken(store, "pub-2", SLOT)).toBe(false);
    expect(await slotTaken(store, "pub-1", SLOT, "post-1")).toBe(false);
    expect(await slugTaken(store, "pub-1", "hello")).toBe(true);
    expect(await slugTaken(store, "pub-1", "other")).toBe(false);
    expect(await slugTaken(store, "pub-1", "hello", "post-1")).toBe(false);
  });

  it("isn't due while nobody has approved it", async () => {
    const { add, change } = await room();
    await add(newPost("post-1"));

    await change("post-1", ...written(), scheduled(SLOT));

    expect(await due(later(60))).toEqual([]);
  });

  it("frees the slot of an archived post", async () => {
    const { add, change, store } = await room();
    await add(newPost("post-1"));
    await change("post-1", scheduled(SLOT));

    await change(
      "post-1",
      Post.actions.archive({ by: { id: AUTHOR }, at: later(0) }),
    );

    expect(await slotTaken(store, "pub-1", SLOT)).toBe(false);
  });

  it("says when to look at a post that is going out", async () => {
    const { add, change, documents, posts } = await room();
    await add(newPost("post-1"));
    await approved("post-1");
    await change(
      "post-1",
      Post.actions.startPublishing({
        deliveries: [
          { channelId: "blog", status: "QUEUED" },
          { channelId: "mastodon", status: "WAITING" },
        ],
        contentHash: contentHashOf(documents.get("post-1")!),
        rules: RULES,
        at: later(1),
      }),
    );
    const next = async () => {
      const [row] = await posts();
      return [row.has_open_deliveries, row.next_look_at];
    };
    const record = (
      channelId: string,
      status: "SENDING" | "SENT" | "FAILED" | "UNCLEAR",
      minute: number,
      url?: string,
    ) =>
      change(
        "post-1",
        Post.actions.recordDelivery({
          channelId,
          status,
          url,
          attempts: 1,
          at: later(minute),
        }),
      );

    expect(await next()).toEqual([true, later(1)]);
    expect(await due(later(0))).toEqual([]);
    expect(await due(later(1))).toEqual(["post-1"]);

    // It may have gone out: somebody has to ask.
    await record("blog", "SENDING", 2);
    expect(await next()).toEqual([true, later(2)]);

    // The teaser waits for the link, and then its five minutes.
    await record("blog", "SENT", 3, "https://daily.example/hello");
    expect(await next()).toEqual([true, later(8)]);
    expect(await due(later(7))).toEqual([]);
    expect(await due(later(8))).toEqual(["post-1"]);

    // Now it is a person's turn.
    await record("mastodon", "FAILED", 9);
    expect(await next()).toEqual([false, null]);
  });

  it("looks again after a day at a teaser without its link", async () => {
    const { add, change, documents, posts } = await room();
    await add(newPost("post-1"));
    await approved("post-1");
    await change(
      "post-1",
      Post.actions.startPublishing({
        deliveries: [
          { channelId: "blog", status: "QUEUED" },
          { channelId: "mastodon", status: "WAITING" },
        ],
        contentHash: contentHashOf(documents.get("post-1")!),
        rules: RULES,
        at: later(1),
      }),
      Post.actions.recordDelivery({
        channelId: "blog",
        status: "UNCLEAR",
        attempts: 1,
        at: later(2),
      }),
    );

    expect((await posts())[0].next_look_at).toBe(later(2 + 24 * 60));
  });

  it("changes nothing when operations arrive again", async () => {
    const { add, created, linked, processor, posts, store } = await room();
    await add(newPost("post-1"));
    await approved("post-1");
    const rows = await posts();
    const publications = () =>
      store.selectFrom("publications").selectAll().execute();
    const before = await publications();

    const again = [
      created("pub-1"),
      created("post-1"),
      linked("drive-1", "post-1"),
    ];
    await processor.onOperations(again);
    await processor.onOperations(again);

    expect(await posts()).toEqual(rows);
    expect(await publications()).toEqual(before);
  });

  it("rebuilds the same rows from nothing", async () => {
    const { add, created, processor, posts } = await room();
    await add(newPost("post-1"));
    await approved("post-1");
    const rows = await posts();

    await processor.clear();
    expect(await posts()).toEqual([]);
    await processor.onOperations([created("pub-1"), created("post-1")]);

    expect(await posts()).toEqual(rows);
  });

  it("drops the row of a deleted document", async () => {
    const { add, close, gone, operation, processor, posts, store } =
      await room();
    await close("drive-1");
    await add(newPost("post-1"));
    await add(newPost("post-2"));
    const deletion = (id: string) =>
      operation(id, "DELETE_DOCUMENT", {
        scope: "document",
        input: { documentId: id },
      });

    const first = deletion("post-1");
    gone.add("post-1");
    await processor.onOperations([first, first]);
    expect((await posts()).map(({ id }) => id)).toEqual(["post-2"]);

    gone.add("pub-1");
    await processor.onOperations([deletion("pub-1")]);
    expect(await publicationOfDrive(store, "drive-1")).toBeUndefined();

    // Its drive takes the rest along.
    gone.add("drive-1");
    await processor.onOperations([deletion("drive-1")]);
    expect(await posts()).toEqual([]);
  });

  it("keeps a row that a deletion names which didn't happen", async () => {
    const { add, operation, processor, posts } = await room();
    await add(newPost("post-1"));

    await processor.onOperations([
      operation("stranger-1", "DELETE_DOCUMENT", {
        scope: "document",
        input: { documentId: "post-1" },
      }),
    ]);

    expect(await posts()).toHaveLength(1);
  });

  it("gives a post its row once it is in its drive", async () => {
    const { add, links, linked, operation, processor, posts, unlinked } =
      await room();
    await add(newPost("post-1"), { parent: null });
    expect(await posts()).toEqual([]);

    links.add("drive-1>post-1");
    await processor.onOperations([linked("drive-1", "post-1")]);
    expect(await posts()).toHaveLength(1);

    links.delete("drive-1>post-1");
    unlinked.add("drive-1>post-1");
    await processor.onOperations([
      operation("drive-1", "REMOVE_RELATIONSHIP", {
        scope: "document",
        input: { sourceId: "drive-1", targetId: "post-1" },
      }),
    ]);
    expect(await posts()).toEqual([]);
  });

  it("catches up once the permission tables are known", async () => {
    const {
      add,
      posts,
      introduceAll,
      links,
      documents,
      permissions,
      processor,
      created,
    } = await start({ isSignedIn: false });
    const post = newPost("post-1");
    documents.set("post-1", post);
    links.add("drive-1>post-1");
    await add(newPost("post-2", { driveId: "drive-9" }), { marked: false });
    expect(await posts()).toEqual([]);

    await processor.onOperations([created("post-1")]);
    // Marked long ago, though the processor couldn't look yet.
    await permissions.setDocumentProtection("post-1", true);
    await permissions.setDocumentOwner("post-1", KEY);
    await permissions.grantPermission("post-1", KEY, "READ", KEY);
    introduceAll();

    await vi.waitFor(async () =>
      expect((await posts()).map(({ id }) => id)).toEqual(["post-1"]),
    );
  });
});

describe("planted documents", () => {
  async function withRealPost() {
    const made = await room();
    await made.add(newPost("post-1"));
    await approved("post-1");
    return made;
  }

  /** An approved post with a slot and a slug, as a stranger can make one. */
  async function plant(
    id: string,
    options: { driveId: string; marked?: boolean; parent?: string | null },
    slot = "2027-01-01T00:00:00Z",
  ) {
    const { documents, add } = index!;
    let post = newPost(id, { driveId: options.driveId });
    for (const action of [...written("planted"), scheduled(slot)]) {
      post = Post.reducer(post, action);
    }
    for (const action of approval(post)) post = Post.reducer(post, action);
    documents.delete(id);
    await add(post, { marked: false, ...options });
  }

  it.each([
    [
      "naming our drive, without a place in it",
      { driveId: "drive-1", parent: null },
    ],
    [
      "naming our drive, hung under their own",
      { driveId: "drive-1", parent: "drive-9" },
    ],
    ["in their own drive", { driveId: "drive-9" }],
    ["smuggled into our drive", { driveId: "drive-1" }],
  ])("gives no row to one %s", async (_, options) => {
    const { posts, store } = await withRealPost();

    await plant("planted-1", options, SLOT);

    expect((await posts()).map(({ id }) => id)).toEqual(["post-1"]);
    expect(await slotTaken(store, "pub-1", SLOT, "post-1")).toBe(false);
    expect(await slugTaken(store, "pub-1", "planted")).toBe(false);
    expect(await due(later(0), 1)).toEqual(["post-1"]);
    expect(
      await scheduledPosts(store, "pub-1", "2027-01-01T00:00:00Z", later(1)),
    ).toHaveLength(1);
  });

  it("gives no row to a publication that claims our drive", async () => {
    const { add, store } = await room();

    await add(newPublication("pub-0", "drive-1", { slug: "theirs" }), {
      marked: false,
    });

    expect(await publicationOfDrive(store, "drive-1")).toBe("pub-1");
  });

  it("takes any state without stopping", async () => {
    const { add, posts, processor, created, documents, links } = await room();
    const junk = (global: object) => {
      const post = newPost("junk");
      Object.assign(post.state.global, global);
      return post;
    };
    for (const global of [
      { driveId: "a\u0000b" },
      { driveId: 7 },
      { title: "a\u0000b", slug: "x".repeat(100_000), schedule: 1 },
      { status: "PUBLISHING", deliveries: null, destinations: "x" },
    ]) {
      await add(junk(global), { marked: false, parent: null });
      documents.set("junk", junk(global));
      links.add("drive-1>junk");
      await processor.onOperations([created("junk")]);
    }
    expect(await posts()).toEqual([]);
  });

  it("isn't stopped by a link to what is no id", async () => {
    const { linked, processor, posts } = await room();

    await processor.onOperations([linked("drive-9", "a\u0000b")]);

    expect(await posts()).toEqual([]);
  });

  it("stores any title of a member's without stopping", async () => {
    const { add, change, posts } = await room();
    await add(newPost("post-1"));

    await change(
      "post-1",
      Post.actions.editContent({
        title: "a\u0000b",
        by: { id: AUTHOR },
        at: later(0),
      }),
    );

    expect((await posts())[0].title).toBe("ab");
  });
});

describe("the queries", () => {
  it("list a publication's schedule in order, within limits", async () => {
    const { add, change, store } = await room();
    for (const [id, minute] of [
      ["post-3", 30],
      ["post-1", 10],
      ["post-2", 20],
      ["post-4", 60],
    ] as const) {
      await add(newPost(id));
      await change(id, scheduled(later(minute)));
    }
    const list = async (from: string, to: string, limit?: number) =>
      (await scheduledPosts(store, "pub-1", from, to, limit)).map(
        ({ id }) => id,
      );

    expect(await list(SLOT, later(60))).toEqual(["post-1", "post-2", "post-3"]);
    expect(await list(later(20), later(61))).toEqual([
      "post-2",
      "post-3",
      "post-4",
    ]);
    expect(await list(SLOT, later(61), 2)).toEqual(["post-1", "post-2"]);
  });

  it("find 3 due posts among 5,000 fast", { timeout: 240_000 }, async () => {
    const { add, store, processor, documents, links, created, close } =
      await room();
    await add(newPost("post-0"));
    await approved("post-0");
    const template = documents.get("post-0")!;
    const batch = [];
    for (let n = 1; n < 5000; n++) {
      const id = `post-${n}`;
      const document = structuredClone({
        header: template.header,
        state: template.state,
      }) as unknown as ReturnType<typeof newPost>;
      document.header.id = id;
      // The rest wait for their slot, or have gone out.
      document.state.global.status = n % 2 ? "APPROVED" : "PUBLISHED";
      document.state.global.schedule = {
        slotAt: later(n < 3 ? -n : n),
        slotId: null,
      };
      documents.set(id, document);
      links.add(`drive-1>${id}`);
      await close(id);
      batch.push(created(id));
    }
    // post-2 is even, and so published: make it the third that is due.
    documents.get("post-2")!.state = structuredClone(template.state);
    await processor.onOperations(batch);

    const times: number[] = [];
    let found: string[] = [];
    for (let run = 0; run < 5; run++) {
      const from = performance.now();
      found = await due(later(0), 100);
      times.push(performance.now() - from);
    }
    times.sort((a, b) => a - b);
    console.info(`duePosts among 5,000: ${times[2].toFixed(1)} ms (median)`);

    expect(found).toHaveLength(3);
    const count = await store
      .selectFrom("posts")
      .select((eb) => eb.fn.countAll().as("rows"))
      .executeTakeFirst();
    // Postgres gives a count as text.
    expect(Number(count?.rows)).toBe(5000);
    expect(times[2]).toBeLessThan(100);
  });
});
