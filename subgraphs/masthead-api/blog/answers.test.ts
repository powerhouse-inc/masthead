import { createAnswers, createBuffers } from "./answers.js";

const sleep = (ms: number) => new Promise((go) => setTimeout(go, ms));

describe("the answers with files", () => {
  it("are so many at once, and one that ends makes room", () => {
    const answers = createAnswers({ most: 2, stalled: 1000, idle: 1000 });
    const [a, b] = [answers.begin(vi.fn()), answers.begin(vi.fn())];
    expect(b).toBeDefined();
    expect(answers.begin(vi.fn())).toBeUndefined();
    a!.end();
    a!.end();
    expect(answers.begin(vi.fn())).toBeDefined();
    expect(answers.begin(vi.fn())).toBeUndefined();
  });

  it("end when nothing has moved for as long as it says, and not twice that", async () => {
    const answers = createAnswers({ most: 2, stalled: 1000, idle: 200 });
    const close = vi.fn<(took: number) => void>();
    const from = performance.now();
    const answer = answers.begin(() => close(performance.now() - from))!;
    await sleep(120);
    answer.moved();
    await sleep(150);
    expect(close).not.toHaveBeenCalled();
    await sleep(150);
    expect(close).toHaveBeenCalledOnce();
    const [[took]] = close.mock.calls;
    expect(took).toBeGreaterThan(310);
    expect(took).toBeLessThan(420);
  });

  it("make room by closing the one that has stood still the longest", async () => {
    const answers = createAnswers({ most: 2, stalled: 30, idle: 5000 });
    const [one, two, three] = [vi.fn(), vi.fn(), vi.fn()];
    answers.begin(one);
    await sleep(10);
    const moving = answers.begin(two)!;
    await sleep(40);
    moving.moved();
    expect(answers.begin(three)).toBeDefined();
    expect(one).toHaveBeenCalledOnce();
    expect(two).not.toHaveBeenCalled();
    // The others read, so nobody is thrown out.
    expect(answers.begin(vi.fn())).toBeUndefined();
  });
});

describe("the pictures in memory", () => {
  const load = (size: number) =>
    vi.fn(() => Promise.resolve(Buffer.alloc(size)));

  it("are there once, for however many readers", async () => {
    const buffers = createBuffers({ most: 100 });
    const loading = load(60);
    const all = await Promise.all(
      Array.from({ length: 50 }, () => buffers.open("a", 60, loading)),
    );
    expect(loading).toHaveBeenCalledOnce();
    expect(new Set(all.map((one) => one!.bytes)).size).toBe(1);
    // Kept while there is room, so that the next one asks no database.
    for (const one of all) one!.close();
    expect(await buffers.open("a", 60, loading)).toBeDefined();
    expect(loading).toHaveBeenCalledOnce();
  });

  it("are never more than that together, and none is taken from a reader", async () => {
    const buffers = createBuffers({ most: 100 });
    const a = await buffers.open("a", 60, load(60));
    expect(await buffers.open("b", 60, load(60))).toBeUndefined();
    expect(await buffers.open("c", 40, load(40))).toBeDefined();
    a!.close();
    a!.close();
    // Nobody reads it any more, so it goes for another one.
    expect(await buffers.open("b", 60, load(60))).toBeDefined();
    const again = load(60);
    expect(await buffers.open("a", 60, again)).toBeUndefined();
    expect(again).not.toHaveBeenCalled();
  });

  it("forget one that couldn't be loaded", async () => {
    const buffers = createBuffers({ most: 100 });
    const fails = () => Promise.reject(new Error("db"));
    const both = [buffers.open("a", 90, fails), buffers.open("a", 90, fails)];
    for (const one of both) await expect(one).rejects.toThrow("db");
    expect(await buffers.open("b", 90, load(90))).toBeDefined();
  });
});
