import type { SourceOf } from "document-model";
import type { PostState } from "../document-models/post/v1/definition.js";
import { moduleById } from "../integrations/registry.js";
import type { IntegrationModule } from "../integrations/types.js";
import { firstDeliveries, linkOverdue, releasable } from "./deliveries.js";

type State = SourceOf<typeof PostState>;
type Destination = State["destinations"][number];
type Delivery = State["deliveries"][number];

const START = "2027-01-04T09:00:00.000Z";
const after = (minutes: number) =>
  new Date(Date.parse(START) + minutes * 60_000);

const destination = (
  channelId: string,
  role: Destination["role"],
  delayMinutes = 0,
): Destination => ({
  channelId,
  role,
  delayMinutes,
  text: null,
  mediaId: null,
  withoutMedia: false,
});

const delivery = (
  channelId: string,
  status: Delivery["status"],
  rest: Partial<Delivery> = {},
): Delivery => ({
  channelId,
  status,
  url: null,
  error: null,
  attempts: 0,
  at: START,
  approved: true,
  contributors: [],
  reviews: [],
  ...rest,
});

const sent = (channelId: string, minutes = 0, url = "https://a.de/p") =>
  delivery(channelId, "SENT", { url, at: after(minutes).toISOString() });

function post(
  destinations: Destination[],
  deliveries: Delivery[],
  rest: Partial<State> = {},
) {
  return {
    status: "PUBLISHING",
    publishingStartedAt: START,
    offBlogAt: null,
    destinations,
    deliveries,
    ...rest,
  } as State;
}

/** Channels named after their module, and `canon`, a canonical one. */
const moduleOf = (channelId: string): IntegrationModule | undefined => {
  if (channelId !== "canon") return moduleById(channelId);
  return moduleById("blog");
};

describe("firstDeliveries", () => {
  it("queues the main place and posts, and lets teasers wait", () => {
    expect(
      firstDeliveries(
        [
          destination("substack", "MAIN"),
          destination("x", "TEASER"),
          destination("blog", "POST"),
        ],
        moduleOf,
      ),
    ).toEqual([
      { channelId: "substack", status: "QUEUED" },
      { channelId: "x", status: "WAITING" },
      { channelId: "blog", status: "QUEUED" },
    ]);
  });

  it("lets a copy wait only where the platform takes a canonical address", () => {
    expect(
      firstDeliveries(
        [
          destination("canon", "COPY"),
          destination("substack", "COPY"),
          destination("unknown", "COPY"),
        ],
        moduleOf,
      ).map(({ status }) => status),
    ).toEqual(["WAITING", "QUEUED", "WAITING"]);
  });
});

