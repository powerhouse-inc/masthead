/**
 * What counts is the post and the channel, and not the round. As long as nobody
 * knows for certain what became of an earlier send, no other one begins without
 * a person's word, whichever way the post has got there. `docs/publishing.md`
 * lists the ways.
 */
import { Post } from "../../../document-models/post/index.js";
import { PEOPLE, refusal, testDatabase } from "../testing.js";
import { startPublishing, stopPublishing, type Host } from "./runtime.js";
import type { Scheduler } from "./scheduler.js";
import {
  askLater,
  createWorld,
  day,
  REFUSED,
  SENT,
  unclear,
  type Fate,
  type Place,
  type World,
} from "./testing.js";

vi.mock("./files.js", async (original) => ({
  ...(await original()),
  fetchPublic: (url: string) =>
    Promise.resolve({ answer: new Response("ok"), url }),
}));

const { editor, author } = PEOPLE;
const { actions } = Post;
let world: World;
let x: string;
let hook: string;
let scheduler: Scheduler;
const host = { relationalDb: testDatabase } as unknown as Host;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  world = await createWorld();
  x = await world.channel("x");
  hook = await world.channel("webhook");
  world.engine.accounts.set(x, "@ada");
  scheduler = await startPublishing(host, world.parts);
});
afterEach(async () => {
  await stopPublishing();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const who = (id: string) => ({ by: { id }, at: new Date().toISOString() });
const said = (id: string, channelId = x) => world.deliveryOf(id, channelId);
const seen = (postId: string, channelId = x) => ({
  ...{ postId, channelId },
  seenAt: said(postId, channelId).at,
});
const run = async (name: string, args: object) => {
  const answer = await world.api.run(name, { ...args }, editor);
  await settle();
  return answer;
};
/** Whatever goes on by itself, without a call that hangs. */
const settle = async () => {
  for (let n = 0; n < 150; n++) await new Promise((go) => setImmediate(go));
};
const look = async (id: string, minutes = 1) => {
  world.clock(minutes);
  await scheduler.wake(id);
  await settle();
};
const onX = () =>
  world.engine.arrived.filter(({ channelId }) => channelId === x).length;
const triesOnX = () =>
  world.engine.tries.filter(({ channelId }) => channelId === x).length;

/** The first send hangs for more than an hour, and nobody waits any more. */
async function hangs(to: Place[] = [[x, "POST"]]) {
  const id = await world.post({ to });
  const first = Promise.withResolvers<Fate>();
  let count = 0;
  world.engine.fate = ({ channelId }) =>
    channelId === x && count++ === 0 ? first.promise : SENT;
  world.clock("09:00");
  await scheduler.wake(id);
  await vi.waitFor(() => expect(triesOnX()).toBe(1));
  world.clock("10:01");
  await scheduler.wake(id);
  expect(said(id).status).toBe("UNCLEAR");
  const comesBack = async (fate: Fate) => {
    first.resolve(fate);
    await settle();
  };
  return { id, comesBack };
}
const leaveOut = async (id: string, channelId = x) => {
  await run("mastheadSkipDelivery", seen(id, channelId));
};
/** The draft is reviewed again, and gets a time a few minutes from now. */
async function anew(
  id: string,
  ...before: Parameters<World["api"]["write"]>[1][]
) {
  world.clock(1);
  if (before.length > 0) await world.api.write(id, ...before);
  world.clock(1);
  await world.api.write(id, actions.submit(who(author)));
  world.clock(1);
  await world.approve(id);
  await world.schedule(id, new Date(Date.now() + 60_000).toISOString());
  await look(id, 2);
}
/** Nothing goes, however often it is looked at, and a person is asked. */
async function isAsked(id: string, words: RegExp, channelId = x) {
  const { length } = world.engine.tries;
  for (let n = 0; n < 3; n++) await look(id, 20);
  expect(world.engine.tries).toHaveLength(length);
  expect(said(id, channelId)).toMatchObject({
    status: "UNCLEAR",
    error: expect.stringMatching(words) as string,
  });
}
const pageOf = async (id: string, channelId = x) => {
  const { deliveries } = await world.api.run<{
    deliveries: {
      channelId: string;
      canRetry: boolean;
      canSkip: boolean;
      canConfirm: boolean;
      stillWaiting: string | null;
    }[];
  }>("mastheadDeliveries", { postId: id }, editor);
  return deliveries.find((one) => one.channelId === channelId)!;
};

const isRefused = (id: string) =>
  expect(run("mastheadRetryDelivery", seen(id))).rejects.toMatchObject(
    refusal("STILL_WAITING", /still waiting for it/),
  );

const MAY_BE =
  /^An earlier version of this post may be out here.*Look at the channel/;
const IS_OUT = /^An earlier version of this post is out here/;

describe("after a send that hangs was left out, nothing goes again", () => {
  it("once the post is approved anew, before or after the first one arrives", async () => {
    const { id, comesBack } = await hangs();
    await leaveOut(id);
    expect(world.stateOf(id).status).toBe("DRAFT");
    await anew(id);
    await isAsked(id, MAY_BE);
    // It can still arrive, so nobody can have looked for good.
    expect(await pageOf(id)).toMatchObject({
      ...{ canRetry: false, canSkip: true, canConfirm: true },
      stillWaiting: expect.stringMatching(/still waiting for it/) as string,
    });
    await isRefused(id);
    await comesBack(SENT);
    expect(onX()).toBe(1);
    await isAsked(id, IS_OUT);
    expect(await pageOf(id)).toMatchObject({
      ...{ canRetry: true, stillWaiting: null },
    });
    // It is the same text for them, and they say so.
    await run("mastheadConfirmDelivery", seen(id));
    expect(world.stateOf(id).status).toBe("PUBLISHED");
    expect(onX()).toBe(1);
  });

  it("if it arrives before that", async () => {
    const { id, comesBack } = await hangs();
    await leaveOut(id);
    await comesBack(SENT);
    await anew(id);
    await isAsked(id, IS_OUT);
    // They have taken the old one down there, and want the new one.
    await run("mastheadRetryDelivery", seen(id));
    expect(said(id).status).toBe("SENT");
    expect(onX()).toBe(2);
  });

  it("nor after it was archived and brought back", async () => {
    const { id, comesBack } = await hangs();
    await leaveOut(id);
    await world.api.write(id, actions.archive(who(editor)));
    world.clock(1);
    await anew(id, actions.restore(who(editor)));
    await isAsked(id, MAY_BE);
    await comesBack(SENT);
    await isAsked(id, IS_OUT);
    expect(onX()).toBe(1);
  });

  it("nor after the place was taken out and put back, with a round between", async () => {
    const { id, comesBack } = await hangs();
    await leaveOut(id);
    const to = (...channels: string[]) =>
      actions.setDestinations({
        destinations: channels.map((channelId) => ({
          ...{ channelId, role: "POST" as const, delayMinutes: 0 },
        })),
        ...who(author),
      });
    world.engine.fate = () => REFUSED;
    await anew(id, to(hook));
    expect(world.stateOf(id).publishRound).toBe(2);
    await leaveOut(id, hook);
    expect(world.stateOf(id).status).toBe("DRAFT");
    await anew(id, to(x, hook));
    expect(world.stateOf(id).publishRound).toBe(3);
    await isAsked(id, MAY_BE);
    await comesBack(SENT);
    await isAsked(id, IS_OUT);
    expect(onX()).toBe(1);
  });

  it("nor in the round after the next one", async () => {
    const { id, comesBack } = await hangs();
    for (let n = 0; n < 2; n++) {
      await leaveOut(id);
      expect(world.stateOf(id)).toMatchObject({
        status: "DRAFT",
        returnReason: expect.stringMatching(/may be out/) as string,
      });
      await anew(id);
      await isAsked(id, MAY_BE);
    }
    await comesBack(SENT);
    await isAsked(id, IS_OUT);
    await leaveOut(id);
    expect(world.stateOf(id).returnReason).toMatch(/is out/);
    await anew(id);
    await isAsked(id, IS_OUT);
    expect(onX()).toBe(1);
  });

  it("nor if its channel was off at the start", async () => {
    const { id } = await hangs();
    await leaveOut(id);
    await world.enable(x, false);
    await anew(id);
    await isAsked(id, MAY_BE);
  });

  it("nor after a restart, whatever the engine knows of it by then", async () => {
    for (const isEarlier of [true, false]) {
      const { id } = await hangs();
      await leaveOut(id);
      const again = async () => {
        await stopPublishing();
        world.restart();
        scheduler = await startPublishing(host, world.parts);
      };
      if (isEarlier) await again();
      const tries = triesOnX();
      await anew(id);
      if (!isEarlier) await again();
      await isAsked(id, MAY_BE);
      // The process that made the call is gone, so now they can have looked.
      expect(await pageOf(id)).toMatchObject({
        ...{ canRetry: true, stillWaiting: null },
      });
      await run("mastheadRetryDelivery", seen(id));
      expect(said(id).status).toBe("SENT");
      expect(triesOnX()).toBe(tries + 1);
      expect(world.engine.tries.at(-1)?.input.repeat).toBe(true);
      world.engine.tries.length = 0;
      world.engine.arrived.length = 0;
      world.clock("08:00");
    }
  });
});

describe("the same after a send that has ended", () => {
  it("unclear, and left out: a person looks before the next one goes", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = () => unclear(true);
    await world.at("09:00", id);
    await leaveOut(id);
    world.engine.fate = () => SENT;
    await anew(id);
    await isAsked(id, MAY_BE);
    expect(said(id).error).toMatch(/tried on 5 January at 10:00, as @ada/);
    await run("mastheadConfirmDelivery", seen(id));
    expect(onX()).toBe(1);
  });

  it("the engine finds out later that it had arrived", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = () => askLater(true);
    const { outcome } = world.engine;
    Object.assign(world.engine, {
      outcome: () =>
        Promise.resolve({ kind: "unclear", reason: "The journal is busy." }),
    });
    await world.at("09:00", id);
    await look(id);
    expect(said(id).status).toBe("UNCLEAR");
    await leaveOut(id);
    world.engine.fate = () => SENT;
    await anew(id);
    await isAsked(id, MAY_BE);
    Object.assign(world.engine, { outcome });
    await run("mastheadRetryDelivery", seen(id));
    await isAsked(id, IS_OUT);
    expect(onX()).toBe(1);
    // Now they know, and want it all the same.
    await run("mastheadRetryDelivery", seen(id));
    expect(said(id).status).toBe("SENT");
    expect(onX()).toBe(2);
  });

  it("refused for certain: it goes by itself", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = () => REFUSED;
    await world.at("09:00", id);
    await leaveOut(id);
    world.engine.fate = () => SENT;
    await anew(id);
    expect(said(id).status).toBe("SENT");
    expect(onX()).toBe(1);
  });

  it("a teaser that waits for its main post is asked about at once", async () => {
    const id = await world.post({
      to: [
        [hook, "MAIN"],
        [x, "TEASER"],
      ],
    });
    // The main post is refused, and only its teaser was sent, by an old copy.
    world.engine.fate = () => REFUSED;
    await world.at("09:00", id);
    await world.ledger.change(await world.row(id, x), {
      ...{ state: "known", unsure: true, sends: 1 },
      result: JSON.stringify({ kind: "unclear", reason: "No answer." }),
      handed_at: day("09:00"),
    });
    await leaveOut(id, hook);
    world.engine.fate = () => SENT;
    await anew(id);
    expect(said(id, hook).status).toBe("SENT");
    await isAsked(id, MAY_BE);
  });

  it("on the blog, too, where it is sent again", async () => {
    const { says } = world.blog;
    world.blog.says = () => ({ kind: "unclear", reason: "No answer." });
    const id = await world.post({ to: [["blog", "MAIN"]] });
    await world.at("09:00", id);
    expect(said(id, "blog").status).toBe("UNCLEAR");
    await leaveOut(id, "blog");
    world.blog.says = says;
    await anew(id);
    await isAsked(id, /was taken off the blog/, "blog");
    await run("mastheadRetryDelivery", seen(id, "blog"));
    expect(said(id, "blog").status).toBe("SENT");
  });
});

