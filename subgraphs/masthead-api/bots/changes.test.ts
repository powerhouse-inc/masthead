import { PEOPLE } from "../testing.js";
import {
  botCtx,
  changeCtx,
  changeNamed,
  setupNewsroom,
} from "./bots-testing.js";

const log = vi.spyOn(console, "error").mockImplementation(() => {});
afterAll(() => log.mockRestore());

describe("masthead_add_post and masthead_add_posts", () => {
  it("plans, runs, and is idempotent when run twice with the same changeId", async () => {
    const { api, driveId } = await setupNewsroom();
    const change = changeNamed("masthead_add_post");
    expect(change.careful).toBe(false);

    const ctx = botCtx(api, driveId, { owner: PEOPLE.editor });
    const plan = await change.plan(
      {
        title: "Autumn roadmap",
        status: "Draft",
        brief: "Three things shipping in October",
        preset: "Everywhere",
        next_free_slot: true,
      },
      ctx,
    );
    expect(plan.touches).toEqual([driveId]);
    expect(plan.title).toContain("Autumn roadmap");
    expect(plan.lines.some((l) => l.label === "Places")).toBe(true);
    expect(plan.lines.some((l) => l.label === "Time")).toBe(true);

    const runCtx = changeCtx(api, driveId, {
      owner: PEOPLE.editor,
      changeId: "change-add-1",
    });
    const first = await change.run(plan.todo, runCtx);
    const second = await change.run(plan.todo, runCtx);
    expect(first.documents).toHaveLength(1);
    expect(second.documents).toEqual(first.documents);
    expect(api.documents("masthead/post", driveId)).toHaveLength(1);
  });

  it("adds a text that nobody has approved yet, and a button to the post", async () => {
    const { api, driveId, postState } = await setupNewsroom();
    const change = changeNamed("masthead_add_post");
    const text =
      `# The harbour\n\n${"It opens in spring. ".repeat(100)}`.trim();
    const plan = await change.plan(
      { title: "Harbour", status: "Idea", text },
      botCtx(api, driveId, { owner: PEOPLE.author }),
    );
    const shown = (label: string) =>
      plan.lines.find((line) => line.label === label)?.after;
    expect(shown("Status")).toBe("Draft");
    expect(shown("Text")).toContain("It opens in spring.");
    expect(shown("Text")).toContain("2,014 characters in all");
    expect(shown("Next step")).toContain("approves");

    const done = await change.run(
      plan.todo,
      changeCtx(api, driveId, { owner: PEOPLE.author }),
    );
    const [{ id }] = done.documents;
    expect(done.links).toEqual([
      { label: "Open in Masthead", at: `#/post/${id}` },
    ]);
    expect(postState(id)).toMatchObject({
      ...{ body: text, status: "DRAFT", aiAssisted: true, reviews: [] },
      author: { id: PEOPLE.author },
      approvedAt: null,
    });
  });

  it("adds several ideas on one card and is idempotent on repeat run", async () => {
    const { api, driveId } = await setupNewsroom();
    const change = changeNamed("masthead_add_posts");
    const ctx = botCtx(api, driveId, { owner: PEOPLE.editor });

    const plan = await change.plan(
      {
        posts: [
          { title: "Part one", status: "Idea", next_free_slot: true },
          { title: "Part two", status: "Idea", next_free_slot: true },
        ],
      },
      ctx,
    );
    expect(plan.lines).toHaveLength(2);
    expect(plan.touches).toEqual([driveId]);

    const runCtx = changeCtx(api, driveId, {
      owner: PEOPLE.editor,
      changeId: "change-batch-1",
    });
    const first = await change.run(plan.todo, runCtx);
    const second = await change.run(plan.todo, runCtx);
    expect(first.documents).toHaveLength(2);
    expect(second.documents).toEqual(first.documents);
    expect(api.documents("masthead/post", driveId)).toHaveLength(2);
  });

  it("enforces Masthead roles in plan and may (author can add without slot, not with slot)", async () => {
    const { api, driveId } = await setupNewsroom();
    const change = changeNamed("masthead_add_post");
    const authorCtx = botCtx(api, driveId, { owner: PEOPLE.author });

    // Author CAN plan without a slot
    const noSlot = await change.plan({ title: "Author idea" }, authorCtx);
    expect(await change.may!(PEOPLE.author, noSlot.todo, authorCtx)).toBe(true);
    expect(await change.may!(PEOPLE.reader, noSlot.todo, authorCtx)).toBe(
      false,
    );

    // Author CANNOT plan with a slot
    await expect(
      change.plan({ title: "Scheduled idea", next_free_slot: true }, authorCtx),
    ).rejects.toThrow(/Only an editor or admin/);

    // Editor plans with a slot; may() refuses author and allows editor
    const editorCtx = botCtx(api, driveId, { owner: PEOPLE.editor });
    const withSlot = await change.plan(
      { title: "Scheduled idea", next_free_slot: true },
      editorCtx,
    );
    expect(await change.may!(PEOPLE.author, withSlot.todo, editorCtx)).toBe(
      false,
    );
    expect(await change.may!(PEOPLE.editor, withSlot.todo, editorCtx)).toBe(
      true,
    );
    expect(await change.may!(PEOPLE.admin, withSlot.todo, editorCtx)).toBe(
      true,
    );
  });
});

