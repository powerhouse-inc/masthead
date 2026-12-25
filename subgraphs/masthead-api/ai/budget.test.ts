import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import {
  createBudget,
  serverBudgetFrom,
  type Budget,
  type PaidCall,
} from "./budget.js";
import { createTooDear } from "./too-dear.js";
import { AI_NAMESPACE, setUpAi, type AiDB } from "./tables.js";

const code = (name: string) => ({ extensions: { code: name } });

const TEXT = { kind: "text", model: "maker/writer" } as const;
const IMAGE = { kind: "image", model: "maker/painter" } as const;
const VIDEO = { kind: "video", model: "maker/filmer" } as const;

const base = createTestRelationalDb();
afterAll(() => base.destroy());

const db = await base.createNamespace<AiDB>(AI_NAMESPACE);
await setUpAi(db);

let at: Date;
let monthlyBudgetUsd: number;
let serverBudgetUsd: number;
let lines: string[];
let budget: Budget;

/** As after a restart: only the tables are left. */
const restart = () =>
  createBudget({
    db,
    now: () => at,
    settings: () =>
      Promise.resolve({
        textModel: null,
        imageModel: null,
        videoModel: null,
        monthlyBudgetUsd,
      }),
    serverBudgetUsd,
    log: (line) => lines.push(line),
    tooDear: createTooDear({
      db,
      now: () => at,
      log: (line) => lines.push(line),
    }),
  });

beforeEach(async () => {
  await db.deleteFrom("spends").execute();
  await db.deleteFrom("too_dear").execute();
  at = new Date("2026-12-25T12:00:00.000Z");
  monthlyBudgetUsd = 20;
  serverBudgetUsd = 50;
  lines = [];
  budget = restart();
});

const later = (hours: number) => {
  at = new Date(at.getTime() + hours * 3_600_000);
};

const atOnce = async (count: number, one: (n: number) => Promise<unknown>) => {
  const tried = await Promise.allSettled(
    Array.from({ length: count }, (_, n) => one(n)),
  );
  return tried.filter(({ status }) => status === "fulfilled").length;
};

