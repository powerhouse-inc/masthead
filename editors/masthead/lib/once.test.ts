import { describe, expect, it, vi } from "vitest";
import type { Answer } from "./newsroom.js";
import { withOneOrigin, type Origin } from "./once.js";

/** As the browser's, which survives a reload. */
function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}
const failed: Answer<string> = {
  ok: false,
  error: { code: "FAILED", message: "No answer." },
};
const done: Answer<string> = { ok: true, value: "drive-1" };

describe("creating something once", () => {
  it("sends the same origin again until it has worked", async () => {
    const send =
      vi.fn<(input: string, origin: Origin) => Promise<Answer<string>>>();
    send.mockResolvedValueOnce(failed).mockRejectedValueOnce(new Error("Lost"));
    send.mockResolvedValue(done);
    const store = storage();
    await withOneOrigin("new", send, store)("Put Right");
    await expect(
      withOneOrigin("new", send, store)("Put Right"),
    ).rejects.toThrow();
    // Also after a reload, which starts from the store.
    await withOneOrigin("new", send, store)("Put Right");
    const origins = send.mock.calls.map(([, origin]) => origin);
    expect(origins[0].nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(origins[1]).toEqual(origins[0]);
    expect(origins[2]).toEqual(origins[0]);

    await withOneOrigin("new", send, store)("Another");
    expect(send.mock.lastCall?.[1].nonce).not.toBe(origins[0].nonce);
  });

  it("starts over if what was stored can't be read", async () => {
    const store = storage();
    store.setItem("new", "{");
    const send = vi.fn().mockResolvedValue(done);
    await withOneOrigin("new", send, store)("Put Right");
    expect(send).toHaveBeenCalledOnce();
  });
});
