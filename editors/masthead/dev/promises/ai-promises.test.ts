import { afterEach, beforeEach, vi } from "vitest";
import { aiPromises } from "./ai-promises.js";
import { onMemory } from "./on-memory.js";
import { startOnApi } from "./on-api.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

beforeEach(() => {
  vi.stubGlobal("createImageBitmap", () =>
    Promise.resolve({ width: 4, height: 3 }),
  );
});
afterEach(() => vi.unstubAllGlobals());

aiPromises("in memory", () => Promise.resolve(onMemory));
aiPromises("on the API", startOnApi);
