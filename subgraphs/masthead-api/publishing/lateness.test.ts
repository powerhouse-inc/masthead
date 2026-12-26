/**
 * Nothing goes late by surprise. Two hours after its time a place goes only if a
 * person says so, whatever has happened in between: a crash at any step, a stop,
 * an engine that is off, a line, or tries that failed.
 */
import { Post } from "../../../document-models/post/index.js";
import { PEOPLE, testDatabase } from "../testing.js";
import { relationalLedger } from "./ledger.js";
import { createPublisher } from "./publisher.js";
import { publishingTables } from "./tables.js";
import {
  createWorld,
  day,
  limited,
  NOT_SENT,
  SENT,
  unclear,
  type Place,
  type World,
} from "./testing.js";

let world: World;
let x: string;
let hook: string;
let letter: string;
const log = vi.spyOn(console, "error");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  log.mockImplementation(() => {});
  world = await createWorld();
  x = await world.channel("x");
  hook = await world.channel("webhook");
  letter = await world.channel("substack", "https://daily.substack.com");
});
afterEach(() => {
  vi.useRealTimers();
  log.mockReset();
});

const HOUR = 60;
const DUE = /^This was due on 5 January at 10:00\. It wasn't sent, because /;
const alone = () => world.post({ to: [[x, "POST"]] });
const said = (id: string, channelId = x) => world.deliveryOf(id, channelId);

/** So many minutes after 09:00, and a few looks more. */
async function back(id: string, minutes: number) {
  vi.setSystemTime(Date.parse(day("09:00")) + minutes * 60_000);
  for (let n = 0; n < 4; n++) await world.at(n, id);
}

/** Due at 09:00, not sent, and a person decides. Then it goes. */
async function isAsked(id: string, channelId = x, due = DUE) {
  expect(said(id, channelId)).toMatchObject({
    status: "FAILED",
    error: expect.stringMatching(due) as string,
  });
  const { length } = world.engine.arrived;
  await world.at(30, id);
  expect(world.engine.arrived).toHaveLength(length);
  world.engine.fate = () => SENT;
  world.engine.isOn = true;
  await world.says(id, channelId, "QUEUED");
  await world.at(1, id);
  expect(said(id, channelId).status).toBe("SENT");
  expect(world.engine.arrived).toHaveLength(length + 1);
}

/** The post waits in its channel's line. */
async function inLine(...ids: string[]) {
  const { promise, resolve } = Promise.withResolvers<void>();
  world.engine.turn = () => promise;
  world.clock("09:00");
  for (const id of ids) {
    await world.publisher.look(id);
    await vi.waitFor(async () =>
      expect((await world.row(id, x)).state).toBe("handed"),
    );
  }
  return () => {
    world.engine.turn = () => Promise.resolve();
    resolve();
  };
}

/** The process dies when it is about to change a row to this state. */
async function diesAt(state: "claimed" | "handed" | "known", id: string) {
  const change = world.ledger.change.bind(world.ledger);
  const spy = vi.spyOn(world.ledger, "change");
  let isDead = false;
  spy.mockImplementation((row, next) => {
    if (next.state === state) isDead = true;
    return isDead ? new Promise(() => {}) : change(row, next);
  });
  void world.publisher.look(id);
  await vi.waitFor(() => expect(isDead).toBe(true));
  spy.mockRestore();
  world.restart();
}

