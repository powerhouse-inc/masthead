import { describe, expect, it } from "vitest";
import { modules } from "../../integrations/registry.js";
import type { PublishInput } from "../../integrations/types.js";
import { articleAt, emailAt } from "./article.js";
import { blueskyCard, linkedinCard } from "./cards.js";
import { marksIn, namesToldBy } from "./marks.js";
import { notesFor } from "./notes.js";

const LINK = "https://putright.example/post";
const input: PublishInput = {
  role: "COPY",
  title: "A post",
  text: "Some words.",
  html: "<p>Some words.</p>",
  markdown: "Some words.",
  excerpt: "In short.",
  tags: ["one", "two words", "C#", "four", "five"],
  link: LINK,
  canonicalUrl: LINK,
  media: [],
  deliveryId: "d-1",
};
const image: PublishInput["media"][number] = {
  url: "https://masthead.example/m/1",
  kind: "IMAGE",
  mimeType: "image/png",
  bytes: 1,
  alt: "A press",
  aiGenerated: true,
};
const module = (id: string) => modules.find((one) => one.id === id)!;

/** The parts of a text that a place marks, with what they are. */
const marked = (id: string, text: string) =>
  marksIn(id, text).map(({ from, to, is }) => `${is} ${text.slice(from, to)}`);

