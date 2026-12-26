import { afterEach, describe, expect, it, vi } from "vitest";
import { openAway, pageAddress } from "./open-away.js";

afterEach(() => vi.unstubAllGlobals());

function tab() {
  const opened = {
    opener: {} as object | null,
    closed: false,
    close: vi.fn(),
    location: { replace: vi.fn() },
  };
  vi.stubGlobal("window", { open: () => opened });
  return opened;
}

describe("an address of another site", () => {
  it("is a page, and never code", () => {
    expect(pageAddress("https://x.com/i/oauth2/authorize?state=1")).toBe(
      "https://x.com/i/oauth2/authorize?state=1",
    );
    expect(pageAddress("javascript:alert(1)")).toBeNull();
    expect(pageAddress("data:text/html,hi")).toBeNull();
    expect(pageAddress("no address")).toBeNull();
  });

  it("opens in a tab that knows nothing of this one", async () => {
    const opened = tab();
    const end = await openAway(() => Promise.resolve("https://x.com/a"));
    expect(end).toBe("opened");
    expect(opened.opener).toBeNull();
    expect(opened.location.replace).toHaveBeenCalledWith("https://x.com/a");
  });

  it("closes the tab again if there is none, or a wrong one", async () => {
    for (const address of [null, "javascript:alert(1)"]) {
      const opened = tab();
      expect(await openAway(() => Promise.resolve(address))).toBe("refused");
      expect(opened.close).toHaveBeenCalled();
      expect(opened.location.replace).not.toHaveBeenCalled();
    }
  });

  it("is no matter of the browser if the person closes the tab", async () => {
    const opened = tab();
    const end = await openAway(() => {
      opened.closed = true;
      return Promise.resolve("https://x.com");
    });
    expect(end).toBe("refused");
  });

  it("says so if the browser allows no tab", async () => {
    vi.stubGlobal("window", { open: () => null });
    expect(await openAway(() => Promise.resolve("https://x.com"))).toBe(
      "blocked",
    );
  });
});