describe("a person's word", () => {
  it("doesn't count while the call can still arrive, also in the same round", async () => {
    const { id, comesBack } = await hangs();
    await isRefused(id);
    expect(await pageOf(id)).toMatchObject({ canRetry: false });
    expect(said(id).status).toBe("UNCLEAR");
    await comesBack(unclear(false));
    expect(await pageOf(id)).toMatchObject({ canRetry: true });
    await run("mastheadRetryDelivery", seen(id));
    expect(said(id).status).toBe("SENT");
    expect(onX()).toBe(1);
  });

  it("is refused by the publisher as well, if it got through all the same", async () => {
    const { id, comesBack } = await hangs();
    await world.says(id, x, "QUEUED");
    await isAsked(id, /hasn't ended yet/);
    await comesBack(SENT);
    expect(said(id).status).toBe("SENT");
    expect(onX()).toBe(1);
  });

  it("is needed for each repeat, whatever the post says by itself", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = () => unclear(true);
    await world.at("09:00", id);
    world.engine.fate = () => SENT;
    // As a row could be that was changed by anything but a person's word.
    await world.ledger.change(await world.row(id, x), {
      ...{ state: "ready", token: null, word_at: null, due_at: day("09:01") },
    });
    await world.api.write(
      id,
      actions.recordDelivery({
        ...{ channelId: x, status: "QUEUED", attempts: 1, at: day("09:01") },
      }),
    );
    await isAsked(id, /^An earlier try may have gone out.*Look at the channel/);
    expect(onX()).toBe(1);
  });

  it("isn't guessed from an engine that can't say", async () => {
    const id = await world.post({ to: [[x, "POST"]] });
    world.engine.fate = () => unclear(false);
    await world.at("09:00", id);
    world.engine.isOn = false;
    expect(await pageOf(id)).toMatchObject({
      ...{ canRetry: true, stillWaiting: null },
    });
  });
});
