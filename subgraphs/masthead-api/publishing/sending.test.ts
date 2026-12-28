import { destinationFingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import * as connections from "../engine/connections.js";
import * as finding from "../permissions/find.js";
import { PEOPLE, testDatabase } from "../testing.js";
import { createPublisher } from "./publisher.js";
import { publishingTables } from "./tables.js";
import {
  askLater,
  createWorld,
  day,
  limited,
  NOT_SENT,
  REFUSED,
  SENT,
  unclear,
  type Fate,
  type Place,
  type World,
} from "./testing.js";

vi.mock("../engine/connections.js", { spy: true });
vi.mock("../permissions/find.js", { spy: true });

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

const never = () => new Promise<Fate>(() => {});
/** A post for one channel at 09:00, whose tries come to these fates in turn. */
async function sent(...fates: Fate[]) {
  const id = await world.post({ to: [[x, "POST"]] });
  world.engine.fate = () => fates.shift() ?? SENT;
  await world.at("09:00", id);
  return id;
}
const status = (id: string, channelId = x) =>
  world.deliveryOf(id, channelId).status;
const ids = () => world.engine.tries.map(({ deliveryId }) => deliveryId);
const repeats = () => world.engine.tries.map(({ input }) => !!input.repeat);

describe("the six rules", () => {
  it("1: a new delivery id after a certain refusal, and the same one after 'not sent'", async () => {
    const id = await sent(limited(60), NOT_SENT, SENT);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "QUEUED", error: "Too many posts." },
    });
    await world.at(1, id);
    expect(status(id)).toBe("QUEUED");
    await world.at(2, id);
    expect(status(id)).toBe("SENT");
    const [first, second, third] = ids();
    expect(second).not.toBe(first);
    expect(third).toBe(second);
  });

  it("1: and also if a person sends it again", async () => {
    const id = await sent(REFUSED, SENT);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "FAILED", error: "The text is too long.", attempts: 1 },
    });
    // Nothing happens by itself.
    await world.at(30, id);
    expect(ids()).toHaveLength(1);
    await world.says(id, x, "QUEUED");
    await world.at(1, id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "SENT", attempts: 2 },
    });
    expect(new Set(ids()).size).toBe(2);
    expect(repeats()).toEqual([false, false]);
  });

  it("2: once nobody knew, a certain refusal proves nothing", async () => {
    const id = await sent(unclear(true), REFUSED, NOT_SENT);
    for (const _ of [1, 2, 3]) {
      expect(status(id)).toBe("UNCLEAR");
      await world.at(60, id);
      expect(status(id)).toBe("UNCLEAR");
      await world.says(id, x, "QUEUED");
      await world.at(1, id);
    }
    // The bridge answers for itself. This is for one that doesn't.
    expect(new Set(ids()).size).toBe(1);
  });

  it("2: whatever the engine says", async () => {
    const id = await sent(unclear(true));
    const { send } = world.engine;
    for (const { says } of [REFUSED, NOT_SENT, limited(5)]) {
      Object.assign(world.engine, { send: () => Promise.resolve(says) });
      await world.says(id, x, "QUEUED");
      await world.at(1, id);
      expect(world.deliveryOf(id, x)).toMatchObject({
        status: "UNCLEAR",
        error: expect.stringMatching(
          /An earlier try may have gone out/,
        ) as string,
      });
    }
    Object.assign(world.engine, { send });
  });

  it("3: `repeat` only after 'unclear' and a person's word", async () => {
    world.engine.accounts.set(x, "@ada");
    const id = await sent(NOT_SENT, unclear(false), SENT);
    await world.at(1, id);
    expect(status(id)).toBe("UNCLEAR");
    await world.says(id, x, "QUEUED");
    await world.at(1, id);
    expect(status(id)).toBe("SENT");
    expect(repeats()).toEqual([false, false, true]);
  });

  it("4: never two runs at once, also across a restart", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = never;
    world.clock("09:00");
    await world.publisher.look(id);
    await vi.waitFor(() => expect(world.engine.tries).toHaveLength(1));
    // While it is going, looks leave it alone.
    for (const _ of [1, 2, 3]) await world.publisher.look(id);
    expect(status(id)).toBe("SENDING");
    // After the restart, the engine goes on by itself with what had waited.
    const says = vi.spyOn(world.engine, "outcome");
    says.mockResolvedValue({ kind: "running" });
    world.restart();
    for (const _ of [1, 2, 3]) await world.at(1, id);
    expect(status(id)).toBe("SENDING");
    says.mockResolvedValue({ kind: "sent", url: "https://social.example/2" });
    await world.at(1, id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "SENT", url: "https://social.example/2" },
    });
    expect(world.engine.tries).toHaveLength(1);
  });

  it("4: 'ask later' never means that it wasn't sent", async () => {
    const id = await sent(askLater(true));
    expect(status(id)).toBe("SENDING");
    world.engine.isOn = false;
    await world.at(30, id);
    expect(status(id)).toBe("SENDING");
    world.engine.isOn = true;
    await world.at(1, id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "SENT", url: "https://social.example/late" },
    });
    expect(world.engine.tries).toHaveLength(1);
  });

  it("4: before a repeat, the engine is asked once more", async () => {
    const id = await sent(unclear(true));
    vi.spyOn(world.engine, "outcome").mockResolvedValue({
      ...{ kind: "sent", url: "https://social.example/found" },
    });
    await world.says(id, x, "QUEUED");
    await world.at(1, id);
    expect(world.deliveryOf(id, x).url).toBe("https://social.example/found");
    expect(world.engine.tries).toHaveLength(1);
  });

  describe("5: a repeat after the connection was changed", () => {
    const tryAgain = async (id: string) => {
      await world.says(id, x, "QUEUED");
      await world.at(1, id);
      return world.deliveryOf(id, x);
    };
    beforeEach(() => {
      world.engine.accounts.set(x, "@ada");
      world.engine.connections.set(x, "one");
    });

    it("isn't made to another account", async () => {
      const id = await sent(unclear(true));
      world.engine.accounts.set(x, "@bo");
      const { status, error } = await tryAgain(id);
      expect(status).toBe("UNCLEAR");
      expect(error).toMatch(/went to @ada, .* posts to @bo now/);
      expect(world.engine.tries).toHaveLength(1);
      world.engine.accounts.set(x, "@ada");
      world.engine.connections.set(x, "two");
      expect((await tryAgain(id)).status).toBe("SENT");
    });

    it("tries the connection first if it has no name", async () => {
      const id = await sent(unclear(true));
      world.engine.accounts.delete(x);
      world.engine.onCheck = () => {
        world.engine.accounts.set(x, "@bo");
      };
      expect((await tryAgain(id)).error).toMatch(/went to @ada/);
      expect(world.engine.checks).toBe(1);
      world.engine.onCheck = () => {};
      world.engine.accounts.delete(x);
      expect((await tryAgain(id)).error).toMatch(/can't tell whether/);
      expect(world.engine.tries).toHaveLength(1);
    });

    it("goes by the connection where no account has a name", async () => {
      world.engine.connections.set(hook, "one");
      const id = await world.post({ to: [[hook, "POST"]] });
      world.engine.fate = () => unclear(true);
      await world.at("09:00", id);
      const again = async () => {
        await world.says(id, hook, "QUEUED");
        await world.at(1, id);
        return world.deliveryOf(id, hook);
      };
      expect((await again()).status).toBe("UNCLEAR");
      expect(world.engine.tries).toHaveLength(2);
      world.engine.connections.set(hook, "two");
      expect((await again()).error).toMatch(/can't tell whether/);
      expect(world.engine.tries).toHaveLength(2);
    });

    it("isn't made without a name where another sign-in keeps the connection", async () => {
      world.engine.accounts.clear();
      const id = await sent(unclear(true));
      expect((await tryAgain(id)).error).toMatch(/can't tell whether/);
      expect(world.engine.tries).toHaveLength(1);
    });
  });

  it.each([
    ["to another account", { account: "@bo" }, "UNCLEAR"],
    [
      "to a new connection without a name",
      { account: undefined, connection: "2" },
      "UNCLEAR",
    ],
    // Somebody else has signed in, and the check of that has failed.
    ["to one without a name", { account: undefined }, "UNCLEAR"],
    ["of the same one", { account: "@ada" }, "SENT"],
  ])(
    "5: also while a repeat waits for its turn: %s",
    async (
      _,
      { account, connection }: Record<string, string | undefined>,
      end,
    ) => {
      world.engine.accounts.set(x, "@ada");
      world.engine.connections.set(x, "1");
      const id = await sent(unclear(true), SENT);
      await world.says(id, x, "QUEUED");
      const { promise: turn, resolve: isTurn } = Promise.withResolvers<void>();
      world.engine.turn = () => turn;
      world.clock("09:05");
      await world.publisher.look(id);
      await vi.waitFor(async () =>
        expect((await world.row(id, x)).state).toBe("handed"),
      );
      if (account) world.engine.accounts.set(x, account);
      else world.engine.accounts.delete(x);
      if (connection) world.engine.connections.set(x, connection);
      const { checks } = world.engine;
      isTurn();
      await world.publisher.idle();
      const isSent = end === "SENT";
      expect(world.engine.tries).toHaveLength(isSent ? 2 : 1);
      expect(status(id)).toBe(isSent ? "SENT" : "UNCLEAR");
      // That would wait for the line in which this stands.
      expect(world.engine.checks).toBe(checks);
    },
  );

  it("6: the account is the one that it really went to", async () => {
    world.engine.accounts.set(x, "@ada");
    const id = await world.post({ to: [[x, "POST"]] });
    const { promise: turn, resolve: isTurn } = Promise.withResolvers<void>();
    world.engine.turn = () => turn;
    world.engine.fate = () => unclear(true);
    world.clock("09:00");
    await world.publisher.look(id);
    await vi.waitFor(async () =>
      expect((await world.row(id, x)).state).toBe("handed"),
    );
    // Somebody signs in as somebody else while it waits.
    world.engine.accounts.set(x, "@bo");
    isTurn();
    await world.publisher.idle();
    expect(world.deliveryOf(id, x).error).toMatch(/It was tried .*, as @bo\./);
    world.engine.accounts.set(x, "@ada");
    await world.says(id, x, "QUEUED");
    await world.at(1, id);
    // A repeat to the first account would be a second post there.
    expect(world.engine.tries).toHaveLength(1);
    expect(world.deliveryOf(id, x).error).toMatch(/went to @bo/);
  });

  it("6: after 'unclear', the text says where to look, and when it was", async () => {
    world.engine.accounts.set(x, "@ada");
    const id = await sent(unclear(true));
    expect(world.deliveryOf(id, x).error).toBe(
      "The channel didn't answer. It was tried on 5 January at 10:00, as @ada.",
    );
  });
});

describe("a crash", () => {
  /** Kills the process at a write of the ledger or the post, and restarts it. */
  async function dies(at: "claimed" | "handed" | "known", isDone: boolean) {
    const id = await world.post({ to: [[x, "POST"]] });
    const change = world.ledger.change.bind(world.ledger);
    let isDead = false;
    const spy = vi.spyOn(world.ledger, "change");
    spy.mockImplementation(async (row, to) => {
      if (isDead) return new Promise(() => {});
      if (to.state !== at) return change(row, to);
      if (isDone) await change(row, to);
      isDead = true;
      return new Promise(() => {});
    });
    world.clock("09:00");
    void world.publisher.look(id);
    await vi.waitFor(() => expect(isDead).toBe(true));
    spy.mockRestore();
    world.restart();
    return id;
  }

  it.each([
    ["claimed", false],
    ["claimed", true],
    ["handed", false],
  ] as const)(
    "before the hand-over was noted (%s, %s) has sent nothing, and it goes out",
    async (state, isDone) => {
      const id = await dies(state, isDone);
      expect(world.engine.tries).toEqual([]);
      await world.at(1, id);
      expect(status(id)).toBe("SENT");
      expect(world.engine.arrived).toHaveLength(1);
    },
  );

  it("right after the note, nobody knows", async () => {
    const id = await dies("handed", true);
    await world.at(1, id);
    expect(status(id)).toBe("UNCLEAR");
    expect(world.engine.tries).toEqual([]);
  });

  it.each([false, true])(
    "with the result at hand (written: %s) loses nothing",
    async (isDone) => {
      const id = await dies("known", isDone);
      expect(world.engine.arrived).toHaveLength(1);
      await world.at(1, id);
      expect(status(id)).toBe("SENT");
      expect(world.engine.arrived).toHaveLength(1);
      expect(await world.unfinished()).not.toContain(id);
    },
  );

  it("right after the post says that nobody knows, the row is finished", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = () => unclear(true);
    const change = world.ledger.change.bind(world.ledger);
    const broken = vi.spyOn(world.ledger, "change");
    broken.mockImplementation((row, to) =>
      to.noted === true && row.state === "known"
        ? Promise.reject(new Error("gone"))
        : change(row, to),
    );
    await world.at("09:00", id);
    expect(status(id)).toBe("UNCLEAR");
    expect(await world.unfinished()).toContain(id);
    broken.mockRestore();
    world.restart();
    await world.at(1, id);
    expect(await world.unfinished()).not.toContain(id);
    expect(await world.row(id, x)).toMatchObject({ unsure: true });
    expect(status(id)).toBe("UNCLEAR");
  });

  it("after an automatic try was written into the post, it goes on as planned", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = () => limited(600);
    const change = world.ledger.change.bind(world.ledger);
    const broken = vi.spyOn(world.ledger, "change");
    broken.mockImplementation((row, to) => {
      const isRenewed = to.state === "ready" && row.state === "known";
      return isRenewed ? Promise.reject(new Error("gone")) : change(row, to);
    });
    await world.at("09:00", id);
    expect(status(id)).toBe("QUEUED");
    broken.mockRestore();
    world.restart();
    expect(await world.at(1, id)).toBe(Date.parse(day("09:10")));
    expect(world.engine.tries).toHaveLength(1);
    expect(await world.row(id, x)).toMatchObject({ failures: 1 });
    world.engine.fate = () => SENT;
    await world.at("09:10", id);
    expect(status(id)).toBe("SENT");
  });

  it("with its tables lost says that nobody knows", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = never;
    world.clock("09:00");
    await world.publisher.look(id);
    await vi.waitFor(() => expect(world.engine.tries).toHaveLength(1));
    world.restart();
    const db = await publishingTables(testDatabase);
    await db.deleteFrom("deliveries").where("post_id", "=", id).execute();
    await world.at(1, id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "UNCLEAR",
      error: expect.stringMatching(/lost its notes/) as string,
    });
    expect(world.engine.tries).toHaveLength(1);
  });
});