describe("reserve", () => {
  it("never passes the publication's limit with ten at once", async () => {
    monthlyBudgetUsd = 1;
    const passed = await atOnce(10, () =>
      budget.reserve("daily", "ada", 0.3, false, IMAGE),
    );
    expect(passed).toBe(3);
    expect((await budget.spending("daily")).reservedUsd).toBe(0.9);
  });

  it("never passes the server's limit with ten publications at once", async () => {
    serverBudgetUsd = 1;
    budget = restart();
    const passed = await atOnce(10, (n) =>
      budget.reserve(`paper-${n}`, "ada", 0.3, false, IMAGE),
    );
    expect(passed).toBe(3);
  });

  it("holds across two processes that share the tables", async () => {
    monthlyBudgetUsd = 1;
    const other = restart();
    const passed = await atOnce(10, (n) =>
      (n % 2 ? budget : other).reserve("daily", "ada", 0.3, false, IMAGE),
    );
    expect(passed).toBe(3);
  });

  it("spends a limit to its last cent, whatever floats make of it", async () => {
    monthlyBudgetUsd = 0.3;
    await budget.reserve("daily", "ada", 0.1, false, IMAGE);
    await budget.reserve("daily", "ada", 0.2, false, IMAGE);
    await expect(
      budget.reserve("daily", "ada", 0.000_001, false, IMAGE),
    ).rejects.toMatchObject(code("AI_BUDGET"));
  });

  it("starts nothing more at the limit, not even what is free", async () => {
    monthlyBudgetUsd = 0;
    await expect(
      budget.reserve("daily", "ada", 0, false, TEXT),
    ).rejects.toMatchObject(code("AI_BUDGET"));
  });

  it("leaves the server's budget out for a publication's own key", async () => {
    serverBudgetUsd = 0;
    budget = restart();
    await budget.reserve("daily", "ada", 1, true, IMAGE);
    await expect(
      budget.reserve("daily", "ada", 1, false, IMAGE),
    ).rejects.toThrow(/MASTHEAD_AI_MONTHLY_USD/);
  });

  it("counts an own key toward the publication's month", async () => {
    monthlyBudgetUsd = 1;
    await budget.reserve("daily", "ada", 1, true, IMAGE);
    await expect(
      budget.reserve("daily", "ada", 0.1, true, IMAGE),
    ).rejects.toThrow(/budget of \$1\.00/);
  });

  it.each([NaN, Infinity, -1])("refuses %s as a price", async (max) => {
    await expect(
      budget.reserve("daily", "ada", max, false, IMAGE),
    ).rejects.toThrow();
    expect(await db.selectFrom("spends").selectAll().execute()).toEqual([]);
  });

  it.each([NaN, Infinity, -1])("takes a limit of %s as 0", async (limit) => {
    monthlyBudgetUsd = limit;
    await expect(
      budget.reserve("daily", "ada", 0.01, false, IMAGE),
    ).rejects.toMatchObject(code("AI_BUDGET"));
  });

  it("starts again with the calendar month in UTC", async () => {
    monthlyBudgetUsd = 1;
    at = new Date("2026-12-31T23:59:59.999Z");
    const late = await budget.reserve("daily", "ada", 1, false, IMAGE);
    at = new Date("2027-01-01T00:00:00.000Z");
    const next = await budget.reserve("daily", "ada", 1, false, IMAGE);
    // What was started in December counts for December.
    await late.settle(0.5);
    await next.release();
    expect(await budget.spending("daily")).toMatchObject({
      month: "2027-01",
      usedUsd: 0,
      reservedUsd: 0,
    });
  });

  it("allows 40 texts an hour for each person, in all publications", async () => {
    monthlyBudgetUsd = 1000;
    const passed = await atOnce(45, (n) =>
      budget.reserve(`paper-${n % 3}`, "ada", 0.01, true, TEXT),
    );
    expect(passed).toBe(40);
    await budget.reserve("paper-0", "bo", 0.01, true, TEXT);
    await budget.reserve("paper-0", "ada", 0.01, true, IMAGE);
    later(1.01);
    await budget.reserve("paper-0", "ada", 0.01, true, TEXT);
  });
});

describe("a reservation", () => {
  it("counts at its maximum until it is settled at what it cost", async () => {
    const one = await budget.reserve("daily", "ada", 1, false, IMAGE);
    expect(await budget.spending("daily")).toMatchObject({
      usedUsd: 0,
      reservedUsd: 1,
    });
    await one.settle(0.04);
    expect(await budget.spending("daily")).toMatchObject({
      usedUsd: 0.04,
      reservedUsd: 0,
    });
  });

  it("counts for nothing once it is released", async () => {
    const one = await budget.reserve("daily", "ada", 1, false, IMAGE);
    await one.release();
    expect(await budget.spending("daily")).toMatchObject({
      usedUsd: 0,
      reservedUsd: 0,
    });
  });

  it("is closed once: whatever comes after it changes nothing", async () => {
    const one = await budget.reserve("daily", "ada", 1, false, IMAGE);
    await one.settle(0.5);
    await one.release();
    await one.settle(0.1);
    expect((await budget.spending("daily")).usedUsd).toBe(0.5);
  });

  it.each([null, NaN, -1, Infinity])(
    "counts at its maximum for a cost of %s",
    async (cost) => {
      const one = await budget.reserve("daily", "ada", 1, false, IMAGE);
      await one.settle(cost);
      expect((await budget.spending("daily")).usedUsd).toBe(1);
    },
  );

  it("counts in full, and says so, if it cost more than its maximum", async () => {
    const one = await budget.reserve("daily", "ada", 1, false, IMAGE);
    await one.settle(19.5);
    expect((await budget.spending("daily")).usedUsd).toBe(19.5);
    expect(lines).toEqual([expect.stringMatching(/more than/)]);
    await expect(
      budget.reserve("daily", "ada", 1, false, IMAGE),
    ).rejects.toMatchObject(code("AI_BUDGET"));
  });

  it("left open by a crash is settled at its maximum after a day", async () => {
    await budget.reserve("daily", "ada", 1, false, IMAGE);
    budget = restart();
    later(23);
    expect(await budget.spending("daily")).toMatchObject({
      usedUsd: 0,
      reservedUsd: 1,
    });
    later(2);
    expect(await budget.spending("daily")).toMatchObject({
      usedUsd: 1,
      reservedUsd: 0,
    });
  });

  it("still takes what a video cost when that is known only days later", async () => {
    const { id } = await budget.reserve("daily", "ada", 1, false, VIDEO);
    later(48);
    expect((await budget.spending("daily")).usedUsd).toBe(1);
    await restart().open(id).settle(0.4);
    expect((await budget.spending("daily")).usedUsd).toBe(0.4);
    await restart().open(id).release();
    expect((await budget.spending("daily")).usedUsd).toBe(0.4);
  });

  it("stays open, and doesn't throw, when the database fails", async () => {
    const one = await budget.reserve("daily", "ada", 1, false, IMAGE);
    vi.spyOn(db, "updateTable").mockImplementationOnce(() => {
      throw new Error("gone");
    });
    await one.settle(0.1);
    expect(lines).toHaveLength(1);
    expect((await budget.spending("daily")).reservedUsd).toBe(1);
  });
});

