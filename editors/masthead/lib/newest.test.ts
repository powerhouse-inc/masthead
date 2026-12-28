import { expect, it } from "vitest";
import { newestOf } from "./newest.js";

it("tells the newest answer, in whatever order they come", async () => {
  const open: ((text: string) => void)[] = [];
  const told: string[] = [];
  const looks = newestOf(
    () => new Promise<string>((go) => open.push(go)),
    (text) => told.push(text),
  );
  const answer = async (index: number, text: string) => {
    open[index](text);
    await Promise.resolve();
    await Promise.resolve();
  };
  for (let index = 0; index < 4; index++) looks.ask();
  await answer(1, "second");
  await answer(0, "first");
  await answer(3, "fourth");
  await answer(2, "third");
  expect(told).toEqual(["second", "fourth"]);
  looks.ask();
  looks.stop();
  await answer(4, "too late");
  expect(told).toHaveLength(2);
});
