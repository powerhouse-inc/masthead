import { createTurns } from "./turns.js";

/** Tasks that end when the test says so, and the order in which they began. */
function many(most: number) {
  const inTurn = createTurns(most);
  const begun: string[] = [];
  const ends = new Map<string, () => void>();
  const add = (post: string, name: string) =>
    inTurn(post, () => {
      begun.push(name);
      return new Promise<void>((resolve) => ends.set(name, resolve));
    });
  const settled = () => new Promise((go) => setImmediate(go));
  const end = async (name: string) => {
    ends.get(name)!();
    await settled();
  };
  return { inTurn, begun, add, end, settled };
}

it("runs so many at once, and never more", async () => {
  const { begun, add, end, settled } = many(2);
  for (const name of ["a1", "a2", "a3", "a4"]) void add("a", name);
  await settled();
  expect(begun).toEqual(["a1", "a2"]);
  await end("a2");
  expect(begun).toEqual(["a1", "a2", "a3"]);
});

it("gives a post its turn before one that has some already", async () => {
  const { begun, add, end, settled } = many(2);
  for (const name of ["a1", "a2", "a3", "a4"]) void add("a", name);
  for (const name of ["b1", "b2"]) void add("b", name);
  void add("c", "c1");
  await settled();
  await end("a1");
  await end("b1");
  await end("c1");
  // The second one of `a` is still running all the time.
  expect(begun).toEqual(["a1", "a2", "b1", "c1", "b2"]);
  await end("a2");
  expect(begun.at(-1)).toBe("a3");
});

it("goes on after a task that fails", async () => {
  const { inTurn } = many(1);
  const failing = inTurn("a", () => Promise.reject(new Error("no")));
  const next = inTurn("a", () => Promise.resolve("yes"));
  await expect(failing).rejects.toThrow("no");
  expect(await next).toBe("yes");
});
