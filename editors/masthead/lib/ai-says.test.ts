import { describe, expect, it } from "vitest";
import { sampleNewsroom } from "../dev/sample.js";
import { KEEPS_NOTHING, VIDEO_IS_KEPT } from "../dev/sample-ai.js";
import { limitSays, priceSays, privacySays, whyNoAi } from "./ai-says.js";
import type { AiPrice, Ready } from "./newsroom.js";
import { roomOf } from "./room.js";

const PRICE: AiPrice = {
  ...{ maxUsd: 0.101, usualUsd: 0.071, limitUsd: 20, leftUsd: 13.584 },
  ...{ serverLimitReached: false, fits: true, notes: [] },
};
const as = (me: "noor" | "dario" | "mika", more: Partial<Ready> = {}) => {
  const ready = { ...sampleNewsroom({ me }).snapshot(), ...more };
  return [ready, roomOf(ready)] as const;
};

describe("what a price says", () => {
  it("has the usual and the highest, rounded up", () => {
    expect(priceSays(PRICE)).toBe(
      "It usually costs $0.08, and $0.11 at most. $13.58 of this month’s $20.00 is left.",
    );
  });
  it("has only the highest where nobody knows the usual one", () => {
    expect(priceSays({ ...PRICE, usualUsd: null })).toMatch(
      /^It costs \$0\.11 at most\./,
    );
  });
  it("never says that there is more left than there is", () => {
    expect(priceSays({ ...PRICE, leftUsd: 0.009 })).toContain("$0.00 of");
  });
});

describe("a limit", () => {
  it("is none while it fits", () => {
    const [, room] = as("dario");
    expect(limitSays(PRICE, room)).toBeNull();
  });
  it("names what it is and who can change it", () => {
    const [, room] = as("dario");
    const says = limitSays({ ...PRICE, fits: false, leftUsd: 0.05 }, room);
    expect(says).toBe(
      "This month’s budget for the AI is $20.00, and $0.05 of it is left. Ask for less, or ask Noor to raise it in the settings.",
    );
  });
  it("tells an admin what to do themselves", () => {
    const [, room] = as("noor");
    const says = limitSays({ ...PRICE, fits: false }, room);
    expect(says).toMatch(/or raise it in the settings\.$/);
  });
  it("tells the shared budget from the publication’s", () => {
    const [, room] = as("noor");
    const full = { ...PRICE, fits: false, serverLimitReached: true };
    expect(limitSays(full, room)).toMatch(
      /^The budget for the AI that everybody here shares is used up for this month\. Whoever runs your workspace/,
    );
  });
});

it("says which promise there isn’t for videos", () => {
  // `sample-ai.test.ts` compares these two with the server's.
  expect(privacySays(KEEPS_NOTHING)).toBe(KEEPS_NOTHING);
  expect(privacySays(VIDEO_IS_KEPT)).toMatch(
    /^For texts and images, .* There is no such promise for videos\./,
  );
});

describe("why there is no AI", () => {
  it("is nothing if there is", () => {
    expect(whyNoAi(...as("dario"), "text")).toBeNull();
  });
  it("is the missing key, with who can add it", () => {
    expect(whyNoAi(...as("noor", { hasAi: false }), "text")).toBe(
      "The AI has no key yet. Add one in the settings.",
    );
    expect(whyNoAi(...as("dario", { hasAi: false }), "text")).toBe(
      "The AI has no key yet. Ask Noor to add one in the settings.",
    );
  });
  it("is the connection, before anything else", () => {
    const off = { hasAi: false, online: false };
    expect(whyNoAi(...as("dario", off), "text")).toMatch(/^You are offline/);
  });
  it("is the role, for a video", () => {
    expect(whyNoAi(...as("mika"), "video")).toMatch(
      /^Editors and admins can make videos/,
    );
    expect(whyNoAi(...as("noor"), "video")).toBeNull();
  });
});
