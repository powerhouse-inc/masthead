import { expect, it, vi } from "vitest";
import { createFiles } from "./files.js";

const files = () =>
  createFiles({
    api: {} as never,
    watch: {} as never,
    now: () => 0,
    put: vi.fn(),
    measure: vi.fn(),
  });
const part = (text: string, next: number | null) =>
  Promise.resolve({ mimeType: "video/mp4", data: btoa(text), next });

it("joins the parts of a file, and asks for each once", async () => {
  const its = files();
  const asked: number[] = [];
  const ask = (offset: number) => {
    asked.push(offset);
    return offset === 0 ? part("one ", 4) : part("two", null);
  };
  const [{ file, address }] = await Promise.all([
    its.made("a", ask),
    its.made("a", ask),
  ]);
  expect(await file.text()).toBe("one two");
  expect(file.type).toBe("video/mp4");
  expect(address).toMatch(/^blob:/);
  expect(asked).toEqual([0, 4]);
});

it("loads one after the other, also after one that failed", async () => {
  const its = files();
  let running = 0;
  const most: number[] = [];
  const ask = (isBad: boolean) => async () => {
    most.push(++running);
    await new Promise((go) => setTimeout(go, 1));
    running--;
    if (isBad) throw new Error("no");
    return part("x", null);
  };
  const all = ["a", "b", "c"].map((ref) => its.made(ref, ask(ref === "a")));
  await expect(all[0]).rejects.toThrow("no");
  await Promise.all(all.slice(1));
  expect(Math.max(...most)).toBe(1);
  // Another try starts anew.
  expect((await its.made("a", ask(false))).file.size).toBe(1);
});