describe("scheduling, moving, unscheduling and swapping posts", () => {
  it("schedules and moves an approved post with careful: true and a plain warning, idempotently", async () => {
    const { api, driveId, createPost, approvePost, postState } =
      await setupNewsroom();
    const { postId } = await createPost({ title: "Approved launch" });
    await approvePost(postId, "approved-launch");

    const later = new Date(Date.now() + 14 * 24 * 60 * 60_000).toISOString();
    await api.run("mastheadSchedule", { postId, slotAt: later }, PEOPLE.editor);

    const schedule = changeNamed("masthead_schedule_post");
    expect(schedule.careful).toBe(true);

    // Move earlier using next_free_slot
    const ctx = botCtx(api, driveId, { owner: PEOPLE.editor });
    const plan = await schedule.plan(
      { post: "Approved launch", next_free_slot: true },
      ctx,
    );
    expect(plan.touches).toEqual([postId]);
    expect(
      plan.lines.some(
        (l) =>
          l.label === "What happens" &&
          l.after.includes("approved and stays approved") &&
          l.after.includes("sooner than agreed"),
      ),
    ).toBe(true);

    const runCtx = changeCtx(api, driveId, {
      owner: PEOPLE.editor,
      changeId: "sched-1",
    });
    const first = await schedule.run(plan.todo, runCtx);
    const second = await schedule.run(plan.todo, runCtx);
    expect(first.documents).toEqual([{ id: postId, title: "Approved launch" }]);
    expect(second.documents).toEqual(first.documents);
    expect(postState(postId).status).toBe("APPROVED");
    expect(postState(postId).schedule?.slotAt).not.toBe(later);

    // Re-planning the same slot after the move refuses because it already has that time
    const freshCtx = botCtx(api, driveId, { owner: PEOPLE.editor });
    await expect(
      schedule.plan(
        { post: "Approved launch", next_free_slot: true },
        freshCtx,
      ),
    ).rejects.toThrow(/already has that time/);

    // Re-planning for a later day produces a different basis
    const evenLater = new Date(Date.now() + 21 * 24 * 60 * 60_000)
      .toISOString()
      .slice(0, 10);
    const nextPlan = await schedule.plan(
      { post: "Approved launch", day: evenLater, time: "10:00" },
      freshCtx,
    );
    expect(nextPlan.basis).not.toBe(plan.basis);
  });

  it("unschedules an approved post with a plain warning, idempotently", async () => {
    const { api, driveId, createPost, approvePost, postState } =
      await setupNewsroom();
    const { postId } = await createPost({ title: "Hold this" });
    await approvePost(postId, "hold-this");
    const future = new Date(Date.now() + 10 * 24 * 60 * 60_000).toISOString();
    await api.run(
      "mastheadSchedule",
      { postId, slotAt: future },
      PEOPLE.editor,
    );

    const unschedule = changeNamed("masthead_unschedule_post");
    expect(unschedule.careful).toBe(true);

    const ctx = botCtx(api, driveId, { owner: PEOPLE.editor });
    const plan = await unschedule.plan({ post: "Hold this" }, ctx);
    expect(plan.touches).toEqual([postId]);
    expect(
      plan.lines.some(
        (l) => l.label === "What happens" && l.after.includes("stays approved"),
      ),
    ).toBe(true);

    const runCtx = changeCtx(api, driveId, {
      owner: PEOPLE.editor,
      changeId: "unsched-1",
    });
    await unschedule.run(plan.todo, runCtx);
    await unschedule.run(plan.todo, runCtx);
    expect(postState(postId).schedule).toBeNull();
    expect(postState(postId).status).toBe("APPROVED");
  });

  it("swaps two posts' times and does not swap them back on repeat run", async () => {
    const { api, driveId, createPost, postState } = await setupNewsroom();
    const { postId: a } = await createPost({ title: "First post" });
    const { postId: b } = await createPost({ title: "Second post" });
    const t1 = new Date(Date.now() + 5 * 24 * 60 * 60_000).toISOString();
    const t2 = new Date(Date.now() + 12 * 24 * 60 * 60_000).toISOString();
    await api.run("mastheadSchedule", { postId: a, slotAt: t1 }, PEOPLE.editor);
    await api.run("mastheadSchedule", { postId: b, slotAt: t2 }, PEOPLE.editor);

    const swap = changeNamed("masthead_swap_slots");
    expect(swap.careful).toBe(true);

    const ctx = botCtx(api, driveId, { owner: PEOPLE.editor });
    const plan = await swap.plan(
      { first_post: "First post", second_post: "Second post" },
      ctx,
    );
    expect(plan.touches).toEqual([a, b]);

    const runCtx = changeCtx(api, driveId, {
      owner: PEOPLE.editor,
      changeId: "swap-1",
    });
    await swap.run(plan.todo, runCtx);
    expect(postState(a).schedule?.slotAt).toBe(t2);
    expect(postState(b).schedule?.slotAt).toBe(t1);

    // Running again with the same todo (and seen times) must NOT swap back
    await swap.run(plan.todo, runCtx);
    expect(postState(a).schedule?.slotAt).toBe(t2);
    expect(postState(b).schedule?.slotAt).toBe(t1);
  });

  it("refuses scheduling changes for an author and for posts of another publication", async () => {
    const { api, driveId, createPost } = await setupNewsroom();
    await createPost({ title: "Draft one" });
    const schedule = changeNamed("masthead_schedule_post");

    const authorCtx = botCtx(api, driveId, { owner: PEOPLE.author });
    await expect(
      schedule.plan({ post: "Draft one", next_free_slot: true }, authorCtx),
    ).rejects.toThrow(/Only an editor or admin/);
    expect(await schedule.may!(PEOPLE.author, {}, authorCtx)).toBe(false);

    // Foreign post gives same refusal as nonexistent post
    const other = await api.create(PEOPLE.admin, { name: "Other Paper" });
    const { postId: foreignId } = await api.run<{ postId: string }>(
      "mastheadCreatePost",
      {
        driveId: other.driveId,
        origin: crypto.randomUUID(),
        title: "Foreign post",
        status: "DRAFT",
      },
      PEOPLE.admin,
    );
    const adminCtx = botCtx(api, driveId, { owner: PEOPLE.admin });
    const foreignErr = await schedule
      .plan({ post: foreignId, next_free_slot: true }, adminCtx)
      .catch((e: Error) => e.message);
    const missingErr = await schedule
      .plan({ post: "nope", next_free_slot: true }, adminCtx)
      .catch((e: Error) => e.message);
    expect(foreignErr).toBe(missingErr);
  });
});
