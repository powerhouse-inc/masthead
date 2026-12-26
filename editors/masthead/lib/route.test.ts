import { describe, expect, it } from "vitest";
import type { IntegrationModule } from "../../../integrations/types.js";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { SAMPLE_NOW } from "../dev/sample.js";
import { roomFor, withChannel } from "../dev/testing.js";
import { asDoc } from "./memory-posts.js";
import { routeOf } from "./route.js";

const { room, post } = roomFor("noor");
const AT = "2027-01-11T09:00:00.000Z";

describe("where a post goes, as a sentence", () => {
  const route = (id: string) => {
    const { state } = post(id);
    const at = Date.parse(state.schedule!.slotAt);
    return routeOf(state, at, room);
  };

  it("names the main place and what follows", () => {
    expect(route("sewing")).toBe(
      "Goes out at 10:00 on the blog. X and Bluesky follow at 10:30 and Discord at 12:00.",
    );
  });

  it("says would, as long as nothing goes out by itself", () => {
    expect(route("battery")).toBe(
      "Would go out at 16:00 to X, Bluesky and Mastodon.",
    );
    expect(route("cafe")).toBe(
      "Would go out at 16:00 on the blog. X would follow at 16:30.",
    );
    expect(route("zip")).toBe(
      "At 18:00 someone would publish it on Substack. X would follow once the link is here.",
    );
  });

  it("says of each place of an approved post if it gets it, and why not", () => {
    expect(route("tram")).toBe(
      "Goes out at 10:00 on the blog. X follows at 10:30. LinkedIn gets nothing until somebody signs in there again.",
    );
    const { state } = post("tram");
    const at = Date.parse(state.schedule!.slotAt);
    const noBlog = withChannel(room, "blog", { enabled: false });
    // Both teasers need the blog's link, and LinkedIn a sign-in as well.
    expect(routeOf(state, at, noBlog)).toBe(
      "Blog gets nothing until it is switched on. LinkedIn gets nothing until somebody signs in there again. X waits for the link from the blog.",
    );
  });

  it("goes on without a main place that can't get it", () => {
    const { state } = asDoc(
      buildPost(
        {
          id: "p",
          title: "A post",
          author: "mika",
          at: AT,
          body: "Some words.",
          destinations: [
            goesTo.main("blog"),
            { channelId: "discord", role: "COPY", delayMinutes: 0 },
            { channelId: "bluesky", role: "POST", delayMinutes: 20 },
            goesTo.teaser("x", 30),
          ],
        },
        steps.submitted("mika", AT),
        steps.approved("noor", AT, room.rules),
      ),
    );
    const copies = {
      ...room,
      moduleOf: (id: string): IntegrationModule | undefined => {
        const module = room.moduleOf(id);
        // A place that names no canonical address waits for no link.
        return module && id === "discord"
          ? {
              ...module,
              content: { ...module.content, roles: ["COPY"], canonical: false },
            }
          : module;
      },
    };
    const noon = Date.parse("2027-01-12T12:00:00.000Z");
    const noBlog = withChannel(copies, "blog", { enabled: false });
    expect(routeOf(state, noon, { ...noBlog, moduleOf: copies.moduleOf })).toBe(
      "Goes out at 12:00 to Discord and to Bluesky at 12:20. Blog gets nothing until it is switched on. X waits for the link from the blog.",
    );
  });

  it("says who publishes where Masthead can't", () => {
    const { state } = post("sewing");
    const byHand = {
      ...state,
      destinations: [{ ...state.destinations[0], channelId: "substack" }],
    };
    const loose = { ...room, rules: { ...room.rules, requiredApprovals: 0 } };
    expect(routeOf(byHand, SAMPLE_NOW, loose)).toBe(
      "At 09:18 someone publishes it on Substack.",
    );
  });

  it("says if no place is chosen", () => {
    const { state } = asDoc(
      buildPost({ id: "p", title: "", author: "mika", at: AT }),
    );
    expect(routeOf(state, SAMPLE_NOW, room)).toBe(
      "Nobody has chosen where it goes yet.",
    );
  });
});
