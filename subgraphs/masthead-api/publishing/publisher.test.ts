import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import { destinationFingerprint } from "../../../document-models/post/fingerprint.js";
import { PEOPLE } from "../testing.js";
import { createPublisher } from "./publisher.js";
import { createWorld, day, NOT_SENT, REFUSED, type World } from "./testing.js";

let world: World;
let x: string;
let hook: string;
const log = vi.spyOn(console, "error");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  log.mockImplementation(() => {});
  world = await createWorld();
  x = await world.channel("x");
  hook = await world.channel("webhook");
});
afterEach(() => {
  vi.useRealTimers();
  log.mockReset();
});

const by = { id: PEOPLE.editor };
const actions = Post.actions;

describe("one look at a post", () => {
  it("sends nothing before its time, and says when to look again", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    expect(await world.at("08:59", id)).toBe(Date.parse(day("09:00")));
    expect(world.stateOf(id).status).toBe("APPROVED");
    expect(world.engine.tries).toEqual([]);
  });

  it("sends an approved post at its time, once, and ends it", async () => {
    const id = await world.post({ to: [[x, "POST"]], body: "Hello" });
    await world.at("09:00", id);
    expect(world.stateOf(id)).toMatchObject({
      status: "PUBLISHED",
      deliveries: [
        {
          ...{ channelId: x, status: "SENT", attempts: 1, error: null },
          url: "https://social.example/1",
        },
      ],
    });
    for (const later of [1, 60, 600]) await world.at(later, id);
    expect(world.engine.tries).toHaveLength(1);
    expect(world.engine.tries[0].input).toMatchObject({ text: "Hello" });
    expect(world.engine.tries[0].input).not.toHaveProperty("repeat");
    expect(await world.unfinished()).not.toContain(id);
  });

  it("is done by one, however many ask at the same time", async () => {
    const id = await world.post({
      to: [
        [x, "POST"],
        [hook, "POST"],
      ],
    });
    world.clock("09:00");
    await Promise.all(
      Array.from({ length: 5 }, () => world.publisher.look(id)),
    );
    await world.publisher.idle();
    expect(world.engine.arrived).toHaveLength(2);
  });

  it("still sends up to two hours late, and not after that", async () => {
    const late = await world.post({ to: [[x, "POST"]] });
    const missed = await world.post({ to: [[x, "POST"]] });
    await world.at("11:00", late);
    expect(world.stateOf(late).status).toBe("PUBLISHED");
    vi.setSystemTime(Date.now() + 1);
    await world.publisher.look(missed);
    expect(world.stateOf(missed)).toMatchObject({
      ...{ status: "APPROVED", schedule: null, missedReason: "TOO_LATE" },
      missedAt: day("09:00"),
    });
    expect(world.engine.arrived).toHaveLength(1);
  });

  it("misses a post that isn't approved by then", async () => {
    const id = await world.post({ to: [[x, "POST"]], isApproved: false });
    await world.at("09:00", id);
    expect(world.stateOf(id)).toMatchObject({
      ...{ status: "IN_REVIEW", missedReason: "NOT_APPROVED", schedule: null },
    });
  });

  it("misses a post that was approved after its slot", async () => {
    const id = await world.post({ to: [[x, "POST"]], isApproved: false });
    world.clock("09:01");
    await world.approve(id);
    expect(world.stateOf(id).status).toBe("APPROVED");
    await world.publisher.look(id);
    expect(world.stateOf(id).missedReason).toBe("NOT_APPROVED");
    expect(world.engine.tries).toEqual([]);
  });

  it("holds a post back whose history was changed, and doesn't try again by itself", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.history.mockResolvedValue({ ok: false, reason: "Changed." });
    await world.at("09:00", id);
    await world.at("09:01", id);
    expect(world.history).toHaveBeenCalledTimes(1);
    expect(await world.ledger.heldIn(world.publicationId)).toEqual([
      expect.objectContaining({ post_id: id, reason: "Changed." }),
    ]);
    expect(world.stateOf(id).status).toBe("APPROVED");
    // Said once in the log, too.
    const said = log.mock.calls.filter(([line]) => String(line).includes(id));
    expect(said).toHaveLength(1);
    // Until a person gives it another time.
    await world.schedule(id, day("09:02"));
    await world.at("09:02", id);
    await world.at("09:03", id);
    expect(world.history).toHaveBeenCalledTimes(2);
    world.history.mockResolvedValue({ ok: true });
    await world.schedule(id, day("09:05"));
    await world.at("09:05", id);
    expect(world.stateOf(id).status).toBe("PUBLISHED");
    expect(await world.ledger.held(id)).toBeUndefined();
  });

  describe("whose history takes long to check", () => {
    const slow = () => {
      // So long a look waits, and no longer.
      world.publisher = createPublisher(world.parts, () => true, 20);
      const answer = Promise.withResolvers<{ ok: true }>();
      world.history.mockReturnValueOnce(answer.promise);
      return () => answer.resolve({ ok: true });
    };

    it("holds up no other post, and nobody who works on the publication", async () => {
      const id = await world.post({ to: [[x, "POST"]] });
      const other = await world.post({ to: [[hook, "POST"]] });
      const isRead = slow();
      world.clock("09:00");
      // The look itself ends, so the others in the line get their turn.
      await world.publisher.look(id);
      expect(world.history).toHaveBeenCalledTimes(1);
      const { driveId } = world;
      const change = { driveId, tagline: "Every day" };
      await world.api.run("mastheadUpdateSettings", change, PEOPLE.admin);
      await world.publisher.look(other);
      await vi.waitFor(() =>
        expect(world.engine.arrived.map((one) => one.channelId)).toEqual([
          hook,
        ]),
      );
      // Nobody asks twice at the same time.
      await world.publisher.look(id);
      const calls = world.history.mock.calls.filter(([asked]) => asked === id);
      expect(calls).toHaveLength(1);
      isRead();
      await world.publisher.idle();
      expect(world.deliveryOf(id, x).status).toBe("SENT");
    });

    it("is asked again if the post has changed meanwhile", async () => {
      const id = await world.post({ to: [[x, "POST"]] });
      const isRead = slow();
      world.clock("09:00");
      await world.publisher.look(id);
      const comment = { id: crypto.randomUUID(), text: "Wait" };
      const who = { by: { id: PEOPLE.editor }, at: new Date().toISOString() };
      await world.api.write(
        id,
        Post.actions.addComment({ ...comment, ...who }),
      );
      // What was true of the post before says nothing of it now.
      world.history.mockResolvedValue({ ok: false, reason: "Changed." });
      isRead();
      await world.publisher.idle();
      expect(world.history).toHaveBeenCalledTimes(2);
      expect(world.engine.tries).toEqual([]);
      expect((await world.ledger.held(id))?.reason).toBe("Changed.");
    });
  });

  describe("whose history is never read to the end", () => {
    const never = () => {
      world.publisher = createPublisher(world.parts, () => true, 5, 20);
      world.history.mockImplementation(() => new Promise(() => {}));
    };
    const look = async (time: string, id: string) => {
      world.clock(time);
      await world.publisher.look(id);
      await world.publisher.idle();
    };

    it("is asked again, told to admins after a while, and goes out", async () => {
      const id = await world.post({ to: [[x, "POST"]] });
      never();
      await look("09:00", id);
      expect(await world.ledger.held(id)).toBeUndefined();
      await look("09:06", id);
      expect(world.history.mock.calls.length).toBeGreaterThan(1);
      expect(await world.ledger.held(id)).toMatchObject({
        ...{
          passes: true,
          reason: expect.stringMatching(/couldn't read/) as string,
        },
      });
      world.history.mockResolvedValue({ ok: true });
      await look("09:07", id);
      expect(world.stateOf(id).status).toBe("PUBLISHED");
      expect(await world.ledger.held(id)).toBeUndefined();
    });

    it("is told although others change the publication all the time", async () => {
      const id = await world.post({ to: [[x, "POST"]] });
      never();
      let count = 0;
      world.history.mockImplementation(async () => {
        const { driveId } = world;
        const change = { driveId, tagline: `Day ${++count}` };
        await world.api.run("mastheadUpdateSettings", change, PEOPLE.admin);
        return new Promise(() => {});
      });
      await look("09:06", id);
      expect((await world.ledger.held(id))?.reason).toMatch(/couldn't read/);
      expect(count).toBeLessThan(3);
    });

    it("ends a place with a changed text two hours after it was due", async () => {
      world.engine.fate = () => REFUSED;
      const id = await world.post({ to: [[x, "POST"]] });
      await world.at("09:00", id);
      const who = (person: string) => ({
        ...{ by: { id: person }, at: new Date().toISOString() },
      });
      const text = { channelId: x, text: "Shorter." };
      await world.api.write(
        id,
        actions.reopenDestination({ ...text, ...who(PEOPLE.author) }),
      );
      await world.api.write(
        id,
        actions.reviewDestination({
          ...{ channelId: x, verdict: "APPROVE", rules: world.rulesNow() },
          contentHash: destinationFingerprint(world.stateOf(id), x),
          ...who(PEOPLE.editor),
        }),
      );
      never();
      const { length } = world.engine.tries;
      await look("09:05", id);
      expect(world.deliveryOf(id, x)).toMatchObject({
        ...{
          status: "QUEUED",
          error: expect.stringMatching(/couldn't read/) as string,
        },
      });
      await look("11:10", id);
      expect(world.deliveryOf(id, x).status).toBe("FAILED");
      expect(world.engine.tries).toHaveLength(length);
    });
  });

  describe("whose history can't be read just now", () => {
    const later = "The Switchboard couldn't read all of this post.";
    beforeEach(() => {
      world.history.mockResolvedValue({ ok: false, later });
    });

    it("is asked for again soon, and goes out then", async () => {
      const id = await world.post({ to: [[x, "POST"]] });
      const next = await world.at("09:00", id);
      expect(next).toBeLessThanOrEqual(Date.now() + 15_000);
      expect(world.stateOf(id).status).toBe("APPROVED");
      expect(await world.ledger.held(id)).toBeUndefined();
      world.history.mockResolvedValue({ ok: true });
      await world.at("09:01", id);
      expect(world.stateOf(id).status).toBe("PUBLISHED");
    });

    it("is told to admins after a while, and still goes out", async () => {
      const id = await world.post({ to: [[x, "POST"]] });
      await world.at("09:06", id);
      expect(await world.ledger.held(id)).toMatchObject({
        ...{ reason: later, passes: true },
      });
      world.history.mockResolvedValue({ ok: true });
      await world.at("10:59", id);
      expect(world.stateOf(id).status).toBe("PUBLISHED");
      expect(await world.ledger.held(id)).toBeUndefined();
    });

    it("is missed after two hours, as every post", async () => {
      const id = await world.post({ to: [[x, "POST"]] });
      await world.at("10:59", id);
      expect(world.stateOf(id).status).toBe("APPROVED");
      await world.at("11:01", id);
      expect(world.stateOf(id).missedReason).toBe("TOO_LATE");
      expect(await world.ledger.held(id)).toBeUndefined();
      expect(world.engine.tries).toEqual([]);
    });
  });

  it("sends a post back to review if the rules got stricter", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    const { setReviewRules } = Publication.actions;
    await world.api.write(
      world.publicationId,
      setReviewRules({ requiredApprovals: 2, allowSelfApproval: false }),
    );
    await world.at("09:00", id);
    expect(world.stateOf(id)).toMatchObject({
      ...{ status: "IN_REVIEW", missedReason: "NOT_APPROVED" },
      returnReason: expect.stringMatching(/1 more person has/) as string,
    });
  });

  it("sends a post back to review whose approver may not review any more", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    const { setMemberRole } = Publication.actions;
    await world.api.write(
      world.publicationId,
      setMemberRole({ id: PEOPLE.editor, role: "AUTHOR" }),
    );
    await world.at("09:00", id);
    expect(world.stateOf(id).status).toBe("IN_REVIEW");
    expect(world.engine.tries).toEqual([]);
  });

  it("sends a post back that can't go out as it is, and says why", async () => {
    // Past the door, which would have refused it.
    const id = await world.post({ to: [[x, "POST"]], body: "a".repeat(999) });
    await world.at("09:00", id);
    expect(world.stateOf(id)).toMatchObject({
      status: "IN_REVIEW",
      returnReason: expect.stringMatching(/^My x: .*Shorten it/) as string,
    });
    const main = await world.post({ to: [["blog", "MAIN"]] });
    vi.mocked(world.parts.addressTakenBy).mockResolvedValue("other");
    await world.at("09:01", main);
    expect(world.stateOf(main).returnReason).toMatch(/has this address/);
    expect(world.blog.asked).toEqual([]);
  });

  it("goes out without an address, or with another post's, unless it goes to the blog", async () => {
    const title = "ニュース";
    const id = await world.post({
      ...{ to: [[hook, "MAIN"]], title, slug: undefined },
    });
    expect(world.stateOf(id).slug).toBeFalsy();
    await world.at("09:00", id);
    expect(world.deliveryOf(id, hook).status).toBe("SENT");
    vi.mocked(world.parts.addressTakenBy).mockResolvedValue("other");
    const other = await world.post({ to: [[hook, "MAIN"]] });
    await world.at("09:01", other);
    expect(world.deliveryOf(other, hook).status).toBe("SENT");
    // The blog can't do without.
    const blog = await world.post({
      ...{ to: [["blog", "MAIN"]], title, slug: undefined },
      slotAt: day("09:02"),
    });
    await world.at("09:02", blog);
    expect(world.stateOf(blog).returnReason).toMatch(
      /Give the post an address/,
    );
  });

  it("isn't published while others can change the publication, and is afterwards", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    await world.api.doors
      .protect(PEOPLE.admin, world.driveId, false)
      .catch(() =>
        world.api.permissions.setDocumentProtection(world.driveId, false),
      );
    await world.at("09:00", id);
    expect(world.engine.tries).toEqual([]);
    expect((await world.ledger.held(id))?.reason).toMatch(
      /Others than Masthead/,
    );
    await world.api.permissions.setDocumentProtection(world.driveId, true);
    await world.at("09:10", id);
    expect(world.stateOf(id).status).toBe("PUBLISHED");
    expect(await world.ledger.held(id)).toBeUndefined();
  });

  it("starts a post although one of its channels can't go, and says why there", async () => {
    const off = await world.channel("bluesky");
    const gone = await world.channel("mastodon");
    const id = await world.post({
      to: [
        [off, "POST"],
        [gone, "POST"],
        [hook, "POST"],
        [x, "POST"],
      ],
    });
    await world.enable(off, false);
    await world.connect(hook, undefined, "NEEDS_RECONNECT");
    const { removeChannel } = Publication.actions;
    await world.api.write(world.publicationId, removeChannel({ id: gone }));
    await world.at("09:00", id);
    for (const [channelId, why] of [
      [off, /My bluesky is switched off\. Nothing was posted/],
      [gone, /doesn't exist any more/],
      [hook, /My webhook is not connected\. Nothing was posted/],
    ] as const) {
      expect(world.deliveryOf(id, channelId)).toMatchObject({
        ...{ status: "FAILED", attempts: 0 },
        error: expect.stringMatching(why) as string,
      });
    }
    expect(world.deliveryOf(id, x).status).toBe("SENT");
    expect(world.engine.arrived).toHaveLength(1);
  });
});

