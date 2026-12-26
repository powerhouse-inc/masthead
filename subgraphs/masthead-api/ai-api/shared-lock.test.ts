import { createSharedLock } from "./shared-lock.js";

const gate = () => {
  let open = () => {};
  const held = new Promise<void>((done) => (open = done));
  return { held, open: () => open() };
};
const settle = () => new Promise((done) => setTimeout(done, 5));

it("lets those who share run together, and one alone by itself", async () => {
  const lock = createSharedLock();
  const events: string[] = [];
  const task = (name: string, until: Promise<void>) => async () => {
    events.push(`+${name}`);
    await until;
    events.push(`-${name}`);
  };
  const [a, b, c] = [gate(), gate(), gate()];
  const all = [
    lock.shared("p", task("a", a.held)),
    lock.shared("p", task("b", b.held)),
    lock.alone("p", task("alone", c.held)),
    // Comes after the one that wants it alone, and doesn't overtake.
    lock.shared("p", task("d", Promise.resolve())),
    lock.alone("other", task("other", Promise.resolve())),
  ];
  await settle();
  expect(events).toEqual(["+a", "+b", "+other", "-other"]);
  a.open();
  b.open();
  await settle();
  expect(events.slice(4)).toEqual(["-a", "-b", "+alone"]);
  c.open();
  await Promise.all(all);
  expect(events.slice(7)).toEqual(["-alone", "+d", "-d"]);
});

it("goes on after a task that failed", async () => {
  const lock = createSharedLock();
  const boom = () => Promise.reject(new Error("boom"));
  await expect(lock.alone("p", boom)).rejects.toThrow("boom");
  await expect(lock.shared("p", boom)).rejects.toThrow("boom");
  await expect(lock.alone("p", () => Promise.resolve(1))).resolves.toBe(1);
});