describe("a place that was on its way", () => {
  it("in its channel's line, when the process was killed", async () => {
    const id = await alone();
    await inLine(id);
    world.engine.turn = () => Promise.resolve();
    world.restart();
    await back(id, 72 * HOUR);
    expect(world.engine.arrived).toEqual([]);
    await isAsked(id);
  });

  it("in that line, when the Switchboard was stopped in good order", async () => {
    let isOn = true;
    world.publisher = createPublisher(world.parts, () => isOn);
    const id = await alone();
    const goOn = await inLine(id);
    isOn = false;
    goOn();
    await world.publisher.idle();
    world.restart();
    await back(id, 72 * HOUR);
    await isAsked(id);
  });

  it("claimed late, killed, and then the engine is off", async () => {
    world.engine.isOn = false;
    const id = await alone();
    await world.at("09:00", id);
    world.engine.isOn = true;
    world.clock("10:55");
    await diesAt("handed", id);
    world.engine.isOn = false;
    await world.at("10:57", id);
    expect(said(id).status).toBe("QUEUED");
    world.engine.isOn = true;
    await back(id, 230);
    await isAsked(id);
  });

  it("not sent, and killed before that was noted", async () => {
    const id = await alone();
    world.engine.fate = () => NOT_SENT;
    world.clock("09:00");
    await diesAt("known", id);
    world.engine.fate = () => SENT;
    await back(id, 72 * HOUR);
    expect(world.engine.arrived).toEqual([]);
    await isAsked(id);
  });

  it("not sent at 10:59, and then an outage", async () => {
    world.engine.isOn = false;
    const id = await alone();
    await world.at("09:00", id);
    world.engine.isOn = true;
    world.engine.fate = () => NOT_SENT;
    await world.at("10:59", id);
    expect(said(id).status).toBe("QUEUED");
    world.engine.fate = () => SENT;
    world.restart();
    await back(id, 235);
    await isAsked(id);
  });

  it("behind a send that hangs, until somebody restarts the Switchboard", async () => {
    const first = await alone();
    const second = await alone();
    await inLine(first, second);
    world.clock("10:01");
    await world.publisher.look(second);
    expect(said(second).error).toMatch(/for more than an hour/);
    world.engine.turn = () => Promise.resolve();
    world.restart();
    await back(second, 6 * HOUR);
    await isAsked(second);
  });

  it("not sent at each look, with outages of just under two hours", async () => {
    const id = await alone();
    world.engine.fate = () => NOT_SENT;
    await world.at("09:00", id);
    for (const time of ["10:55", "12:50", "14:45"]) {
      world.restart();
      await world.at(time, id);
    }
    world.engine.fate = () => SENT;
    world.restart();
    await back(id, 460);
    await isAsked(id);
    expect(world.engine.tries.length).toBeLessThan(5);
  });

  it("handed over at the moment of a backup, and overlooked after the restore", async () => {
    const id = await alone();
    await inLine(id);
    world.engine.turn = () => Promise.resolve();
    world.restart();
    await back(id, 26 * HOUR);
    await isAsked(id);
  });
});

describe("the same with other causes", () => {
  it("a post that started late counts from the time that people chose", async () => {
    const id = await alone();
    world.clock("10:55");
    await diesAt("handed", id);
    expect(world.stateOf(id).publishingStartedAt).toMatch(/T10:55/);
    await back(id, 230);
    await isAsked(id);
  });

  it("a channel that said when to come back, days before anybody read it", async () => {
    const id = await alone();
    world.engine.fate = () => limited(90);
    world.clock("09:00");
    await diesAt("known", id);
    world.engine.fate = () => SENT;
    await back(id, 72 * HOUR);
    await isAsked(id, x, /^This was due on 5 January at 10:01\. /);
  });

  it("but in time, it goes when the channel wants it", async () => {
    const id = await alone();
    world.engine.fate = () => limited(110 * 60);
    await world.at("09:00", id);
    world.engine.fate = () => SENT;
    await world.at("10:51", id);
    expect(said(id).status).toBe("SENT");
  });

  it("a person's word, and then an outage", async () => {
    const id = await alone();
    world.engine.fate = () => ({
      arrives: false,
      says: { kind: "refused", reason: "Too long." },
    });
    await world.at("09:00", id);
    world.clock("13:00");
    await world.says(id, x, "QUEUED");
    await diesAt("handed", id);
    await back(id, 6 * HOUR + 1);
    await isAsked(id, x, /^This was due on 5 January at 14:00\. /);
  });

  it("an article isn't put on the blog days later", async () => {
    const id = await world.post({ to: [["blog", "MAIN"]] });
    const { says } = world.blog;
    world.blog.says = () => {
      throw new Error("the process is gone");
    };
    await world.at("09:00", id);
    expect((await world.row(id, "blog")).state).toBe("handed");
    world.blog.says = says;
    const { length } = world.blog.asked;
    world.restart();
    await back(id, 72 * HOUR);
    expect(world.blog.asked).toHaveLength(length);
    expect(said(id, "blog")).toMatchObject({
      status: "UNCLEAR",
      error: expect.stringMatching(/more than two hours later/) as string,
    });
    await world.says(id, "blog", "QUEUED");
    await world.at(1, id);
    expect(said(id, "blog").status).toBe("SENT");
  });
});

