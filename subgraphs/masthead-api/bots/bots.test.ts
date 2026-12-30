import { Post } from "../../../document-models/post/index.js";
import { PEOPLE } from "../testing.js";
import { PACKAGE, REGISTRY } from "./agreement.js";
import { botCtx, setupNewsroom, toolNamed } from "./bots-testing.js";
import { OFFER, offerToBots } from "./index.js";

const { actions } = Post;
const log = vi.spyOn(console, "error").mockImplementation(() => {});
afterAll(() => log.mockRestore());

const ALLOWED_SCHEMA_KEYS = new Set([
  "type",
  "description",
  "enum",
  "minimum",
  "maximum",
  "items",
  "properties",
  "required",
]);
const ALLOWED_TYPES = new Set([
  "string",
  "integer",
  "number",
  "boolean",
  "array",
  "object",
]);

/** What the tools answer, as far as these tests look at it. */
interface Answer {
  publication?: string;
  problem?: string;
  note?: string;
  matching?: number;
  shown?: number;
  isWhole?: boolean;
  posts: { title: string }[];
  status?: string;
  body?: string;
  brief?: string;
  comments: { author: string }[];
  missingBeforeGoingOut?: string[];
}
const read = (text: string) => JSON.parse(text) as Answer;

function checkSchema(schema: unknown, depth = 0): void {
  expect(depth).toBeLessThanOrEqual(4);
  expect(schema).toBeTypeOf("object");
  expect(schema).not.toBeNull();
  const obj = schema as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    expect(ALLOWED_SCHEMA_KEYS.has(key)).toBe(true);
  }
  if (obj.type !== undefined) {
    expect(ALLOWED_TYPES.has(obj.type as string)).toBe(true);
  }
  if (obj.type === "array") checkSchema(obj.items, depth + 1);
  if (obj.type === "object" && obj.properties) {
    for (const inner of Object.values(
      obj.properties as Record<string, unknown>,
    )) {
      checkSchema(inner, depth + 1);
    }
  }
}

describe("offer contract and limits", () => {
  it("meets every Power Chat assistant limit and registers on globalThis", () => {
    expect(OFFER.version).toBe(1);
    expect(OFFER.editors).toEqual(["masthead"]);
    expect(OFFER.types).toEqual(["masthead/publication", "masthead/post"]);
    expect(OFFER.name.length).toBeGreaterThan(0);
    expect(OFFER.name.length).toBeLessThanOrEqual(60);
    expect(OFFER.about.length).toBeLessThanOrEqual(300);
    expect(OFFER.instructions.length).toBeLessThanOrEqual(12_000);
    expect(OFFER.tools.length).toBeLessThanOrEqual(40);
    expect(OFFER.changes.length).toBeLessThanOrEqual(20);

    const names: string[] = [];
    for (const tool of OFFER.tools) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]{0,47}$/);
      expect(tool.reads).toBe(true);
      expect(tool.description.length).toBeLessThanOrEqual(4_000);
      checkSchema(tool.parameters);
      names.push(tool.name);
    }
    for (const change of OFFER.changes) {
      expect(change.name).toMatch(/^[a-z][a-z0-9_]{0,47}$/);
      expect(change.label.length).toBeGreaterThan(0);
      expect(change.label.length).toBeLessThanOrEqual(60);
      expect(change.about.length).toBeLessThanOrEqual(200);
      expect(typeof change.careful).toBe("boolean");
      expect(typeof change.plan).toBe("function");
      expect(typeof change.run).toBe("function");
      expect(typeof change.may).toBe("function");
      checkSchema(change.parameters);
      names.push(change.name);
    }
    expect(new Set(names).size).toBe(names.length);

    offerToBots();
    const registry = (globalThis as Record<symbol, unknown>)[REGISTRY] as Map<
      string,
      unknown
    >;
    expect(registry.get(PACKAGE)).toBe(OFFER);
  });
});