describe("typical", () => {
  const spend = async (
    actual: number | null,
    more: {
      max?: number;
      publication?: string;
      call?: PaidCall;
      isTypical?: boolean;
    } = {},
  ) => {
    const { max = 1, publication = "daily", call = IMAGE, isTypical } = more;
    later(0.001);
    const one = await budget.reserve(publication, "ada", max, true, call);
    await one.settle(actual, isTypical);
  };

  it("has the last 20 calls of a publication with a model, newest first", async () => {
    monthlyBudgetUsd = 1000;
    for (let n = 1; n <= 22; n++) await spend(n / 100, { max: 2 });
    await spend(0.9, { publication: "weekly" });
    await spend(0.9, { call: VIDEO });
    const found = await budget.typical("daily", IMAGE);
    expect(found).toHaveLength(20);
    expect(found[0]).toEqual({ usd: 0.22, maxUsd: 2 });
    expect(found[19]).toEqual({ usd: 0.03, maxUsd: 2 });
  });

  it("leaves out what says nothing about the usual price", async () => {
    await spend(null);
    await spend(0.5, { isTypical: false });
    const refused = await budget.reserve("daily", "ada", 1, true, IMAGE);
    await refused.release();
    await budget.reserve("daily", "ada", 1, true, IMAGE);
    later(25);
    await budget.spending("daily");
    expect(await budget.typical("daily", IMAGE)).toEqual([]);
  });
});

describe("spending", () => {
  it("gives a publication its own month, and not the server's", async () => {
    serverBudgetUsd = 2;
    budget = restart();
    const one = await budget.reserve("daily", "ada", 1, false, IMAGE);
    await one.settle(0.25);
    await budget.reserve("daily", "ada", 0.5, false, VIDEO);
    await budget.reserve("weekly", "bo", 1, false, IMAGE);
    expect(await budget.spending("daily")).toEqual({
      month: "2026-12",
      usedUsd: 0.25,
      reservedUsd: 0.5,
      limitUsd: 20,
      serverLimitReached: false,
    });
    await budget.reserve("weekly", "bo", 0.25, false, IMAGE);
    expect((await budget.spending("daily")).serverLimitReached).toBe(true);
  });
});

describe("serverBudgetFrom", () => {
  it("is 50 dollars unless it is set", () => {
    expect(serverBudgetFrom({})).toBe(50);
    expect(serverBudgetFrom({ MASTHEAD_AI_MONTHLY_USD: " " })).toBe(50);
    expect(serverBudgetFrom({ MASTHEAD_AI_MONTHLY_USD: "0" })).toBe(0);
    expect(serverBudgetFrom({ MASTHEAD_AI_MONTHLY_USD: "12.5" })).toBe(12.5);
  });

  it.each(["$50", "-1", "Infinity"])("refuses %s", (value) => {
    expect(() => serverBudgetFrom({ MASTHEAD_AI_MONTHLY_USD: value })).toThrow(
      /number of dollars/,
    );
  });
});