describe("a teaser", () => {
  const to = (main: string, delayMinutes = 10): Place[] => [
    [main, "MAIN"],
    [x, "TEASER", { delayMinutes }],
  ];

  it("counts from when its main post went out, and not from when that was read", async () => {
    const id = await world.post({ to: to(hook) });
    world.clock("09:00");
    await diesAt("known", id);
    await back(id, 72 * HOUR);
    expect(said(id, hook)).toMatchObject({
      status: "SENT",
      at: expect.stringMatching(/^2099-01-05T09:00/) as string,
    });
    expect(world.engine.arrived).toHaveLength(1);
    await isAsked(id, x, /^This was due on 5 January at 10:10\. /);
  });

  it("goes at its delay after that, if there is still time", async () => {
    const id = await world.post({ to: to(hook, 60) });
    world.clock("09:00");
    await diesAt("known", id);
    await world.at("09:50", id);
    expect(said(id, hook).status).toBe("SENT");
    expect(said(id).status).toBe("WAITING");
    await world.at("10:01", id);
    expect(said(id).status).toBe("SENT");
  });

  it("counts from the saved link of what a person has published", async () => {
    const id = await world.post({ to: to(letter) });
    await world.at("09:00", id);
    expect(said(id, letter).status).toBe("NEEDS_ACTION");
    world.clock("16:00");
    const url = "https://daily.substack.com/p/1";
    await world.says(id, letter, "SENT", url);
    await world.at("16:11", id);
    expect(said(id).status).toBe("SENT");
  });

  it("asks if the main post is out for hours when its link is pasted", async () => {
    const id = await world.post({ to: to(hook) });
    world.engine.fate = () => ({ arrives: true, says: { kind: "sent" } });
    await world.at("09:00", id);
    expect(said(id, hook).status).toBe("NEEDS_ACTION");
    world.clock("16:00");
    await world.says(id, hook, "SENT", "https://hook.example/1");
    await world.at("16:11", id);
    expect(said(id).error).toMatch(/at 10:10\. .*link came too late/);
    expect(world.engine.arrived).toHaveLength(1);
  });

  it("asks, too, if nobody knew for hours that the main post is out", async () => {
    const id = await world.post({ to: to(hook) });
    world.engine.fate = () => unclear(true);
    await world.at("09:00", id);
    world.clock("16:00");
    await world.says(id, hook, "SENT", "https://hook.example/1");
    await world.at("16:11", id);
    expect(said(id).error).toMatch(/at 10:10\. .*link came too late/);
  });
});

