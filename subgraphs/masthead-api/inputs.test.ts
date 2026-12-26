/**
 * Every text that somebody can send has a limit, whatever is added to the
 * document models later.
 */
import { Post } from "../../document-models/post/index.js";
import { Publication } from "../../document-models/publication/index.js";
import { LIMITS, tooLongIn } from "../../lib/limits.js";
import { inputsOf } from "./inputs.js";

/** The only fields that can be longer than an id, and by which limit. */
const LONGER: Record<string, keyof typeof LIMITS> = {
  title: "title",
  excerpt: "summary",
  body: "body",
  brief: "brief",
  comment: "comment",
  alt: "altText",
  text: "placeText",
  tagline: "tagline",
  styleGuide: "styleGuide",
  value: "setting",
  accountLabel: "setting",
};
const isPlain = (type: string) => ["Int", "Float", "Boolean"].includes(type);

describe.each([
  ["a post", Post],
  ["a publication", Publication],
])("the operations of %s", (_, model) => {
  const { inputs, inputOf } = inputsOf(model);

  /** The input with only this in it, for each text and each list. */
  function* placesIn(
    input: string,
    wrap: (value: unknown) => unknown,
  ): Generator<[path: string, isList: boolean, (value: unknown) => unknown]> {
    for (const [field, { type, isList }] of inputs.get(input) ?? []) {
      const put = (value: unknown) => wrap({ [field]: value });
      if (isList) yield [field, true, put];
      const one = (value: unknown) => put(isList ? [value] : value);
      if (inputs.has(type)) yield* placesIn(type, one);
      else if (!isPlain(type)) yield [field, false, one];
    }
  }

  it("are all known, with what they take", () => {
    const { specifications } = model.documentModel.global;
    const all = specifications
      .flatMap(({ modules }) => modules)
      .flatMap(({ operations }) => operations)
      .map(({ name }) => name);
    expect(new Set(inputOf.keys())).toEqual(new Set(all));
    for (const input of inputOf.values()) {
      expect([...(inputs.get(input) ?? [])]).not.toEqual([]);
    }
  });

  it("take no text and no list without a limit", () => {
    let count = 0;
    for (const [type, input] of inputOf) {
      for (const [field, isList, put] of placesIn(input, (all) => all)) {
        const where = `${type} ${field}`;
        if (isList) {
          const list = Array.from({ length: 501 }, () => null);
          expect([where, tooLongIn(type, put(list))]).not.toEqual([
            where,
            undefined,
          ]);
        } else if (field === "slug") {
          // The document model says how long it can be, and nothing is stored.
          expect(tooLongIn(type, put("x".repeat(1000)))).toBeUndefined();
        } else {
          const isComment = type === "ADD_COMMENT" && field === "text";
          const what = isComment ? "comment" : (LONGER[field] ?? "plain");
          const text = "x".repeat(LIMITS[what] + 1);
          expect([where, tooLongIn(type, put(text))]).not.toEqual([
            where,
            undefined,
          ]);
        }
        count++;
      }
    }
    expect(count).toBeGreaterThan(20);
  });
});