describe("the marks of a short text", () => {
  const text =
    "See https://example.com/a_(b). Or www.example.com, @anna and @bo@social.example #repair #42 a@b.example";

  it("are those of each platform", () => {
    expect(marked("x", text)).toEqual([
      "link https://example.com/a_(b)",
      "link www.example.com",
      // X knows no names with a server.
      "name @anna",
      "tag #repair",
    ]);
    expect(marked("mastodon", text)).toEqual([
      "link https://example.com/a_(b)",
      "name @anna",
      "name @bo@social.example",
      "tag #repair",
    ]);
    // Its piece marks no names, so that nobody is mentioned.
    expect(marked("bluesky", text)).toEqual([
      "link https://example.com/a_(b)",
      "tag #repair",
    ]);
    expect(marked("linkedin", text)).toEqual(marked("bluesky", text));
    expect(marked("telegram", "www.example.com. @anna_b #tag")).toEqual([
      "link www.example.com",
      "name @anna_b",
      "tag #tag",
    ]);
    expect(marked("discord", text)).toEqual(["link https://example.com/a_(b)"]);
  });

  it("don't take long over a text without spaces", () => {
    const long = `https://example.com/${"a.b".repeat(20_000)}`;
    const start = performance.now();
    expect(marked("x", long)).toHaveLength(1);
    expect(marked("telegram", long)).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("say whom a post would notify, each once", () => {
    expect(namesToldBy("x", "@anna, @bo and @anna")).toEqual(["@anna", "@bo"]);
    expect(namesToldBy("bluesky", "@anna")).toEqual([]);
  });
});

describe("the whole post at each place", () => {
  it("has the tags that the place uses", () => {
    expect(articleAt("medium", input).tags).toEqual(["one", "two words", "C#"]);
    expect(articleAt("dev", input).tags).toEqual([
      "one",
      "twowords",
      "csharp",
      "four",
    ]);
    expect(articleAt("wordpress", input).tags).toEqual(input.tags);
    expect(articleAt("substack", input).tags).toEqual([]);
  });

  it("says below a copy where it was first, unless the connection doesn't", () => {
    const line = "First published at";
    expect(articleAt("wordpress", input).html).toContain(line);
    const off = [{ key: "firstPublishedLine", value: "false" }];
    expect(articleAt("wordpress", input, off).html).not.toContain(line);
    const main = { ...input, role: "MAIN" as const };
    expect(articleAt("wordpress", main).html).not.toContain(line);
  });

  it("shows the summary only where it goes", () => {
    expect(articleAt("hashnode", input).summary).toBe("In short.");
    expect(articleAt("medium", input)).toMatchObject({
      summary: null,
      left: ["summary"],
    });
    expect(articleAt("dev", input)).toMatchObject({
      summary: null,
      beside: [
        { name: "In link cards", text: "In short." },
        { name: "Named as the original", text: LINK },
      ],
    });
    const none = { ...input, excerpt: " ", canonicalUrl: undefined };
    expect(articleAt("dev", none).beside).toEqual([]);
  });
});

describe("an email", () => {
  const html =
    '<p>Look <img src="https://example.com/1.png" alt="A mill"> *|FNAME|*</p>';
  const markdown = "Look ![A mill](https://example.com/1.png) {{ name }} <b>";

  it("holds the title and the way to the page at Mailchimp", () => {
    const email = emailAt("mailchimp", { ...input, html })!;
    expect(email).toMatchObject({ title: "A post", online: LINK });
    expect(email.html).toBe("<p>Look <em>A mill</em> *\u200b|FNAME|*</p>");
    const main = { ...input, link: undefined, canonicalUrl: undefined };
    expect(emailAt("mailchimp", main)!.online).toBeNull();
  });

  it("holds the text alone at Buttondown, as its readers see it", () => {
    const email = emailAt("buttondown", { ...input, markdown })!;
    expect(email).toMatchObject({ title: null, online: null });
    expect(email.html).toBe(
      "<p>Look <em>A mill</em> {{ name }} &lt;b&gt;</p>\n",
    );
    expect(emailAt("dev", input)).toBeNull();
  });
});

describe("the card of a link", () => {
  it("is there for a teaser without a video", () => {
    const teaser = { ...input, role: "TEASER" as const };
    expect(blueskyCard(teaser)).toEqual({
      uri: LINK,
      title: "A post",
      description: "In short.",
    });
    expect(blueskyCard({ ...teaser, title: "" })!.title).toBe(
      "putright.example",
    );
    const video = { ...image, kind: "VIDEO" as const };
    expect(blueskyCard({ ...teaser, media: [video] })).toBeNull();
    expect(linkedinCard({ ...teaser, media: [video] })).toBeNull();
    expect(blueskyCard({ ...teaser, link: undefined })).toBeNull();
    const long = linkedinCard({ ...teaser, title: "word ".repeat(100) })!;
    expect(long.title.length).toBeLessThan(400);
    expect(long.title.endsWith("…")).toBe(true);
  });
});

describe("what a preview says beside the text", () => {
  const notes = (id: string, more: Partial<PublishInput> = {}) =>
    notesFor(module(id), { ...input, ...more });

  it("says where nobody is told that it was made with AI", () => {
    const media = [image];
    expect(notes("mastodon", { media })).toEqual([
      "Mastodon doesn’t show that the image was made with AI.",
    ]);
    expect(notes("x", { media })).toEqual([]);
    expect(notes("mastodon")).toEqual([]);
    const video = { ...image, kind: "VIDEO" as const };
    expect(notes("discord", { media: [video] })).toEqual([
      "Discord doesn’t show that the video was made with AI.",
    ]);
    expect(notes("webhook", { media })).toEqual([
      "The other side decides how it looks. It is told that the image was made with AI.",
    ]);
    expect(notes("webhook")).toEqual(["The other side decides how it looks."]);
  });

  it("says whom the post tells about itself", () => {
    expect(notes("x", { text: "With @anna" })).toEqual([
      "X tells @anna about this post, if there is such an account.",
    ]);
    expect(notes("mastodon", { text: "With @anna and @bo" })).toEqual([
      "Mastodon tells @anna and @bo about this post, if there are such accounts.",
    ]);
  });

  it("says what doesn't go there, and what becomes of images", () => {
    expect(notes("medium")).toEqual(["Medium doesn’t get the summary."]);
    expect(notes("substack")).toEqual(["Substack doesn’t get the tags."]);
    const markdown = "![A mill](https://example.com/1.png)";
    expect(notes("mailchimp", { markdown })).toEqual([
      "Images in the text are left out of the email. Their descriptions are sent, in italics.",
      "Mailchimp adds its footer, with your postal address and the link to unsubscribe.",
    ]);
    expect(notes("buttondown", { text: '"So"' })).toEqual([
      "Buttondown writes straight quotes, -- and ... as typographic ones.",
    ]);
  });
});