describe("what is known to be out", () => {
  it("isn't sent again, whatever the post says", async () => {
    const out: Fate = { arrives: true, says: { kind: "sent" } };
    world.engine.fate = () => out;
    const id = await world.post({
      to: [
        [hook, "MAIN"],
        [x, "TEASER"],
      ],
    });
    await world.at("09:00", id);
    expect(status(id, hook)).toBe("NEEDS_ACTION");
    // Past the API, or from an older copy of the post.
    await world.says(id, hook, "QUEUED");
    const send = vi.spyOn(world.engine, "send");
    await world.at(1, id);
    // The engine would stop it, too, and isn't even asked.
    expect(send).not.toHaveBeenCalled();
    expect(world.engine.tries).toHaveLength(1);
    expect(status(id, hook)).toBe("NEEDS_ACTION");
  });

  it("goes out once although two processes run for a moment", async () => {
    const id = await world.post({
      to: [
        [x, "POST"],
        [hook, "POST"],
      ],
    });
    const other = createPublisher(world.parts);
    const forgetLocks = () => {
      const lines = Symbol.for("masthead.lines");
      (globalThis as unknown as Record<symbol, Map<string, unknown>>)[
        lines
      ].clear();
    };
    world.clock("09:00");
    await world.publisher.look(id);
    for (let n = 0; n < 40; n++) {
      // Each has locks of its own, and neither knows what the other does.
      forgetLocks();
      const looks = [world.publisher, other].map((one) => one.look(id));
      await Promise.allSettled(looks);
      forgetLocks();
      await new Promise((go) => setImmediate(go));
    }
    await Promise.all([world.publisher.idle(), other.idle()]);
    expect(world.engine.arrived).toHaveLength(2);
  });
});

