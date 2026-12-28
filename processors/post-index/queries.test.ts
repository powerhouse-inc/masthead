/** Edges of what the index is asked, and of when it looks again. */
import { afterEach, describe, expect, it } from "vitest";
import {
  duePosts,
  passedPosts,
  scheduledPosts,
  slotTaken,
  slugTaken,
} from "./queries.js";
import { Post } from "../../document-models/post/index.js";
import { nextLook } from "./rows.js";
import {
  apply,
  approval,
  createIndex,
  newPost,
  scheduled,
  written,
} from "./testing.js";

type Made = Awaited<ReturnType<typeof createIndex>>;
let made: Made | undefined;

async function start() {
  made = await createIndex();
  return made;
}

afterEach(async () => {
  await made?.processor.onDisconnect();
  await made?.db.destroy();
  made = undefined;
});

const SLOT = "2027-01-04T09:00:00.000Z";
const later = (minutes: number) =>
  new Date(Date.parse(SLOT) + minutes * 60_000).toISOString();

describe("the edges", () => {
  it("looks at a copy whose main place was skipped", () => {
    const post = newPost("post-1").state.global;
    const state = {
      ...post,
      status: "PUBLISHING" as const,
      publishingStartedAt: SLOT,
      destinations: [
        { channelId: "blog", role: "MAIN" as const, delayMinutes: 0 },
        { channelId: "devto", role: "COPY" as const, delayMinutes: 7 },
      ],
      deliveries: [
        { channelId: "blog", status: "SKIPPED" as const, at: later(1) },
        {
          channelId: "devto",
          status: "WAITING" as const,
          at: SLOT,
          approved: true,
        },
      ],
    };

    expect(nextLook(state as never)).toBe(later(7));
  });

  it("looks at a teaser whose article was taken off the blog, to end it", () => {
    const state = {
      ...newPost("post-1").state.global,
      ...{ status: "PUBLISHING", publishingStartedAt: SLOT },
      offBlogAt: later(2),
      destinations: [
        { channelId: "blog", role: "MAIN", delayMinutes: 0 },
        { channelId: "x", role: "TEASER", delayMinutes: 60 },
      ],
      deliveries: [
        { channelId: "blog", status: "SENT", url: "https://a.de", at: SLOT },
        { channelId: "x", status: "QUEUED", at: later(3), approved: true },
      ],
    };

    expect(nextLook(state as never)).toBe(later(3));
  });

  it("finds posts whose slot has passed without an approval, page by page", async () => {
    const index = await start();
    const { created, documents, processor, store } = index;
    for (let n = 0; n < 5; n++) {
      const id = `post-${n}`;
      const slot = scheduled(later(n === 4 ? 1 : 0));
      await index.add(apply(Post.reducer, newPost(id), slot));
      await processor.onOperations([created(id)]);
    }
    const draft = apply(Post.reducer, newPost("approved"), ...written());
    const steps = [...approval(draft), scheduled(SLOT)];
    await index.add(apply(Post.reducer, draft, ...steps));
    await index.add(newPost("without"));
    for (const id of ["approved", "without"]) {
      await processor.onOperations([created(id)]);
    }
    expect(documents.size).toBeGreaterThan(6);
    const found: string[] = [];
    let after: { scheduleAt: string; id: string } | undefined;
    for (;;) {
      const page = await passedPosts(store, SLOT, 3, after);
      if (page.length === 0) break;
      found.push(...page.map(({ id }) => id));
      const last = page[page.length - 1];
      after = { scheduleAt: last.schedule_at!, id: last.id };
    }
    expect(found).toEqual(["post-0", "post-1", "post-2", "post-3"]);
    await expect(passedPosts(store, "nonsense", 1)).rejects.toThrow("time");
  });

  it("throws at a time that is none", async () => {
    const { store } = await start();

    for (const ask of [
      () => slotTaken(store, "pub-1", "nonsense"),
      () => duePosts(store, "nonsense", 10),
      () => duePosts(store, SLOT, 10, { nextLookAt: "nonsense", id: "a" }),
      () => scheduledPosts(store, "pub-1", SLOT, new Date("nonsense")),
      () => scheduledPosts(store, "pub-1", "nonsense", SLOT),
    ]) {
      await expect((async () => ask())()).rejects.toThrow("isn't a time");
    }
  });

  it("cleans what it is asked with", async () => {
    const { store } = await start();

    await expect(slugTaken(store, "pub\u00001", "a\u0000b")).resolves.toBe(
      false,
    );
    await expect(slotTaken(store, "pub\u00001", SLOT, "\u0000")).resolves.toBe(
      false,
    );
    await expect(
      scheduledPosts(store, "a\u0000b", SLOT, later(1)),
    ).resolves.toEqual([]);
  });

  it("goes on after a given post with what is due", async () => {
    const index = await start();
    for (const [id, minute] of [
      ["post-b", 1],
      ["post-a", 1],
      ["post-c", 0],
      ["post-d", 2],
    ] as const) {
      await index.add(newPost(id));
      await index.change(id, ...written(id), scheduled(later(minute)));
      await index.change(id, ...approval(index.documents.get(id)!));
    }

    const all: string[] = [];
    let after: { nextLookAt: string; id: string } | undefined;
    for (let n = 0; n < 6; n++) {
      const row = (await duePosts(index.store, later(2), 1, after)).at(0);
      if (!row) break;
      all.push(row.id);
      after = { nextLookAt: row.next_look_at!, id: row.id };
    }

    expect(all).toEqual(["post-c", "post-a", "post-b", "post-d"]);
  });
});