describe("releasable", () => {
  const release = (state: State, minutes = 0) =>
    releasable(state, moduleOf, after(minutes));

  it("releases nothing unless the post is publishing", () => {
    const state = post(
      [destination("blog", "MAIN")],
      [delivery("blog", "QUEUED")],
      { status: "APPROVED", publishingStartedAt: null },
    );
    expect(release(state)).toEqual([]);
  });

  it("releases nothing more once the post is published", () => {
    const state = post(
      [destination("blog", "MAIN")],
      [delivery("blog", "QUEUED")],
      { status: "PUBLISHED" },
    );
    expect(release(state)).toEqual([]);
  });

  it("names channels in the order of the destinations", () => {
    const state = post(
      [destination("substack", "MAIN"), destination("x", "POST")],
      [delivery("x", "QUEUED"), delivery("substack", "QUEUED")],
    );
    expect(release(state)).toEqual(["substack", "x"]);
  });

  it.each<Delivery["status"]>([
    "SENDING",
    "SENT",
    "FAILED",
    "UNCLEAR",
    "NEEDS_ACTION",
    "NEEDS_APPROVAL",
    "SKIPPED",
  ])("leaves a delivery that is %s", (status) => {
    const state = post(
      [destination("blog", "MAIN")],
      [delivery("blog", status)],
    );
    expect(release(state)).toEqual([]);
  });

  it("never releases a changed text that isn't approved", () => {
    // The document doesn't allow this, but nothing checks after this gate.
    const state = post(
      [destination("x", "POST"), destination("substack", "POST")],
      [
        delivery("x", "QUEUED", { approved: false }),
        delivery("substack", "QUEUED"),
      ],
    );
    expect(release(state)).toEqual(["substack"]);
  });

  it("counts a post's delay from the start of publishing", () => {
    // The main place was sent later, which doesn't move the start.
    const state = post(
      [destination("blog", "MAIN"), destination("x", "POST", 30)],
      [sent("blog", 20), delivery("x", "QUEUED")],
    );
    expect(release(state, 29)).toEqual([]);
    expect(release(state, 30)).toEqual(["x"]);
  });

  it("doesn't wait the delay again when a delivery is retried or approved anew", () => {
    // Every record is later than the start.
    const again = { at: after(45).toISOString() };
    const state = post(
      [destination("blog", "MAIN", 10), destination("x", "POST", 30)],
      [delivery("blog", "QUEUED", again), delivery("x", "QUEUED", again)],
    );
    expect(release(state, 9)).toEqual([]);
    expect(release(state, 29)).toEqual(["blog"]);
    expect(release(state, 45)).toEqual(["blog", "x"]);
  });

  it.each([
    ["MAIN", "blog"],
    ["COPY", "substack"],
  ] as const)("holds a %s on %s for its delay", (role, channelId) => {
    const state = post(
      [destination(channelId, role, 10)],
      [delivery(channelId, "QUEUED")],
    );
    expect(release(state, 9)).toEqual([]);
    expect(release(state, 10)).toEqual([channelId]);
  });

  it("holds back every copy once the blog that was main is taken off", () => {
    const state = post(
      [destination("blog", "MAIN"), destination("substack", "COPY")],
      [sent("blog"), delivery("substack", "QUEUED")],
      { offBlogAt: START },
    );
    expect(release(state, 100)).toEqual([]);
  });

  it("sends a copy without canonical address before the main place is out", () => {
    const state = post(
      [destination("blog", "MAIN"), destination("substack", "COPY")],
      [delivery("blog", "FAILED"), delivery("substack", "QUEUED")],
    );
    expect(release(state)).toEqual(["substack"]);
  });

  describe.each([
    ["TEASER", "x"],
    ["COPY", "canon"],
  ] as const)("a %s", (role, channelId) => {
    const state = (
      main: Delivery,
      status: Delivery["status"] = "WAITING",
      rest: Partial<State> = {},
      mainChannel = "blog",
    ) =>
      post(
        [destination(mainChannel, "MAIN"), destination(channelId, role, 15)],
        [main, delivery(channelId, status)],
        rest,
      );

    it.each<Delivery["status"]>(["WAITING", "QUEUED"])(
      "goes when %s, after its delay from the main place's link",
      (status) => {
        const ready = state(sent("blog", 5), status);
        expect(release(ready, 19)).toEqual([]);
        expect(release(ready, 20)).toEqual([channelId]);
      },
    );

    it.each([
      delivery("blog", "SENT"),
      delivery("blog", "FAILED"),
      delivery("blog", "UNCLEAR", { url: "https://a.de/p" }),
      delivery("blog", "NEEDS_ACTION"),
    ])("waits while the main place is $status without a sent link", (main) => {
      expect(release(state(main, "QUEUED"), 100)).not.toContain(channelId);
    });

    it("never goes once the post is off the blog that was its main place", () => {
      const off = state(sent("blog"), "QUEUED", { offBlogAt: START });
      expect(release(off, 100)).toEqual([]);
    });

    it("still goes when the blog taken off wasn't the main place", () => {
      const off = state(
        sent("substack"),
        "QUEUED",
        { offBlogAt: START },
        "substack",
      );
      expect(release(off, 100)).toEqual([channelId]);
    });
  });
});

describe("linkOverdue", () => {
  const DAY = 24 * 60;
  const overdue = (state: State, minutes: number) =>
    linkOverdue(state, moduleOf, after(minutes));
  const waiting = (main: Delivery) =>
    post(
      [
        destination("blog", "MAIN"),
        destination("x", "TEASER"),
        destination("canon", "COPY"),
        destination("substack", "COPY"),
        destination("other", "POST"),
      ],
      [
        main,
        delivery("x", "WAITING"),
        delivery("canon", "QUEUED"),
        delivery("substack", "QUEUED"),
        delivery("other", "QUEUED"),
      ],
    );

  it.each<Delivery["status"]>([
    "NEEDS_ACTION",
    "NEEDS_APPROVAL",
    "UNCLEAR",
    "FAILED",
    "SENT",
  ])(
    "names teasers and copies 24 hours after the main place got %s",
    (status) => {
      const state = waiting(
        delivery("blog", status, { at: after(60).toISOString() }),
      );
      expect(overdue(state, DAY + 59)).toEqual([]);
      expect(overdue(state, DAY + 60)).toEqual(["x", "canon"]);
    },
  );

  it.each([
    sent("blog"),
    delivery("blog", "QUEUED"),
    delivery("blog", "SENDING"),
  ])("names none while the main place is $status", (main) => {
    expect(overdue(waiting(main), 2 * DAY)).toEqual([]);
  });

  it("names at once the queued copies that need a skipped main post's link", () => {
    const state = waiting(delivery("blog", "SKIPPED"));
    expect(overdue(state, 0)).toEqual(["canon"]);
    expect(releasable(state, moduleOf, after(2 * DAY))).not.toContain("canon");
  });

  it("leaves out what no longer waits", () => {
    const state = post(
      [destination("blog", "MAIN"), destination("x", "TEASER")],
      [delivery("blog", "FAILED"), delivery("x", "SKIPPED")],
    );
    expect(overdue(state, 2 * DAY)).toEqual([]);
  });

  it("names none for a post taken off its main place", () => {
    const state = { ...waiting(delivery("blog", "SENT")), offBlogAt: START };
    expect(overdue(state, 2 * DAY)).toEqual([]);
  });
});