describe("a seal that was given up on, and comes through after the next one", () => {
  const { author } = PEOPLE;
  const now = () => new Date().toISOString();
  const texts = () => world.engine.arrived.map(({ input }) => input.text);
  async function changeText(id: string, text: string) {
    vi.setSystemTime(Date.now() + 1000);
    await world.api.write(
      id,
      Post.actions.editDestination({
        ...{ channelId: x, text },
        ...{ by: { id: author }, at: now() },
      }),
    );
    if (world.stateOf(id).status === "DRAFT") {
      await world.api.write(
        id,
        Post.actions.submit({ by: { id: author }, at: now() }),
      );
    }
    await world.approve(id);
  }

  it("changes nothing of what was approved", async () => {
    const id = await world.post({ to: [[x, "POST", { text: "old" }]] });
    const seal = world.ledger.seal.bind(world.ledger);
    let late = () => Promise.resolve();
    vi.spyOn(world.ledger, "seal").mockImplementationOnce((rows) => {
      late = () => seal(rows);
      return Promise.reject(new Error("took longer than 30000 ms"));
    });
    await world.at("09:00", id).catch(() => {});
    expect(world.stateOf(id).status).toBe("APPROVED");
    await changeText(id, "new");
    await world.schedule(id, day("09:05"));
    // It starts, and the engine is off for a moment.
    world.engine.isOn = false;
    await world.at("09:05", id);
    expect(world.stateOf(id).status).toBe("PUBLISHING");
    await late();
    world.engine.isOn = true;
    await world.at("09:06", id);
    expect(texts()).toEqual(["new"]);
  });

  it("also with the real ledger, and for a teaser that waits", async () => {
    let go = () => {};
    const slow = new Promise<void>((resolve) => (go = resolve));
    const late = relationalLedger(async () => {
      await slow;
      return publishingTables(testDatabase);
    }, 100);
    const good = world.parts.ledger;
    world.parts.ledger = { ...good, seal: (rows) => late.seal(rows) };
    world.publisher = createPublisher(world.parts);
    const id = await world.post({
      to: [
        [hook, "MAIN", { text: "main" }],
        [x, "TEASER", { text: "The OLD price {link}", delayMinutes: 60 }],
      ],
    });
    await expect(world.at("09:00", id)).rejects.toThrow("took longer");
    world.parts.ledger = good;
    world.publisher = createPublisher(world.parts);
    await changeText(id, "The NEW price {link}");
    await world.schedule(id, day("09:05"));
    await world.at("09:05", id);
    const { length } = await good.copiesOf(id, 1);
    go();
    await vi.waitFor(async () =>
      expect((await good.copiesOf(id, 1)).length).toBeGreaterThan(length),
    );
    await world.at("10:06", id);
    expect(texts().at(-1)).toMatch(/^The NEW price https/);
  });

  it("before the rows are there, the right one is found all the same", async () => {
    const id = await world.post({ to: [[x, "POST", { text: "old" }]] });
    const seal = world.ledger.seal.bind(world.ledger);
    let late = () => Promise.resolve();
    vi.spyOn(world.ledger, "seal").mockImplementationOnce((rows) => {
      late = () => seal(rows);
      return Promise.reject(new Error("took longer than 30000 ms"));
    });
    await world.at("09:00", id).catch(() => {});
    await changeText(id, "new");
    await world.schedule(id, day("09:05"));
    const begin = vi.spyOn(world.ledger, "begin");
    begin.mockRejectedValueOnce(new Error("the process is gone"));
    await world.at("09:05", id).catch(() => {});
    expect(world.stateOf(id).status).toBe("PUBLISHING");
    await late();
    await world.at("09:06", id);
    expect(texts()).toEqual(["new"]);
  });

  it("is refused if a row names it all the same", async () => {
    world.engine.isOn = false;
    const id = await world.post({ to: [[x, "POST", { text: "new" }]] });
    await world.at("09:00", id);
    const [copy] = await world.ledger.copiesOf(id, 1);
    const other = { ...copy, id: crypto.randomUUID(), content_hash: "other" };
    await world.ledger.seal([other]);
    await world.ledger.change(await world.row(id, x), { copy_id: other.id });
    world.engine.isOn = true;
    await world.at("09:01", id);
    expect(world.engine.tries).toEqual([]);
    expect(said(id)).toMatchObject({
      status: "FAILED",
      error: expect.stringMatching(/isn't the one that was approved/) as string,
    });
  });
});