describe("when it can't be sent right away", () => {
  it("tries a rate limit five times, and then tells a person", async () => {
    const id = await sent(...Array.from({ length: 99 }, () => limited(60)));
    for (let n = 0; n < 20; n++) await world.at(1, id);
    expect(world.engine.tries).toHaveLength(6);
    expect(status(id)).toBe("FAILED");
    expect(new Set(ids()).size).toBe(6);
    // A person gets all the tries once more.
    await world.says(id, x, "QUEUED");
    for (let n = 0; n < 20; n++) await world.at(1, id);
    expect(world.engine.tries).toHaveLength(12);
  });

  it("waits as long as the channel says, and says when to look again", async () => {
    const id = await sent(limited(600));
    expect(await world.at(1, id)).toBe(Date.parse(day("09:10")));
    await world.at(8, id);
    expect(world.engine.tries).toHaveLength(1);
    await world.at(1, id);
    expect(status(id)).toBe("SENT");
  });

  it("notes that a channel needs a new sign-in", async () => {
    const says = {
      kind: "refused" as const,
      reason: "Expired.",
      reconnect: true,
    };
    const id = await sent({ arrives: false, says });
    expect(status(id)).toBe("FAILED");
    const { channels } = world.api.publication(world.driveId);
    expect(channels.find((one) => one.id === x)?.connectionState).toBe(
      "NEEDS_RECONNECT",
    );
  });

  it("waits for the engine, says so, and fails after two hours", async () => {
    world.engine.isOn = false;
    const id = await world.post({
      to: [
        [x, "POST"],
        ["blog", "MAIN"],
      ],
    });
    const next = await world.at("09:00", id);
    expect(next).toBeLessThanOrEqual(Date.parse(day("09:01")));
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "QUEUED",
      error: null,
    });
    expect(status(id, "blog")).toBe("SENT");
    await world.at("09:03", id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "QUEUED", error: "Workflows aren't running." },
    });
    await world.at("11:01", id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "FAILED", attempts: 0 },
      error: expect.stringMatching(
        /^This was due on 5 January at 10:00\. It wasn't sent, because the workflow engine was off: Workflows aren't running\. Send it now/,
      ) as string,
    });
    expect(world.engine.tries).toEqual([]);
  });

  describe("a send that never comes back", () => {
    /** The send hangs, and an hour later nobody waits for it any more. */
    async function hangs() {
      world.engine.accounts.set(x, "@ada");
      const id = await world.post({ to: [[x, "POST"]] });
      const { promise, resolve } = Promise.withResolvers<Fate>();
      world.engine.fate = () => promise;
      world.clock("09:00");
      await world.publisher.look(id);
      await vi.waitFor(() => expect(world.engine.tries).toHaveLength(1));
      world.clock("09:59");
      await world.publisher.look(id);
      expect(world.deliveryOf(id, x)).toMatchObject({
        ...{ status: "SENDING", error: null },
      });
      world.clock("10:01");
      await world.publisher.look(id);
      return { id, comesBack: resolve };
    }

    it("is a person's to decide after an hour, and nothing goes twice", async () => {
      const { id, comesBack } = await hangs();
      expect(world.deliveryOf(id, x)).toMatchObject({
        status: "UNCLEAR",
        error: expect.stringMatching(
          /^For more than an hour.*until that call ends or the Switchboard is restarted.*tried on 5 January at 10:00, as @ada/,
        ) as string,
      });
      // Its line is still taken, so nothing goes before that is over.
      await world.says(id, x, "QUEUED");
      for (let n = 0; n < 4; n++) {
        world.clock(1);
        await world.publisher.look(id);
      }
      expect(world.engine.tries).toHaveLength(1);
      comesBack(SENT);
      await world.publisher.idle();
      await world.at(1, id);
      await world.at(1, id);
      expect(status(id)).toBe("SENT");
      expect(world.engine.arrived).toHaveLength(1);
    });

    it("isn't sent again by a word from before it was over", async () => {
      const { id } = await hangs();
      await world.says(id, x, "QUEUED");
      world.clock("10:05");
      // It arrives, and nobody hears of that, as somebody restarts it now.
      world.restart();
      world.engine.fate = () => SENT;
      await world.at("10:06", id);
      await world.at("10:07", id);
      expect(world.engine.tries).toHaveLength(1);
      expect(world.deliveryOf(id, x)).toMatchObject({
        status: "UNCLEAR",
        error: expect.stringMatching(
          /^The first try was still on its way.*Look at the channel once more/,
        ) as string,
      });
      // Now they have looked.
      await world.says(id, x, "QUEUED");
      await world.at("10:08", id);
      expect(status(id)).toBe("SENT");
      expect(world.engine.tries).toHaveLength(2);
    });

    it("is known to be out if it comes back with that", async () => {
      const { id, comesBack } = await hangs();
      comesBack(SENT);
      await world.publisher.idle();
      expect(world.deliveryOf(id, x)).toMatchObject({
        ...{ status: "SENT", url: "https://social.example/1" },
      });
      expect(await world.unfinished()).not.toContain(id);
    });

    it("stays unclear if it comes back with anything else", async () => {
      const { id, comesBack } = await hangs();
      comesBack(NOT_SENT);
      await world.publisher.idle();
      await world.at(1, id);
      expect(status(id)).toBe("UNCLEAR");
      expect(world.engine.tries).toHaveLength(1);
    });
  });

  it("says that it waits in its channel's line, and is over after two hours", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    const { promise: turn, resolve: isTurn } = Promise.withResolvers<void>();
    world.engine.turn = () => turn;
    world.clock("09:00");
    await world.publisher.look(id);
    await vi.waitFor(async () =>
      expect((await world.row(id, x)).state).toBe("handed"),
    );
    world.clock("10:01");
    await world.publisher.look(id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "SENDING",
      error: expect.stringMatching(
        /ahead of it\. Nothing was posted/,
      ) as string,
    });
    const { at } = world.deliveryOf(id, x);
    world.clock("10:30");
    await world.publisher.look(id);
    expect(world.deliveryOf(id, x).at).toBe(at);
    world.clock("11:01");
    await world.publisher.look(id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "FAILED",
      error: expect.stringMatching(/due on 5 January at 10:00/) as string,
    });
    isTurn();
    await world.publisher.idle();
    expect(world.engine.tries).toEqual([]);
    expect(status(id)).toBe("FAILED");
  });

  it("needs no engine for the blog, also once more", async () => {
    const { says } = world.blog;
    world.blog.says = () => ({ kind: "running" });
    world.engine.isOn = false;
    const id = await world.post({ to: [["blog", "MAIN"]] });
    await world.at("09:00", id);
    await world.at("10:01", id);
    expect(status(id, "blog")).toBe("UNCLEAR");
    world.blog.says = says;
    await world.says(id, "blog", "QUEUED");
    await world.at(1, id);
    expect(status(id, "blog")).toBe("SENT");
  });

  it("asks a person if nobody can say for an hour", async () => {
    const id = await sent(askLater(false));
    world.engine.isOn = false;
    await world.at(59, id);
    expect(status(id)).toBe("SENDING");
    await world.at(2, id);
    expect(status(id)).toBe("UNCLEAR");
  });

  it("stops a claimed delivery whose channel was switched off meanwhile", async () => {
    const id = await world.post({
      to: [
        [x, "POST"],
        [hook, "POST"],
      ],
    });
    const change = world.ledger.change.bind(world.ledger);
    vi.spyOn(world.ledger, "change").mockImplementation(async (row, to) => {
      if (to.state === "claimed" && row.channel_id === hook) {
        await world.enable(x, false);
      }
      return change(row, to);
    });
    await world.at("09:00", id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "FAILED", attempts: 0 },
      error: expect.stringMatching(
        /switched off\. Nothing was posted/,
      ) as string,
    });
    expect(world.engine.arrived.map(({ channelId }) => channelId)).toEqual([
      hook,
    ]);
  });

  it("isn't sent to a channel that was switched off while it waited for its turn", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    const { promise: turn, resolve: isTurn } = Promise.withResolvers<void>();
    world.engine.turn = () => turn;
    world.clock("09:00");
    await world.publisher.look(id);
    await vi.waitFor(async () =>
      expect((await world.row(id, x)).state).toBe("handed"),
    );
    await world.enable(x, false);
    isTurn();
    await world.publisher.idle();
    expect(world.engine.tries).toEqual([]);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "FAILED",
      error: expect.stringMatching(
        /switched off\. Nothing was posted/,
      ) as string,
    });
  });

  it("isn't sent once it has waited for its turn for more than two hours", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    const { promise: turn, resolve: isTurn } = Promise.withResolvers<void>();
    world.engine.turn = () => turn;
    world.clock("09:00");
    await world.publisher.look(id);
    await vi.waitFor(async () =>
      expect((await world.row(id, x)).state).toBe("handed"),
    );
    world.clock("11:01");
    isTurn();
    await world.publisher.idle();
    expect(world.engine.tries).toEqual([]);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "FAILED",
      error: expect.stringMatching(
        /due on 5 January at 10:00.*other posts to this channel took so long/,
      ) as string,
    });
  });

  it("isn't sent by a process that has lost it to another one meanwhile", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    const { promise: turn, resolve: isTurn } = Promise.withResolvers<void>();
    world.engine.turn = () => turn;
    world.clock("09:00");
    await world.publisher.look(id);
    await vi.waitFor(async () =>
      expect((await world.row(id, x)).state).toBe("handed"),
    );
    // Another process, which knows nothing of this one's line.
    world.engine.turn = () => Promise.resolve();
    const other = createPublisher(world.parts);
    await other.look(id);
    await other.idle();
    expect(world.deliveryOf(id, x).status).toBe("QUEUED");
    world.clock("09:01");
    await other.look(id);
    await other.idle();
    expect(world.deliveryOf(id, x).status).toBe("SENT");
    isTurn();
    await world.publisher.idle();
    expect(world.engine.arrived).toHaveLength(1);
    expect(world.deliveryOf(id, x).status).toBe("SENT");
  });

  it("isn't sent by a process that is stopping, and goes out with the next one", async () => {
    let isOn = true;
    world.publisher = createPublisher(world.parts, () => isOn);
    const id = await world.post({ to: [[x, "POST"]] });
    const { promise: turn, resolve: isTurn } = Promise.withResolvers<void>();
    world.engine.turn = () => turn;
    world.clock("09:00");
    await world.publisher.look(id);
    await vi.waitFor(async () =>
      expect((await world.row(id, x)).state).toBe("handed"),
    );
    isOn = false;
    isTurn();
    await world.publisher.idle();
    expect(await world.publisher.look(id)).toBeNull();
    expect(world.engine.tries).toEqual([]);
    world.restart();
    await world.at(1, id);
    await world.at(1, id);
    expect(status(id)).toBe("SENT");
    expect(world.engine.arrived).toHaveLength(1);
  });

  it("doesn't let one channel hold up another, or another post", async () => {
    const both: Place[] = [
      [hook, "POST"],
      [x, "POST"],
    ];
    const [one, two] = [
      await world.post({ to: both }),
      await world.post({ to: both }),
    ];
    world.engine.fate = ({ channelId }) =>
      channelId === hook ? never() : SENT;
    world.clock("09:00");
    await Promise.all([one, two].map((id) => world.publisher.look(id)));
    await vi.waitFor(() => {
      expect([status(one), status(two)]).toEqual(["SENT", "SENT"]);
    });
    expect([status(one, hook), status(two, hook)]).toEqual([
      "SENDING",
      "SENDING",
    ]);
  });
});

