import { expect, it } from "vitest";
import { whyStill, whyWait } from "./looking.js";

it("lets nobody decide before there is news", () => {
  expect(whyWait({ online: true })).toBeNull();
  expect(whyWait({ online: true, asOf: 1 })).toMatch(/looking for news/);
  expect(whyWait({ online: false, asOf: 1 })).toMatch(/offline/);
  expect(whyStill({ online: false, asOf: 1 })).toMatch(/move posts/);
  expect(whyStill({ online: true, asOf: 1 })).toMatch(/looking for news/);
  expect(whyStill({ online: true })).toBeNull();
});
