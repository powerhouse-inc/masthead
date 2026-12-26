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

  it("names the day of what doesn't follow on the same one", () => {
    const { state } = post("tram");
    const at = Date.parse(state.schedule!.slotAt);
    const after = (minutes: Record<string, number>) => ({
      ...state,
      destinations: state.destinations
        .filter(({ channelId }) => channelId in minutes)
        .map((one) => ({ ...one, delayMinutes: minutes[one.channelId] })),
    });
    const DAY = 24 * 60;
    const connected = {
      ...withChannel(room, "linkedin", { connectionState: "CONNECTED" }),
      rules: { ...room.rules, requiredApprovals: 0 },
    };
    const says = (minutes: Record<string, number>, when = at) =>
      routeOf(after(minutes), when, connected);
    expect(says({ blog: 0, x: 2 * DAY })).toBe(
      "Goes out at 10:00 on the blog. X follows on Sat 16 Jan at 10:00.",
    );
    expect(says({ blog: 0, x: 30, linkedin: 7 * DAY })).toBe(
      "Goes out at 10:00 on the blog. X follows at 10:30 and LinkedIn on Thu 21 Jan at 10:00.",
    );
    // Past midnight is another day, too, however short the way there.
    const late = at + 13.75 * 60 * 60_000;
    expect(says({ blog: 0, x: 30 }, late)).toBe(
      "Goes out at 23:45 on the blog. X follows on Fri 15 Jan at 00:15.",
    );
    // After the clocks have changed in Lisbon, by the clock of that day.
    const march = Date.parse("2027-03-27T10:00:00.000Z");
    expect(says({ blog: 0, x: DAY }, march)).toBe(
      "Goes out at 10:00 on the blog. X follows on Sun 28 Mar at 11:00.",
    );
  });

  it("names the day without a main place, too", () => {
    const { state } = post("battery");
    const at = Date.parse(state.schedule!.slotAt);
    const [x, bluesky, mastodon] = state.destinations;
    const later = (days: number) => ({ delayMinutes: days * 24 * 60 });
    const some = [x, { ...bluesky, ...later(1) }, { ...mastodon, ...later(1) }];
    expect(routeOf({ ...state, destinations: some }, at, room)).toBe(
      "Would go out at 16:00 to X and to Bluesky and Mastodon on Wed 13 Jan at 16:00.",
    );
    const all = [{ ...x, ...later(2) }];
    expect(routeOf({ ...state, destinations: all }, at, room)).toBe(
      "Would go out on Thu 14 Jan at 16:00 to X.",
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