describe("a step that keeps failing", () => {
  const minutes = async (id: string, count: number, step = 5) => {
    for (let n = 0; n < count; n += step) await world.at(step, id);
  };

  it("on the blog asks a person after an hour, and its teaser can be left out", async () => {
    const id = await world.post({
      to: [
        ["blog", "MAIN"],
        [x, "TEASER"],
      ],
    });
    const { publish } = world.blog;
    Object.assign(world.blog, {
      publish: () => Promise.reject(new Error("a bug")),
    });
    await world.at("09:00", id);
    await minutes(id, 55);
    expect(status(id, "blog")).toBe("SENDING");
    await minutes(id, 10);
    expect(world.deliveryOf(id, "blog")).toMatchObject({
      status: "UNCLEAR",
      error: expect.stringMatching(/For an hour, the blog hasn't/) as string,
    });
    Object.assign(world.blog, { publish });
    await world.says(id, "blog", "QUEUED");
    await world.at(1, id);
    expect(world.stateOf(id).status).toBe("PUBLISHED");
  });

  it("before the hand-over has sent nothing, and says so", async () => {
    const { connectionOf } = world.parts;
    const id = await world.post({ to: [[x, "POST"]] });
    world.parts.connectionOf = () => Promise.reject(new Error("a bug"));
    await world.at("09:00", id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "QUEUED",
      error: expect.stringMatching(
        /^Nothing was sent\. Masthead couldn't/,
      ) as string,
    });
    await minutes(id, 60);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "FAILED", attempts: 0 },
      error: expect.stringMatching(/finds the reason in its log/) as string,
    });
    expect(world.engine.tries).toEqual([]);
    world.parts.connectionOf = connectionOf;
    await world.says(id, x, "QUEUED");
    await world.at(1, id);
    expect(status(id)).toBe("SENT");
  });

  it("and so has a publication that can't be found for a moment", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    const change = world.ledger.change.bind(world.ledger);
    const find = vi.spyOn(finding, "findPublication");
    const spy = vi.spyOn(world.ledger, "change");
    spy.mockImplementation((row, to) => {
      // Between the claim and the hand-over.
      if (to.state === "claimed") find.mockResolvedValueOnce(undefined);
      return change(row, to);
    });
    await world.at("09:00", id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "QUEUED",
      error: expect.stringMatching(/^Nothing was sent/) as string,
    });
    expect(world.engine.tries).toEqual([]);
    spy.mockRestore();
    await world.at(1, id);
    expect(status(id)).toBe("SENT");
  });

  it("also one that never answers", async () => {
    vi.useFakeTimers({
      ...{ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.now() },
    });
    const id = await world.post({ to: [[x, "POST"]] });
    const accountOf = () => new Promise(() => {});
    Object.assign(world.engine, { accountOf });
    world.clock("09:00");
    await world.publisher.look(id);
    const { row } = world;
    await vi.waitFor(async () =>
      expect((await row(id, x)).state).toBe("claimed"),
    );
    await vi.advanceTimersByTimeAsync(130_000);
    await world.publisher.idle();
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "QUEUED",
      error: expect.stringMatching(/^Nothing was sent/) as string,
    });
  });

  it("with the row that can't be written down is over after an hour", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    const change = world.ledger.change.bind(world.ledger);
    vi.spyOn(world.ledger, "change").mockImplementation((row, to) =>
      to.state === "handed"
        ? Promise.reject(new Error("gone"))
        : change(row, to),
    );
    await world.at("09:00", id);
    await minutes(id, 55);
    expect(status(id)).toBe("SENDING");
    await minutes(id, 10);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "FAILED",
      error: expect.stringMatching(/For an hour.*Nothing was posted/) as string,
    });
    expect(world.engine.tries).toEqual([]);
  });

  it("for one place holds up no other, and is told", async () => {
    const id = await world.post({
      to: [
        [hook, "POST"],
        [x, "POST", { text: "Own" }],
      ],
    });
    const copiesOf = world.ledger.copiesOf.bind(world.ledger);
    vi.spyOn(world.ledger, "copiesOf").mockImplementation(async (...args) =>
      (await copiesOf(...args)).map((copy) =>
        copy.channel_id === hook ? { ...copy, copy: "{" } : copy,
      ),
    );
    await world.at("09:00", id);
    expect(status(id, x)).toBe("SENT");
    expect(status(id, hook)).toBe("QUEUED");
    await world.at("09:03", id);
    expect(world.deliveryOf(id, hook)).toMatchObject({
      ...{ status: "QUEUED", at: day("09:00") },
      error: expect.stringMatching(/couldn't get this ready/) as string,
    });
    await world.at("10:01", id);
    expect(status(id, hook)).toBe("FAILED");
  });

  it("because a channel can't be marked holds up nothing", async () => {
    const id = await world.post({
      to: [
        [x, "POST"],
        [hook, "POST"],
      ],
    });
    world.engine.fate = ({ channelId }) =>
      channelId === x
        ? {
            arrives: false,
            says: { kind: "refused", reason: "Expired.", reconnect: true },
          }
        : SENT;
    const reconnect = vi
      .spyOn(connections, "noteReconnect")
      .mockRejectedValue(new Error("busy"));
    await world.at("09:00", id);
    expect(status(id, x)).toBe("FAILED");
    expect(status(id, hook)).toBe("SENT");
    reconnect.mockRestore();
  });
});

