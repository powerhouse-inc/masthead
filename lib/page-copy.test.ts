import { describe, expect, it } from "vitest";
import { withAnswer, type PagePost, type RoomAnswer } from "./page-copy.js";

const post = (id: string, revision = 1) =>
  ({ id, revision, outside: [] }) as unknown as PagePost;
const answer = (more: Partial<RoomAnswer>): RoomAnswer => ({
  ...{ mark: "1", isAll: false, time: "2026-12-26T09:00:00.000Z", from: null },
  me: { id: "0xb0", name: "Bo", role: "AUTHOR" },
  ...{ publication: null, around: null, posts: [], gone: [], here: [] },
  ...more,
});
const publication = { id: "p", revision: 1 } as RoomAnswer["publication"];
const around = { workflowsNearby: false } as RoomAnswer["around"];
const all = (...posts: PagePost[]) =>
  answer({ isAll: true, publication, around, posts });

describe("withAnswer", () => {
  const [one, two] = [post("1"), post("2")];
  const copy = withAnswer(null, all(one, two));

  it("leaves everything the same object that hasn't changed", () => {
    const same = withAnswer(copy, answer({ mark: "2" }));
    expect(same.mark).toBe("2");
    expect(same.posts).toBe(copy.posts);
    expect(same.publication).toBe(copy.publication);
    expect(same.around).toBe(copy.around);
  });

  it("puts in what is new or has changed, and takes out what is gone", () => {
    const [again, three] = [post("2", 5), post("3")];
    const next = withAnswer(
      copy,
      answer({ posts: [again, three], gone: ["1", "9"] }),
    );
    expect([...next.posts.values()]).toEqual([again, three]);
    expect(next.posts.get("2")).toBe(again);
    // Whoever still draws the old one isn't disturbed.
    expect([...copy.posts.values()]).toEqual([one, two]);
  });

  it("begins from the start if the answer is everything", () => {
    const next = withAnswer(copy, all(post("7")));
    expect([...next.posts.keys()]).toEqual(["7"]);
  });

  it("doesn't take a part for everything", () => {
    expect(() => withAnswer(null, answer({}))).toThrow(/has to be everything/);
  });
});
