import { LIMITS, tooLongIn, tooMuchAfter, WHAT_TO_DO } from "./limits.js";

const long = (what: keyof typeof LIMITS, more = 0) =>
  "x".repeat(LIMITS[what] + more);
const list = (what: keyof typeof LIMITS, more = 0) =>
  Array.from({ length: LIMITS[what] + more }, () => ({}));

describe("what a post can hold", () => {
  it.each([
    ["EDIT_CONTENT", "title", "title"],
    ["EDIT_CONTENT", "excerpt", "summary"],
    ["EDIT_CONTENT", "body", "body"],
    ["EDIT_BRIEF", "brief", "brief"],
    ["ADD_COMMENT", "text", "comment"],
    ["REVIEW", "comment", "comment"],
    ["REVIEW_DESTINATION", "comment", "comment"],
    ["EDIT_DESTINATION", "text", "placeText"],
    ["ADD_MEDIA", "alt", "altText"],
    ["UPDATE_MEDIA", "alt", "altText"],
  ] as const)("is so much in %s, %s", (type, field, what) => {
    expect(tooLongIn(type, { [field]: long(what) })).toBeUndefined();
    expect(tooLongIn(type, { [field]: long(what, 1) })).toBe(what);
  });

  it("goes for every place and every tag", () => {
    const places = [{ text: null }, { text: long("placeText", 1) }];
    expect(tooLongIn("SET_DESTINATIONS", { destinations: places })).toBe(
      "placeText",
    );
    const tags = ["harbour", long("tag", 1)];
    expect(tooLongIn("EDIT_CONTENT", { tags })).toBe("tag");
  });

  it("is so many of each", () => {
    for (const [what, input] of [
      ["places", { destinations: list("places", 1) }],
      ["tags", { tags: Array.from({ length: LIMITS.tags + 1 }, () => "x") }],
    ] as const) {
      expect(tooLongIn("EDIT_CONTENT", input)).toBe(what);
    }
  });

  it("is so much in all", () => {
    const none = {
      ...{ body: "", destinations: [], comments: [], media: [] },
      ...{ reviews: [], deliveries: [] },
    };
    const ofPlaces = (more: number) => ({
      reviews: list("reviews", -30),
      deliveries: [{ reviews: list("reviews", more - 170) }],
    });
    const texts = (more: number) => ({
      body: long("body"),
      destinations: [
        { text: null },
        ...[100_000, 100_000, 100_000 + more].map((length) => ({
          text: "x".repeat(length),
        })),
      ],
    });
    for (const [what, full, over] of [
      [
        "comments",
        { comments: list("comments") },
        { comments: list("comments", 1) },
      ],
      ["media", { media: list("media") }, { media: list("media", 1) }],
      [
        "reviews",
        { reviews: list("reviews") },
        { reviews: list("reviews", 1) },
      ],
      ["reviews", ofPlaces(0), ofPlaces(1)],
      ["allTexts", texts(0), texts(1)],
    ] as const) {
      const [before, after] = [
        { ...none, ...full },
        { ...none, ...over },
      ];
      expect(tooMuchAfter(none, before)).toBeUndefined();
      expect(tooMuchAfter(before, after)).toBe(what);
      // One that has more already can still change otherwise.
      expect(tooMuchAfter(after, after)).toBeUndefined();
    }
  });

  it("goes for everything else, wherever it is", () => {
    for (const input of [
      { id: long("plain", 1) },
      { rules: { reviewers: ["x", long("plain", 1)] } },
      { something: [{ new: long("plain", 1) }] },
      long("plain", 1),
    ]) {
      expect(tooLongIn("REVIEW", input)).toBe("plain");
    }
    const reviewers = Array.from({ length: LIMITS.items + 1 }, () => "x");
    expect(tooLongIn("REVIEW", { rules: { reviewers } })).toBe("items");
    // The name of a field that every object has isn't one of ours.
    expect(tooLongIn("X", { constructor: long("plain", 1) })).toBe("plain");
  });

  it("isn't asked of what has another form", () => {
    for (const input of [null, "text", { tags: 3, title: ["x"], body: null }]) {
      expect(tooLongIn("EDIT_CONTENT", input)).toBeUndefined();
    }
  });

  it("comes with what to do, and the number", () => {
    for (const [what, sentence] of Object.entries(WHAT_TO_DO)) {
      expect(sentence).toMatch(/\. [A-Z].*\.$/);
      const most = LIMITS[what as keyof typeof LIMITS];
      if (what !== "bytes")
        expect(sentence).toContain(most.toLocaleString("en"));
    }
    expect(Object.keys(WHAT_TO_DO)).toEqual(Object.keys(LIMITS));
  });
});