describe("after a long outage", () => {
  const LATE =
    /^This was due on 5 January at 10:\d\d\. It wasn't sent, because .*\. Send it now, or leave it out\.$/;

  it("a teaser isn't sent by itself any more, and goes once a person wants it", async () => {
    const id = await world.post({
      to: [
        [hook, "MAIN"],
        [x, "TEASER", { delayMinutes: 10 }],
      ],
    });
    await world.at("09:00", id);
    world.restart();
    // Two hours count from the main post's link and the delay.
    await world.at("11:11", id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "FAILED", attempts: 0 },
      error: expect.stringMatching(LATE) as string,
    });
    expect(world.engine.arrived).toHaveLength(1);
    await world.says(id, x, "QUEUED");
    await world.at(1, id);
    expect(status(id)).toBe("SENT");
  });

  it("but one that is less than two hours late is", async () => {
    const id = await world.post({
      to: [
        [hook, "MAIN"],
        [x, "TEASER", { delayMinutes: 10 }],
      ],
    });
    await world.at("09:00", id);
    await world.at("11:09", id);
    expect(status(id)).toBe("SENT");
  });

  it("nor is what had started and not been handed over", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    const change = vi.spyOn(world.ledger, "change");
    change.mockRejectedValue(new Error("the process is gone"));
    await world.at("09:00", id).catch(() => {});
    change.mockRestore();
    world.restart();
    vi.setSystemTime(Date.parse(day("09:00")) + 5 * 24 * 60 * 60_000);
    await world.at(0, id);
    expect(world.deliveryOf(id, x).error).toMatch(LATE);
    expect(world.engine.tries).toEqual([]);
  });

  it("nor what waited for its next try", async () => {
    const id = await sent(limited(600));
    await world.at("11:11", id);
    expect(world.deliveryOf(id, x).error).toMatch(/due on 5 January at 10:10/);
  });

  it("a try that a person wants late waits for an engine that is just starting", async () => {
    const id = await sent(REFUSED);
    await world.at("13:00", id);
    await world.says(id, x, "QUEUED");
    world.engine.isOn = false;
    await world.at(0, id);
    expect(status(id)).toBe("QUEUED");
    world.engine.isOn = true;
    await world.at(1, id);
    expect(status(id)).toBe("SENT");
  });

  it("the reason for waiting changes nothing of when it was due", async () => {
    world.engine.isOn = false;
    const id = await world.post({ to: [[x, "POST"]] });
    await world.at("09:00", id);
    for (const time of ["09:30", "10:00", "10:30", "10:59"]) {
      const reason = `Off since ${time}.`;
      const available = () => Promise.resolve({ ok: false as const, reason });
      Object.assign(world.engine, { available });
      await world.at(time, id);
      expect(world.deliveryOf(id, x)).toMatchObject({
        ...{ status: "QUEUED", error: reason },
      });
    }
    await world.at("11:01", id);
    expect(world.deliveryOf(id, x).error).toMatch(/because .*Off since 10:59/);
  });
});