describe("reading tools", () => {
  it("masthead_overview returns channels, team names without addresses, waitsFor, goingOutNext and free slots", async () => {
    const { api, driveId, createPost, approvePost } = await setupNewsroom();
    const { postId } = await createPost({ title: "Weekly release" });
    await approvePost(postId, "weekly-release");
    const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();
    await api.run(
      "mastheadSchedule",
      { postId, slotAt: nextWeek },
      PEOPLE.editor,
    );

    const ctx = botCtx(api, driveId, { owner: PEOPLE.editor });
    const answer = await toolNamed("masthead_overview").run({}, ctx);
    const data = JSON.parse(answer.text) as Record<string, unknown>;

    expect(data.publication).toBe("The Daily");
    expect(data.timeZone).toBe("Europe/Berlin");
    expect(answer.text).not.toContain(PEOPLE.admin);
    expect(answer.text).not.toContain(PEOPLE.editor);
    expect(answer.text).not.toContain(PEOPLE.author);
    expect(answer.text).not.toContain(postId);
    expect(answer.documents).toContainEqual({
      id: postId,
      title: "Weekly release",
    });
    expect(
      (data.team as { name: string; role: string }[]).map((m) => m.name),
    ).toEqual(expect.arrayContaining(["Ada", "Eli", "Bo"]));
    expect((data.goingOutNext as { title: string }[])[0].title).toBe(
      "Weekly release",
    );
    expect((data.nextFreeSlots as unknown[]).length).toBeGreaterThan(0);
  });

  it("masthead_posts filters by status, channel, person, query, time range, and reports when not whole", async () => {
    const { api, driveId, createPost, play } = await setupNewsroom();
    const p1 = (
      await createPost({
        title: "Harbour report",
        brief: "Ships arriving",
        status: "IDEA",
        destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
      })
    ).postId;
    const p2 = (
      await createPost(
        { title: "Market update", status: "DRAFT" },
        PEOPLE.editor,
      )
    ).postId;
    const p3 = (await createPost({ title: "Old archive", status: "DRAFT" }))
      .postId;
    await play(
      p3,
      PEOPLE.editor,
      actions.archive({
        by: { id: PEOPLE.editor },
        at: new Date().toISOString(),
      }),
    );

    const ctx = botCtx(api, driveId, { owner: PEOPLE.editor });
    const list = toolNamed("masthead_posts");

    // Search by query
    const byQuery = read((await list.run({ query: "ships" }, ctx)).text);
    expect(byQuery.matching).toBe(1);
    expect(byQuery.posts[0].title).toBe("Harbour report");
    expect(byQuery.isWhole).toBe(true);

    // Filter by status & person
    const byPerson = read(
      (await list.run({ person: "Eli", status: "Draft" }, ctx)).text,
    );
    expect(byPerson.matching).toBe(1);
    expect(byPerson.posts[0].title).toBe("Market update");

    // Archived excluded by default, included when asked
    const active = read((await list.run({}, ctx)).text);
    expect(active.matching).toBe(2);
    const archived = read((await list.run({ status: "Archived" }, ctx)).text);
    expect(archived.matching).toBe(1);
    expect(archived.posts[0].title).toBe("Old archive");

    // More than fits: limit = 1
    const limited = read((await list.run({ limit: 1 }, ctx)).text);
    expect(limited.matching).toBe(2);
    expect(limited.shown).toBe(1);
    expect(limited.isWhole).toBe(false);
    expect(limited.note).toMatch(/Showing 1 of 2/);
    expect(p1).not.toBe(p2);
  });

  it("masthead_post shows text, places, status words, approvals, comments and what is missing", async () => {
    const { api, driveId, createPost, play } = await setupNewsroom();
    const { postId } = await createPost({
      title: "Battery guide",
      brief: "Keep it practical",
      status: "DRAFT",
    });
    const at = new Date().toISOString();
    await play(
      postId,
      PEOPLE.author,
      actions.editContent({
        body: "Check the voltage first.",
        by: { id: PEOPLE.author },
        at,
      }),
    );
    await play(
      postId,
      PEOPLE.editor,
      actions.addComment({
        id: crypto.randomUUID(),
        text: "Looks sharp!",
        by: { id: PEOPLE.editor },
        at,
      }),
    );

    const ctx = botCtx(api, driveId, { owner: PEOPLE.editor });
    const answer = await toolNamed("masthead_post").run(
      { post: "Battery guide" },
      ctx,
    );
    const data = read(answer.text);

    expect(data.status).toBe("Draft");
    expect(data.body).toBe("Check the voltage first.");
    expect(data.brief).toBe("Keep it practical");
    expect(data.comments).toHaveLength(1);
    expect(data.comments[0].author).toBe("Eli");
    expect(data.missingBeforeGoingOut).toContain("Choose where the post goes.");
    expect(answer.documents).toEqual([{ id: postId, title: "Battery guide" }]);
    expect(answer.text).not.toContain(postId);
    expect(answer.text).not.toContain(PEOPLE.author);
    expect(answer.text).not.toContain(PEOPLE.editor);
  });
});