describe("a crash between the steps of the start", () => {
  it("after sealing, the post is sealed again as it is by then", async () => {
    const id = await world.post({ to: [[x, "POST"]], body: "First" });
    world.api.beforeNextWrite(() => {
      throw new Error("the process is gone");
    });
    await expect(world.at("09:00", id)).rejects.toThrow("the process is gone");
    expect(await world.ledger.copiesOf(id, 1)).toHaveLength(1);
    expect(world.stateOf(id).status).toBe("APPROVED");
    const who = { by: { id: PEOPLE.author }, at: day("09:00") };
    await world.api.write(id, actions.editContent({ body: "Second", ...who }));
    await world.approve(id);
    await world.schedule(id, day("09:05"));
    await world.at("09:05", id);
    expect(world.engine.arrived.map(({ input }) => input.text)).toEqual([
      "Second",
    ]);
  });

  it("before the rows, the next look adds them", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    const begin = vi.spyOn(world.ledger, "begin");
    begin.mockRejectedValueOnce(new Error("the process is gone"));
    await expect(world.at("09:00", id)).rejects.toThrow("the process is gone");
    expect(world.stateOf(id).status).toBe("PUBLISHING");
    await world.at("09:01", id);
    expect(world.stateOf(id).status).toBe("PUBLISHED");
    expect(world.engine.arrived).toHaveLength(1);
  });
});

