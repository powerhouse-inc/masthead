import { expect, it, vi } from "vitest";
import { createAsker } from "./asker.js";
import type { Answer } from "./newsroom.js";
import { refusalOf } from "./refusals.js";

const settled = () => new Promise((go) => setTimeout(go, 0));

it("asks once for the same thing, however many show it", async () => {
  let time = 0;
  const ask = vi.fn((id: string) =>
    Promise.resolve<Answer<string>>({ ok: true, value: `${id} ${time}` }),
  );
  const asker = createAsker(ask, () => time);
  const drawn = vi.fn();
  asker.subscribe(drawn);
  asker.want("a", "1");
  asker.want("a", "1");
  await settled();
  asker.want("a", "1");
  expect(ask).toHaveBeenCalledTimes(1);
  expect(drawn).toHaveBeenCalledTimes(1);
  expect(asker.get("a")).toMatchObject({ of: "1", value: "a 0" });
  time = 100;
  asker.want("a", "1", 60);
  // What was there stays until the next answer.
  expect(asker.get("a").value).toBe("a 0");
  await settled();
  expect(asker.get("a").value).toBe("a 100");
});

it("listens to no answer from before a newer question", async () => {
  const answers = new Map<number, (answer: Answer<string>) => void>();
  let count = 0;
  const asker = createAsker<string>(
    () => new Promise((go) => answers.set(++count, go)),
  );
  asker.want("a", "1");
  asker.want("a", "2");
  answers.get(2)!({ ok: true, value: "new" });
  await settled();
  answers.get(1)!({ ok: true, value: "old" });
  await settled();
  expect(asker.get("a")).toMatchObject({ of: "2", value: "new" });
});

it("says why nothing came, and keeps no old answer for it", async () => {
  const asker = createAsker<string>(() =>
    Promise.resolve({ ok: false, error: refusalOf({ code: "BUSY" }) }),
  );
  asker.want("a", "1");
  await settled();
  expect(asker.get("a")).toMatchObject({ of: "1", value: null });
  expect(asker.get("a").why).toMatch(/Try again/);
});
