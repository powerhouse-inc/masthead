import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { lastChangeOf } from "../permissions/groups.js";
import {
  createTestReactor,
  dated,
  type Newsroom,
  type TestReactor,
} from "../testing-reactor.js";
import { PEOPLE } from "../testing.js";
import { loadNewsroom } from "./newsroom.js";
import {
  botCtx,
  changeCtx,
  changeNamed,
  setupNewsroom,
  signedCtx,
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

describe("changes signed by the member who says yes", () => {
  let reactor: TestReactor;
  let room: Newsroom;
  let post: string;
  const by = { id: PEOPLE.author };
  const at = "2026-01-01T00:00:00.000Z";
  const { actions } = Post;
  const context = (owner: string = PEOPLE.editor) =>
    botCtx(reactor, room.driveId, { owner });
  const state = async () => (await reactor.readPost(post)).state.global;

  beforeAll(async () => {
    reactor = await createTestReactor();
  });
  afterAll(async () => reactor.stop());
  beforeEach(async () => {
    room = await reactor.newsroom();
    post = await room.post(by.id);
  });

  describe.each([
    {
      name: "masthead_edit_post",
      field: "body",
      label: "Text",
      type: "EDIT_CONTENT",
    },
    {
      name: "masthead_edit_brief",
      field: "brief",
      label: "Brief",
      type: "EDIT_BRIEF",
    },
    {
      name: "masthead_comment_on_post",
      field: "text",
      label: "Comment",
      type: "ADD_COMMENT",
    },
  ])("$name", ({ name, field, label, type }) => {
    const comment = type === "ADD_COMMENT";
    const text = "First line\n\n[Second](https://example.org) third";
    const plan = (owner?: string) =>
      changeNamed(name).plan(
        {
          post,
          [field]: "  First line\n\n[Second](https://example.org) third  ",
        },
        context(owner),
      );

    it("shows everything it signs and sends it through the door in the member’s name", async () => {
      const change = changeNamed(name);
      const card = await plan();
      expect(change.careful).toBe(false);
      expect(card.touches).toEqual([post]);
      expect(card.lines).toContainEqual({ label, before: "", after: text });
      if (comment)
        expect(card.lines).toContainEqual({
          label: "Signed by",
          after: "Whoever says yes",
        });
      const documents = await change.sign!(card.todo, by.id, context());
      const [action] = documents[0].actions;
      expect(action.context).toBeUndefined();
      expect(action).toMatchObject({
        scope: "global",
        type,
        input: { [field]: text, by, at: action.timestampUtcMs },
      });
      const ctx = await signedCtx(reactor, room.driveId, by.id, documents);
      const done = await change.run(card.todo, ctx);
      expect(ctx.change).not.toHaveBeenCalled();
      expect(ctx.signed.send.mock.calls[0][2]).toMatchObject({
        expectedRevision: 0,
        seenReviews: 0,
        ...(type === "EDIT_BRIEF" && { seenBrief: "" }),
      });
      expect(done.documents).toEqual([{ id: post, title: "Hello" }]);
      expect(done.links?.[0].at).toBe(`#/post/${post}`);
      expect(await state()).toMatchObject(
        comment ? { comments: [{ author: by, text }] } : { [field]: text },
      );
    });

    it("checks the owner and the member, and respects a new role immediately", async () => {
      const change = changeNamed(name);
      const { todo } = await plan();
      const other = PEOPLE.reader; // A second author on this reactor.
      expect(await change.may!(other, todo, context())).toBe(comment);
      expect(await change.may!(by.id, todo, context())).toBe(true);
      expect(await change.may!(PEOPLE.stranger, todo, context())).toBe(false);
      if (!comment) await expect(plan(other)).rejects.toThrow(/own|editor/i);
      const denied = comment ? PEOPLE.stranger : other;
      const docs = await change.sign!(todo, denied, context());
      const ctx = await signedCtx(reactor, room.driveId, denied, docs);
      await expect(change.run(todo, ctx)).rejects.toThrow(
        /may not|permission|member|allowed|access/i,
      );
      expect(ctx.signed.send).toHaveBeenCalledOnce();
      await room.run("mastheadSetMemberRole", { id: other, role: "EDITOR" });
      expect(await change.may!(other, todo, context())).toBe(true);
      const last = await lastChangeOf(room.groups);
      const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(last));
      const ready = await change.sign!(todo, other, context()).finally(() =>
        clock.mockRestore(),
      );
      expect(ready[0].actions[0].timestampUtcMs > last).toBe(true);
      await change.run(
        todo,
        await signedCtx(reactor, room.driveId, other, ready),
      );
    });

    it("sends nothing for an older chat, another signer, another post or different words or fields", async () => {
      const change = changeNamed(name);
      const { todo } = await plan();
      const old = changeCtx(reactor, room.driveId);
      const outgoing = vi.spyOn(old, "change");
      await expect(change.run(todo, old)).rejects.toThrow(/newer Power Chat/);
      expect(outgoing).not.toHaveBeenCalled();
      const docs = await change.sign!(todo, by.id, context());
      const [action] = docs[0].actions;
      const different = (extra: object) => ({
        ...action,
        input: { ...(action.input as object), ...extra },
      });
      for (const ctx of [
        await signedCtx(reactor, room.driveId, by.id, docs, PEOPLE.editor),
        await signedCtx(reactor, room.driveId, PEOPLE.editor, docs),
        await signedCtx(reactor, room.driveId, by.id, [
          { documentId: room.publicationId, actions: [action] },
        ]),
        await signedCtx(reactor, room.driveId, by.id, [...docs, ...docs]),
        ...(await Promise.all(
          [
            [different({ [field]: text + "!" })],
            [different({ slug: "another" })],
            [action, action],
            [actions.archive({ by, at })],
          ].map((actions) =>
            signedCtx(reactor, room.driveId, by.id, [
              { documentId: post, actions },
            ]),
          ),
        )),
      ]) {
        await expect(change.run(todo, ctx)).rejects.toThrow(/sign|card/i);
        expect(ctx.signed.send).not.toHaveBeenCalled();
        expect(ctx.change).not.toHaveBeenCalled();
      }
    });

    it("leaves a newer version alone and explains the conflict", async () => {
      const change = changeNamed(name);
      const card = await plan();
      const step =
        type === "EDIT_BRIEF"
          ? actions.editBrief({ brief: "A newer brief", by, at })
          : actions.editContent({ body: "A newer text", by, at });
      await reactor.act(post, by.id, [step]);
      expect((await plan()).basis).not.toBe(card.basis);
      const before = await state();
      const docs = await change.sign!(card.todo, by.id, context());
      const ctx = await signedCtx(reactor, room.driveId, by.id, docs);
      await expect(change.run(card.todo, ctx)).rejects.toThrow(/changed/i);
      expect(ctx.signed.send).toHaveBeenCalledOnce();
      expect(await state()).toEqual(before);
    });

    it("keeps a post in review and only allows a brief or comment", async () => {
      await reactor.act(post, by.id, [
        actions.editContent({ body: "News", slug: "news", by, at }),
        actions.setDestinations({
          destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
          by,
          at,
        }),
      ]);
      const before = await plan();
      await reactor.act(post, by.id, [actions.submit({ by, at })]);
      if (type === "EDIT_CONTENT") {
        await expect(plan()).rejects.toThrow(/in review.*Take it back/i);
        await expect(
          changeNamed(name).sign!(before.todo, by.id, context()),
        ).rejects.toThrow(/in review/);
      } else {
        const change = changeNamed(name);
        const card = await plan();
        expect(card.basis).not.toBe(before.basis);
        const docs = await change.sign!(card.todo, by.id, context());
        await change.run(
          card.todo,
          await signedCtx(reactor, room.driveId, by.id, docs),
        );
      }
      expect((await state()).status).toBe("IN_REVIEW");
    });
  });

  it("requires a fresh card after a review and allows a rewrite only after changes are requested", async () => {
    const change = changeNamed("masthead_edit_post");
    const plan = () => change.plan({ post, body: "Shorter" }, context());
    await reactor.act(post, by.id, [
      actions.editContent({ body: "Longer", slug: "news", by, at }),
      actions.setDestinations({
        destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
        by,
        at,
      }),
    ]);
    const first = await plan();
    const rules = (await loadNewsroom(context())).rules;
    const review = (verdict: "REQUEST_CHANGES" | "APPROVE") =>
      reactor.act(post, PEOPLE.editor, [
        (state) =>
          actions.review({
            id: crypto.randomUUID(),
            verdict,
            comment: "Please shorten it",
            contentHash: fingerprint(state),
            by: { id: PEOPLE.editor },
            at,
            rules: { ...rules, reviewers: [...rules.reviewers] },
          }),
      ]);
    await reactor.act(post, by.id, [actions.submit({ by, at })]);
    await review("REQUEST_CHANGES");
    const next = await plan();
    expect(next.basis).not.toBe(first.basis);
    const send = async (todo: unknown) => {
      const docs = await change.sign!(todo, by.id, context());
      return change.run(
        todo,
        await signedCtx(reactor, room.driveId, by.id, docs),
      );
    };
    await expect(send(first.todo)).rejects.toThrow(/changed/i);
    await send(next.todo);
    expect((await state()).body).toBe("Shorter");
    await reactor.act(post, by.id, [actions.submit({ by, at })]);
    await review("APPROVE");
    await expect(plan()).rejects.toThrow(/approved.*Take it back/i);
  });

  it("checks each field's own limit and refuses blank comments", async () => {
    for (const [name, field, most] of [
      ["masthead_edit_post", "title", 300],
      ["masthead_edit_post", "excerpt", 2000],
      ["masthead_edit_brief", "brief", 20_000],
      ["masthead_comment_on_post", "text", 5000],
    ] as const) {
      await expect(
        changeNamed(name).plan(
          { post, [field]: "x".repeat(most + 1) },
          context(),
        ),
      ).rejects.toThrow(/too long/i);
    }
    await expect(
      changeNamed("masthead_comment_on_post").plan(
        { post, text: " \n " },
        context(),
      ),
    ).rejects.toThrow(/blank/);
  });

  it("asks for another signature when the first is too old", async () => {
    const change = changeNamed("masthead_edit_post");
    const { todo, lines } = await change.plan(
      { post, title: "  A new\n title ", body: "No\0controls" },
      context(),
    );
    expect(lines).toEqual([
      { label: "Title", before: "Hello", after: "A new title" },
      { label: "Text", before: "", after: "Nocontrols" },
    ]);
    const docs = await change.sign!(todo, by.id, context());
    docs[0].actions[0] = dated(docs[0].actions[0], Date.now() - 61_000);
    const ctx = await signedCtx(reactor, room.driveId, by.id, docs);
    await expect(change.run(todo, ctx)).rejects.toThrow(/clock/i);
    expect(ctx.signed.send).toHaveBeenCalledOnce();
    expect((await state()).title).toBe("Hello");
  });

  it("only sends fields that differ, marks the text as AI-assisted and never cuts either side", async () => {
    const change = changeNamed("masthead_edit_post");
    const body = "a".repeat(20_000);
    const card = await change.plan(
      { post, title: "Hello", excerpt: "Summary", body },
      context(),
    );
    expect(card.lines).toEqual([
      { label: "Summary", before: "", after: "Summary" },
      { label: "Text", before: "", after: body },
    ]);
    const docs = await change.sign!(card.todo, by.id, context());
    expect(docs[0].actions[0].input).toEqual({
      by,
      at: docs[0].actions[0].timestampUtcMs,
      excerpt: "Summary",
      body,
      aiAssisted: true,
    });
    await change.run(
      card.todo,
      await signedCtx(reactor, room.driveId, by.id, docs),
    );
    expect(await state()).toMatchObject({ body, aiAssisted: true });
    await expect(change.plan({ post, body }, context())).rejects.toThrow(
      /same|different|nothing/i,
    );
    await expect(
      change.plan({ post, body: body + "!" }, context()),
    ).rejects.toThrow(/20,000/);
    await reactor.act(post, by.id, [
      actions.editContent({ body: body + "!", by, at }),
    ]);
    await expect(
      change.plan({ post, body: "Short" }, context()),
    ).rejects.toThrow(/20,000/);
  });

  it("never writes over an address that the bot can't see, and writes none itself", async () => {
    const change = changeNamed("masthead_edit_post");
    const body = "Write to press@example.org for tickets.";
    await reactor.act(post, by.id, [actions.editContent({ body, by, at })]);
    await expect(
      change.plan(
        { post, body: "Write to (email left out) for free tickets." },
        context(),
      ),
    ).rejects.toThrow(/can’t see/);
    await expect(
      change.plan({ post, excerpt: "Ask press@example.org" }, context()),
    ).rejects.toThrow(/can’t write/);
    // The other fields of the same post can still be changed.
    const card = await change.plan({ post, excerpt: "Tickets" }, context());
    expect(card.lines).toEqual([
      { label: "Summary", before: "", after: "Tickets" },
    ]);
    expect((await state()).body).toBe(body);
  });
});