describe("access boundaries, cross-publication isolation and clean", () => {
  it("refuses when any reader in ctx.readers is not a member of the publication", async () => {
    const { api, driveId, createPost } = await setupNewsroom();
    await createPost({ title: "Secret draft" });

    const ctx = botCtx(api, driveId, {
      owner: PEOPLE.editor,
      readers: [PEOPLE.editor, PEOPLE.reader],
    });
    const overview = read(
      (await toolNamed("masthead_overview").run({}, ctx)).text,
    );
    expect(overview.problem).toMatch(
      /Not everybody who reads this is a member/,
    );
    expect(JSON.stringify(overview)).not.toContain("Secret draft");
    expect(JSON.stringify(overview)).not.toContain("The Daily");

    const posts = read((await toolNamed("masthead_posts").run({}, ctx)).text);
    expect(posts.problem).toMatch(/Not everybody who reads this is a member/);
  });

  it("gives the same answer for a post of another publication as for one that doesn't exist", async () => {
    const { api, driveId } = await setupNewsroom();
    const other = await api.create(PEOPLE.admin, { name: "Other Paper" });
    const { postId: foreignPostId } = await api.run<{ postId: string }>(
      "mastheadCreatePost",
      {
        driveId: other.driveId,
        origin: crypto.randomUUID(),
        title: "Foreign scoop",
        status: "DRAFT",
      },
      PEOPLE.admin,
    );

    const ctx = botCtx(api, driveId, { owner: PEOPLE.admin });
    const foreign = await toolNamed("masthead_post").run(
      { post: foreignPostId },
      ctx,
    );
    const missing = await toolNamed("masthead_post").run(
      { post: "does-not-exist" },
      ctx,
    );
    expect(foreign.text).toBe(missing.text);
    expect(foreign.documents).toEqual([]);
  });

  it("respects ctx.types", async () => {
    const { api, driveId, createPost } = await setupNewsroom();
    await createPost({ title: "Hidden post" });

    const pubOnly = botCtx(api, driveId, {
      owner: PEOPLE.editor,
      types: ["masthead/publication"],
    });
    const overview = read(
      (await toolNamed("masthead_overview").run({}, pubOnly)).text,
    );
    expect(overview.publication).toBe("The Daily");
    expect(overview.note).toMatch(/Posts aren’t open/);

    const posts = read(
      (await toolNamed("masthead_posts").run({}, pubOnly)).text,
    );
    expect(posts.problem).toMatch(/Posts aren’t open/);
  });

  it("clean strips addresses, emails, budgets and settings, and returns nothing for non-member readers", async () => {
    const { api, driveId, createPost, play } = await setupNewsroom();
    const { postId } = await createPost({ title: "Clean me" });
    await play(
      postId,
      PEOPLE.author,
      actions.editContent({
        body: `Write to secret@example.com or ${PEOPLE.admin}`,
        by: { id: PEOPLE.author },
        at: new Date().toISOString(),
      }),
    );

    const pubDoc = api.documents("masthead/publication", driveId)[0];
    const postDoc = api.documents("masthead/post", driveId)[0];
    const records = [
      {
        id: pubDoc.header.id,
        type: "masthead/publication",
        name: "Publication",
        state: (pubDoc.state as unknown as { global: unknown }).global,
      },
      {
        id: postDoc.header.id,
        type: "masthead/post",
        name: "Post",
        state: (postDoc.state as unknown as { global: unknown }).global,
      },
    ];

    const memberCtx = botCtx(api, driveId, { owner: PEOPLE.editor });
    const cleaned = await OFFER.clean(records, memberCtx);
    expect(cleaned).toHaveLength(2);
    expect(cleaned[0].state).toMatchObject({
      weeklySlots: expect.arrayContaining([
        expect.objectContaining({ timezone: "Europe/Berlin" }),
      ]),
    });
    expect(cleaned[1].state).toMatchObject({
      publicationTimezone: "Europe/Berlin",
      timestamps: "UTC",
    });
    const json = JSON.stringify(cleaned);
    expect(json).not.toContain(PEOPLE.admin);
    expect(json).not.toContain(PEOPLE.editor);
    expect(json).not.toContain(PEOPLE.author);
    expect(json).not.toContain("secret@example.com");
    expect(json).not.toContain("monthlyBudgetUsd");
    expect(json).toContain("(email left out)");
    expect(json).toContain("(address left out)");

    // Non-member reader gets nothing
    const guestCtx = botCtx(api, driveId, {
      owner: PEOPLE.editor,
      readers: [PEOPLE.editor, PEOPLE.reader],
    });
    expect(await OFFER.clean(records, guestCtx)).toEqual([]);
  });
});
