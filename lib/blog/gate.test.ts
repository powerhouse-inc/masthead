import { createGate, publicGate, TooBusy } from "./gate.js";

const turn = () => new Promise<void>((go) => setImmediate(go));
/** Tasks that end when the test says so, and the order in which they began. */
function tasks() {
  const begun: number[] = [];
  const ends: (() => void)[] = [];
  const task = (n: number) => () => {
    begun.push(n);
    return new Promise<number>((go) => (ends[n] = () => go(n)));
  };
  return { begun, ends, task };
}

describe("the gate for readers", () => {
  it("lets a few in at once, and the others one after the other", async () => {
    const { begun, ends, task } = tasks();
    const gate = createGate({ atOnce: 2, waiting: 5 });
    const all = [0, 1, 2, 3].map((n) => gate.run(task(n)));
    await turn();
    expect(begun).toEqual([0, 1]);
    ends[1]();
    await turn();
    expect(begun).toEqual([0, 1, 2]);
    ends[0]();
    ends[2]();
    await turn();
    ends[3]();
    expect(await Promise.all(all)).toEqual([0, 1, 2, 3]);
  });

  it("turns away whoever comes to a full queue, at once", async () => {
    const { begun, ends, task } = tasks();
    const gate = createGate({ atOnce: 1, waiting: 1 });
    const [first, second] = [gate.run(task(0)), gate.run(task(1))];
    await expect(gate.run(task(2))).rejects.toBeInstanceOf(TooBusy);
    ends[0]();
    await first;
    await turn();
    ends[1]();
    await second;
    expect(begun).toEqual([0, 1]);
    // There is room again.
    const third = gate.run(task(3));
    await turn();
    ends[3]();
    expect(await third).toBe(3);
  });

  it("turns away whoever has waited too long", async () => {
    const { begun, ends, task } = tasks();
    const gate = createGate({ atOnce: 1, waiting: 5, patience: 20 });
    const first = gate.run(task(0));
    await expect(gate.run(task(1))).rejects.toBeInstanceOf(TooBusy);
    ends[0]();
    await first;
    await turn();
    expect(begun).toEqual([0]);
  });

  it("goes on after a failure, and after a task that never ends", async () => {
    const gate = createGate({ atOnce: 1, waiting: 5, limit: 20 });
    const fails = gate.run(() => Promise.reject(new Error("no")));
    await expect(fails).rejects.toThrow("no");
    const hangs = gate.run(() => new Promise(() => {}));
    const next = gate.run(() => Promise.resolve("next"));
    await expect(hangs).rejects.toThrow();
    expect(await next).toBe("next");
  });

  it("lets one in at a time while somebody works, with a breath between", async () => {
    const { begun, ends, task } = tasks();
    const gate = createGate({ atOnce: 3, waiting: 5, breath: 60 });
    let done = () => {};
    const work = gate.before(
      () => new Promise<string>((go) => (done = () => go("saved"))),
    );
    const all = [0, 1, 2].map((n) => gate.run(task(n)));
    await turn();
    expect(begun).toEqual([0]);
    ends[0]();
    await new Promise((go) => setTimeout(go, 10));
    // Whatever the other one needs next comes first.
    expect(begun).toEqual([0]);
    await vi.waitFor(() => expect(begun).toEqual([0, 1]));
    // Then there is room for all again, at once.
    done();
    expect(await work).toBe("saved");
    await turn();
    expect(begun).toEqual([0, 1, 2]);
    ends[1]();
    ends[2]();
    await Promise.all(all);
  });

  it("doesn't hold readers back for long, however long somebody's call takes", async () => {
    const { begun, ends, task } = tasks();
    const gate = createGate({ atOnce: 2, waiting: 5, breath: 1000, ahead: 40 });
    const work = gate.before(() => new Promise<void>(() => {}));
    const all = [0, 1].map((n) => gate.run(task(n)));
    await turn();
    expect(begun).toEqual([0]);
    await vi.waitFor(() => expect(begun).toEqual([0, 1]));
    ends[0]();
    ends[1]();
    await Promise.all(all);
    void work;
  });

  it("gives whoever works their own failure", async () => {
    const gate = createGate({ atOnce: 1, waiting: 5 });
    const fails = gate.before(() => Promise.reject(new Error("no")));
    await expect(fails).rejects.toThrow("no");
    expect(await gate.run(() => Promise.resolve("in"))).toBe("in");
  });

  it("is one for all copies of this module", async () => {
    vi.resetModules();
    const other = await import("./gate.js");
    expect(other.createGate).not.toBe(createGate);
    expect(other.publicGate()).toBe(publicGate());
  });
});
