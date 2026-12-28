import { vi } from "vitest";
import { onMemory } from "./on-memory.js";
import { startOnApi } from "./on-api.js";
import { placesPromises } from "./places.js";

// Nobody outside is asked: links and sites are looked at by the server.
vi.mock(
  "../../../../subgraphs/masthead-api/publishing/files.js",
  async (original) => ({
    ...(await original()),
    fetchPublic: () => Promise.reject(new Error("Nobody answers here")),
  }),
);
// Its articles went out before, so others may have links to it.
vi.mock("../../../../subgraphs/masthead-api/blog/readers.js", () => ({
  hadReaders: () => Promise.resolve(true),
}));

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

placesPromises("places in memory", () => Promise.resolve(onMemory));
placesPromises("places on the API", () => startOnApi({ isPublishing: true }));
