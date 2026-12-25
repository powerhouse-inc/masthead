import { moduleById, modules } from "./registry.js";

describe("modules", () => {
  it("lists each module once", () => {
    expect(modules.map(({ id }) => id)).toEqual([
      "blog",
      "substack",
      "mastodon",
      "dev",
      "wordpress",
      "ghost",
      "hashnode",
      "medium",
      "medium-import",
      "webhook",
      "bluesky",
      "telegram",
      "discord",
      "slack",
      "x",
      "linkedin",
      "mailchimp",
      "buttondown",
    ]);
  });

  it("finds a module by its id", () => {
    expect(moduleById("blog")?.name).toBe("Blog");
    expect(moduleById("nope")).toBeUndefined();
  });
});
