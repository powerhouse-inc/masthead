import { articlesSource, setArticlesSource } from "./source.js";
import { blog, memoryArticles } from "./testing.js";

describe("the source of the articles", () => {
  afterEach(() => setArticlesSource(null));

  it("knows no blog until it is set", async () => {
    await expect(articlesSource().blog("the-daily")).resolves.toBeNull();
    await expect(articlesSource().list(blog(), { first: 5 })).resolves.toEqual({
      items: [],
      next: null,
    });
    await expect(articlesSource().one(blog(), "x")).resolves.toBeNull();
    await expect(articlesSource().tags(blog())).resolves.toEqual([]);
  });

  it("is the one that was set", () => {
    const { source } = memoryArticles(blog(), []);
    setArticlesSource(source);
    expect(articlesSource()).toBe(source);
  });
});