describe("a crash right before the hand-over", () => {
  /** The post says `SENDING`, and the row that nothing was handed over. */
  async function claimed(
    to: Place[],
    channelId: string,
    { id, time = "09:00" }: { id?: string; time?: string } = {},
  ) {
    id ??= await world.post({ to });
    const change = world.ledger.change.bind(world.ledger);
    const spy = vi.spyOn(world.ledger, "change");
    let isDead = false;
    spy.mockImplementation((row, next) => {
      if (row.channel_id === channelId && next.state === "handed") {
        isDead = true;
      }
      return isDead ? new Promise(() => {}) : change(row, next);
    });
    world.clock(time);
    void world.publisher.look(id);
    await vi.waitFor(() => expect(isDead).toBe(true));
    spy.mockRestore();
    world.restart();
    return id;
  }

  it("doesn't make it due anew", async () => {
    world.engine.isOn = false;
    const id = await world.post({ to: [[x, "POST"]] });
    await world.at("09:00", id);
    // The engine is back just in time, and then the process is killed.
    world.engine.isOn = true;
    await claimed([], x, { id, time: "10:55" });
    expect(status(id)).toBe("SENDING");
    await world.at("11:05", id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "FAILED",
      error: expect.stringMatching(/due on 5 January at 10:00/) as string,
    });
    expect(world.engine.tries).toEqual([]);
  });

  it("nor makes what a person wants late", async () => {
    const id = await sent(REFUSED);
    await world.at("13:00", id);
    await world.says(id, x, "QUEUED");
    await claimed([], x, { id, time: "13:01" });
    await world.at("13:05", id);
    expect(status(id)).toBe("SENT");
  });

  it("leaves a teaser that is cancelled with its article", async () => {
    const id = await claimed(
      [
        ["blog", "MAIN"],
        [x, "TEASER"],
      ],
      x,
    );
    expect(status(id)).toBe("SENDING");
    const by = { id: PEOPLE.editor };
    await world.api.write(
      id,
      Post.actions.takeOffBlog({ by, at: new Date().toISOString() }),
    );
    await world.at(1, id);
    expect(status(id)).toBe("SKIPPED");
    expect(world.engine.tries).toEqual([]);
  });

  it("leaves a post that says why it waits", async () => {
    const id = await claimed([[x, "POST"]], x);
    world.engine.isOn = false;
    await world.at(3, id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "QUEUED", error: "Workflows aren't running." },
    });
    await world.at("11:01", id);
    expect(status(id)).toBe("FAILED");
  });
});