describe("what goes out", () => {
  it("is the sealed copy, whatever the post says later", async () => {
    const id = await world.post({ to: [[x, "POST"]], body: "Approved" });
    world.engine.fate = () => NOT_SENT;
    await world.at("09:00", id);
    const found = world.api
      .documents("masthead/post")
      .find(({ header }) => header.id === id)!;
    const { global } = found.state as unknown as {
      global: { body: string; destinations: { text: string | null }[] };
    };
    // As if the history was changed afterwards.
    found.state = {
      ...found.state,
      global: { ...global, body: "Slipped in" },
    } as typeof found.state;
    world.engine.fate = () => ({ arrives: true, says: { kind: "sent" } });
    await world.at("09:01", id);
    expect(world.engine.arrived.map(({ input }) => input.text)).toEqual([
      "Approved",
    ]);
  });

  it("needs a public address for its images, but on the blog", async () => {
    world.parts.mediaBase = () => "http://localhost:4001/media";
    const body = "![A](https://a.example/a.png)";
    const dev = await world.channel("dev");
    const id = await world.post({
      to: [
        ["blog", "MAIN"],
        [dev, "COPY"],
      ],
      body,
    });
    await world.at("09:00", id);
    expect(world.deliveryOf(id, "blog").status).toBe("SENT");
    expect(world.deliveryOf(id, dev)).toMatchObject({
      status: "FAILED",
      error: expect.stringMatching(
        /no public https address.*Nothing was posted/,
      ) as string,
    });
    expect(world.engine.tries).toEqual([]);
  });

  it("is nothing, once the copy is lost", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = () => NOT_SENT;
    await world.at("09:00", id);
    vi.spyOn(world.ledger, "copiesOf").mockResolvedValue([]);
    await world.at("09:01", id);
    expect(world.engine.tries).toHaveLength(1);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "FAILED",
      error: expect.stringMatching(/lost its sealed copy/) as string,
    });
  });

  it("has the images that were there when it was approved, whatever their server shows later", async () => {
    const dev = await world.channel("dev");
    let shows = "first";
    world.showing.at = () => shows;
    const id = await world.post({
      ...{ to: [[dev, "MAIN"]], body: "![A](https://a.example/a.png)" },
    });
    shows = "another";
    await world.copyImages(id);
    await world.at("09:00", id);
    const { markdown } = world.engine.arrived[0].input;
    expect(markdown).not.toContain("a.example");
    const [, name] =
      /^!\[A\]\(https:\/\/switchboard\.example\/media\/([\w.-]+)\)$/.exec(
        markdown,
      )!;
    expect((await world.ledger.file(name))?.data).toBe("first");
    expect(world.parts.getFile).not.toHaveBeenCalled();
  });

  it("goes back to review if nobody can have seen its images", async () => {
    const id = await world.post({
      ...{ to: [["blog", "MAIN"]], body: "![A](https://a.example/a.png)" },
    });
    // As after a restore of the documents alone.
    vi.spyOn(world.ledger, "imagesOf").mockResolvedValueOnce([]);
    await world.at("09:00", id);
    expect(world.stateOf(id)).toMatchObject({
      ...{ status: "IN_REVIEW", missedReason: "NOT_APPROVED" },
      returnReason: expect.stringMatching(
        /a\.example\/a\.png is still being copied.*approved with its images/,
      ) as string,
    });
    expect(world.blog.asked).toEqual([]);
  });

  it("needs the post's own files, or the place says what is wrong", async () => {
    const media = {
      ...{ id: "m1", ref: "attachment://v1:abc" as const, alt: "A cat" },
      ...{ kind: "IMAGE" as const, mimeType: "image/png", bytes: 3 },
      aiGenerated: false,
    };
    const who = { by: { id: PEOPLE.author }, at: day("08:00") };
    const id = await world.post({
      to: [
        ["blog", "MAIN"],
        [hook, "POST", { text: "Hi" }],
      ],
      steps: [
        actions.addMedia({ ...media, ...who }),
        actions.setCover({ mediaId: "m1", ...who }),
      ],
    });
    vi.mocked(world.parts.getFile).mockImplementation(({ source }, postId) =>
      Promise.resolve(
        world.file(postId, source, { problem: "The file is gone." }),
      ),
    );
    await world.at("09:00", id);
    expect(world.deliveryOf(id, "blog")).toMatchObject({
      ...{ status: "FAILED", error: "The file is gone. Nothing was posted." },
    });
    // Somebody wants it once more, and now it is there.
    vi.mocked(world.parts.getFile).mockImplementation(({ source }, postId) =>
      Promise.resolve(world.file(postId, source)),
    );
    for (const channelId of ["blog", hook]) {
      const again = { status: "QUEUED", attempts: 0, by } as const;
      await world.api.write(
        id,
        actions.recordDelivery({ channelId, ...again, at: day("09:01") }),
      );
    }
    await world.at("09:01", id);
    expect(world.stateOf(id).status).toBe("PUBLISHED");
    expect(world.engine.arrived.at(-1)!.input.media).toEqual([
      expect.objectContaining({
        url: expect.stringMatching(
          /^https:\/\/switchboard\.example\/media\//,
        ) as string,
      }),
    ]);
  });
});
