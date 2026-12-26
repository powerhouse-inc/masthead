import { afterEach, beforeEach, vi } from "vitest";
import { onMemory } from "./on-memory.js";
import { startOnApi } from "./on-api.js";
import { newsroomPromises } from "./promises.js";

// Each has a reactor to wait for, also on a busy computer.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

beforeEach(() => {
  // Node has none of its own for images.
  vi.stubGlobal("createImageBitmap", () =>
    Promise.resolve({ width: 4, height: 3 }),
  );
});
afterEach(() => vi.unstubAllGlobals());

newsroomPromises("the newsroom in memory", () => Promise.resolve(onMemory));
newsroomPromises("the newsroom on the API", startOnApi);