describe("a post with teasers", () => {
  const to = (main: string): Place[] => [
    [main, "MAIN"],
    [x, "TEASER", { delayMinutes: 30 }],
  ];

  it("sends one although the channel of the one before it is off", async () => {
    const mastodon = await world.channel("mastodon");
    const later = { delayMinutes: 30 };
    const places: Place[] = [
      ["blog", "MAIN"],
      ...[x, hook, mastodon].map((one): Place => [one, "TEASER", later]),
    ];
    const id = await world.post({ to: places });
    await world.at("09:00", id);
    await world.enable(x, false);
    world.engine.fate = ({ channelId }) =>
      channelId === hook ? REFUSED : SENT;
    await world.at("09:30", id);
    expect(world.stateOf(id).deliveries.map((one) => one.status)).toEqual([
      ...["SENT", "FAILED", "FAILED", "SENT"],
    ]);
  });

  it("sends them after their delay, with the link filled in", async () => {
    const id = await world.post({ to: to("blog"), slug: "our-day" });
    const next = await world.at("09:00", id);
    expect(status(id)).toBe("WAITING");
    expect(world.deliveryOf(id, "blog").url).toBe(
      "https://daily.example/our-day",
    );
    expect(next).not.toBeNull();
    await world.at("09:29", id);
    expect(status(id)).toBe("WAITING");
    await world.at("09:30", id);
    expect(world.stateOf(id).status).toBe("PUBLISHED");
    expect(world.engine.arrived[0].input).toMatchObject({
      text: "Read https://daily.example/our-day",
      link: "https://daily.example/our-day",
    });
  });

  it("asks for the link of a main place that gave none", async () => {
    world.engine.fate = () => ({ arrives: true, says: { kind: "sent" } });
    const id = await world.post({ to: to(hook) });
    await world.at("09:00", id);
    expect(world.deliveryOf(id, hook)).toMatchObject({
      status: "NEEDS_ACTION",
      error: expect.stringMatching(/is out, .*paste it here/) as string,
    });
    await world.at(60, id);
    expect(status(id)).toBe("WAITING");
    await world.says(id, hook, "SENT", "https://daily.example/pasted?utm=1");
    await world.at(31, id);
    expect(world.engine.arrived.at(-1)?.input.text).toBe(
      "Read https://daily.example/pasted?utm=1",
    );
    // The main post went out once only.
    expect(world.engine.arrived).toHaveLength(2);
  });

  it("asks for its link, too, if only a copy's own text names it", async () => {
    const letter = await world.channel("substack", "https://a.substack.com");
    const id = await world.post({
      to: [
        [hook, "MAIN"],
        [letter, "COPY", { text: "First at {link}." }],
      ],
    });
    world.engine.fate = () => ({ arrives: true, says: { kind: "sent" } });
    await world.at("09:00", id);
    expect(world.deliveryOf(id, hook)).toMatchObject({
      status: "NEEDS_ACTION",
      error: expect.stringMatching(/gave no link back/) as string,
    });
    expect(status(id, letter)).toBe("QUEUED");
    await world.says(id, hook, "SENT", "https://daily.example/1");
    await world.at(1, id);
    expect(status(id, letter)).toBe("NEEDS_ACTION");
  });

  it("is done with a main place without a link once nobody waits for it", async () => {
    world.engine.fate = () => ({ arrives: true, says: { kind: "sent" } });
    const id = await world.post({ to: to(hook) });
    await world.at("09:00", id);
    await world.says(id, x, "SKIPPED");
    await world.at(1, id);
    expect(world.stateOf(id).status).toBe("PUBLISHED");
    expect(world.deliveryOf(id, hook)).toMatchObject({
      status: "SENT",
      url: null,
    });
  });

  it("asks a person for a place that is published by hand", async () => {
    const letter = await world.channel(
      "substack",
      "https://daily.substack.com",
    );
    const id = await world.post({ to: to(letter) });
    await world.at("09:00", id);
    expect(world.deliveryOf(id, letter)).toMatchObject({
      ...{ status: "NEEDS_ACTION", attempts: 0 },
    });
    expect(world.engine.tries).toEqual([]);
    await world.says(id, letter, "SENT", "https://daily.substack.com/p/a");
    await world.at(30, id);
    expect(world.engine.arrived[0].input.text).toContain("/p/a");
  });

  it("cancels what waits once the article is taken off the blog", async () => {
    const id = await world.post({ to: to("blog") });
    await world.at("09:00", id);
    // Under way at that moment, and it comes back.
    world.engine.fate = async () => {
      const { takeOffBlog } = (
        await import("../../../document-models/post/index.js")
      ).Post.actions;
      const who = { by: { id: "ada" }, at: new Date().toISOString() };
      await world.api.write(id, takeOffBlog(who));
      return NOT_SENT;
    };
    // At once: nothing would make anybody look at it again.
    await world.at("09:30", id);
    expect(status(id)).toBe("SKIPPED");
    expect(world.stateOf(id).status).toBe("PUBLISHED");
    expect(world.engine.arrived).toEqual([]);
  });

  it("cancels a changed teaser, too, that was approved after that", async () => {
    const id = await world.post({ to: to("blog") });
    world.engine.fate = () => REFUSED;
    await world.at("09:00", id);
    await world.at("09:30", id);
    const { editor, author } = PEOPLE;
    const at = new Date().toISOString();
    const { reopenDestination, reviewDestination, takeOffBlog } = Post.actions;
    await world.api.write(
      id,
      reopenDestination({
        ...{ channelId: x, text: "See {link}", by: { id: author }, at },
      }),
      takeOffBlog({ by: { id: editor }, at }),
    );
    // Taken off, it is skipped with the others. Here it had come back since.
    expect(status(id)).toBe("SKIPPED");
    const slotAt = day("10:00");
    const other = await world.post({ to: to("blog"), slotAt });
    await world.at("10:00", other);
    await world.at("10:30", other);
    await world.api.write(
      other,
      reopenDestination({
        ...{ channelId: x, text: "See {link}", by: { id: author }, at },
      }),
    );
    const contentHash = destinationFingerprint(world.stateOf(other), x);
    const review = { channelId: x, verdict: "APPROVE", contentHash } as const;
    await world.api.write(
      other,
      reviewDestination({
        ...{ ...review, rules: world.rulesNow(), by: { id: editor }, at },
      }),
    );
    // A backup, or a colleague's copy, can put the two in any order.
    const found = world.api
      .documents("masthead/post")
      .find(({ header }) => header.id === other)!;
    const { global } = found.state as unknown as { global: object };
    found.state = {
      ...found.state,
      global: { ...global, offBlogAt: at },
    } as typeof found.state;
    const { length } = world.engine.tries;
    await world.at(1, other);
    expect(status(other)).toBe("SKIPPED");
    expect(world.engine.tries).toHaveLength(length);
  });

  it("sends a copy that needs no link at once, and never makes it wait", async () => {
    const id = await world.post({
      to: [
        [hook, "MAIN"],
        [await world.channel("wordpress"), "COPY"],
        [await world.channel("substack", "https://d.substack.com"), "COPY"],
      ],
    });
    world.engine.fate = () => REFUSED;
    await world.at("09:00", id);
    const [main, waiting, byHand] = world.stateOf(id).deliveries;
    expect([main.status, waiting.status, byHand.status]).toEqual([
      ...["FAILED", "WAITING", "NEEDS_ACTION"],
    ]);
  });
});

describe("what still has to hold after the start", () => {
  it("a teaser waits while others can change the publication", async () => {
    const places: Place[] = [
      ["blog", "MAIN"],
      [x, "TEASER", { delayMinutes: 30 }],
    ];
    const id = await world.post({ to: places });
    await world.at("09:00", id);
    const { permissions } = world.api;
    await permissions.setDocumentProtection(world.driveId, false);
    expect(await world.at("09:30", id)).toBe(Date.parse(day("09:31")));
    expect(world.engine.tries).toEqual([]);
    expect(status(id)).toBe("WAITING");
    expect((await world.ledger.held(id))?.passes).toBe(true);
    await permissions.setDocumentProtection(world.driveId, true);
    await world.at("09:40", id);
    expect(status(id)).toBe("SENT");
    expect(await world.ledger.held(id)).toBeUndefined();
  });

  /** A refused text that somebody has changed, and somebody else approved. */
  async function changedText() {
    const id = await sent(REFUSED);
    await changesText(id, x);
    expect(status(id)).toBe("QUEUED");
    return id;
  }
  async function changesText(id: string, channelId: string) {
    const { editor, author } = PEOPLE;
    const at = new Date().toISOString();
    const { reopenDestination, reviewDestination } = Post.actions;
    const change = { channelId, text: "Changed", by: { id: author }, at };
    await world.api.write(id, reopenDestination(change));
    const contentHash = destinationFingerprint(world.stateOf(id), channelId);
    const review = { channelId, verdict: "APPROVE", contentHash } as const;
    const rules = world.rulesNow();
    await world.api.write(
      id,
      reviewDestination({ ...review, rules, by: { id: editor }, at }),
    );
  }

  it("the history is checked once, however many texts were changed", async () => {
    const places = [x, await world.channel("x"), await world.channel("x")];
    world.engine.fate = () => REFUSED;
    const id = await world.post({ to: places.map((one) => [one, "POST"]) });
    await world.at("09:00", id);
    for (const channelId of places) await changesText(id, channelId);
    world.engine.fate = () => SENT;
    world.history.mockClear();
    await world.at("09:05", id);
    expect(world.engine.arrived).toHaveLength(3);
    expect(world.history).toHaveBeenCalledTimes(1);
  });

  it("a changed text needs an approval that counts by today's rules", async () => {
    const id = await changedText();
    const { setMemberRole } = Publication.actions;
    const demoted = setMemberRole({ id: PEOPLE.editor, role: "AUTHOR" });
    await world.api.write(world.publicationId, demoted);
    await world.at(1, id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      status: "FAILED",
      error: expect.stringMatching(/isn't approved any more/) as string,
    });
    expect(world.engine.tries).toHaveLength(1);
  });

  it("a changed text needs a history that is sound", async () => {
    const id = await changedText();
    world.history.mockResolvedValue({ ok: false, reason: "Changed later." });
    await world.at(1, id);
    expect(world.deliveryOf(id, x)).toMatchObject({
      ...{ status: "FAILED", error: "Changed later." },
    });
    expect((await world.ledger.held(id))?.reason).toBe("Changed later.");
    expect(world.engine.tries).toHaveLength(1);
  });

  describe("a changed text whose history can't be read just now", () => {
    const later = "The Switchboard couldn't read all of this post.";

    it("waits, says why after a while, and goes out then", async () => {
      const id = await changedText();
      world.history.mockResolvedValue({ ok: false, later });
      const next = await world.at(1, id);
      expect(next).toBeGreaterThan(Date.now() + 10_000);
      expect(world.deliveryOf(id, x)).toMatchObject({
        ...{ status: "QUEUED", error: null },
      });
      await world.at(2, id);
      expect(world.deliveryOf(id, x)).toMatchObject({
        ...{ status: "QUEUED", error: later },
      });
      expect(await world.ledger.held(id)).toBeUndefined();
      world.history.mockResolvedValue({ ok: true });
      await world.at(1, id);
      expect(status(id)).toBe("SENT");
      expect(world.engine.arrived.at(-1)?.input.text).toBe("Changed");
    });

    it("asks a person two hours after it was due", async () => {
      const id = await changedText();
      world.history.mockResolvedValue({ ok: false, later });
      await world.at("10:59", id);
      expect(status(id)).toBe("QUEUED");
      await world.at("11:01", id);
      expect(world.deliveryOf(id, x)).toMatchObject({
        status: "FAILED",
        error: expect.stringMatching(
          /^This was due on 5 January at 10:00\..*couldn't read the post's history/,
        ) as string,
      });
      expect(world.engine.tries).toHaveLength(1);
    });
  });
});

it("a change of the channel's settings meanwhile changes nothing of the copy", async () => {
  const id = await sent(limited(60), SENT);
  const { updateSettings } = Publication.actions;
  await world.api.write(world.publicationId, updateSettings({ name: "Other" }));
  await world.at(1, id);
  const [copy] = await world.ledger.copiesOf(id, 1);
  expect(copy.copy).toContain("The Daily");
});
