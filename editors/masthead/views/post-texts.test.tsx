/**
 * On the Desk and the Board, a text says itself what in it has to be on the
 * screen before somebody can approve it. `ui/use-seen.ts` goes by that.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sampleNewsroom } from "../dev/sample.js";
import type { PostDoc, PostState } from "../lib/newsroom.js";
import { ReadyProvider } from "../lib/use-newsroom.js";
import { HostContext, type Host } from "../shell/host.js";
import { PostTexts } from "./PostTexts.js";

const newsroom = sampleNewsroom();
const ready = newsroom.snapshot();
const sample = (id: string) => ready.posts.find((one) => one.id === id)!;

const host: Host = {
  isDark: false,
  setDark: () => undefined,
  openDrive: () => Promise.resolve(),
};
const markup = (post: PostDoc, only?: string) =>
  renderToStaticMarkup(
    <HostContext value={host}>
      <ReadyProvider newsroom={newsroom} ready={ready}>
        <PostTexts post={post} only={only} />
      </ReadyProvider>
    </HostContext>,
  );

/** The names of all that has to be seen, each once. */
const toSee = (post: PostDoc, only?: string) => [
  ...new Set(
    [...markup(post, only).matchAll(/data-see="([^"]*)"/g)].map(
      ([, key]) => key,
    ),
  ),
];

/** A post in review with these paragraphs, of which `old` are approved. */
function inReview(old: readonly string[], rows: readonly string[]): PostDoc {
  const post = sample("sewing");
  const { title, slug, excerpt, tags, media, coverId } = post.state;
  const { destinations, contributors, contentRevision } = post.state;
  const state: PostState = {
    ...post.state,
    status: "IN_REVIEW",
    body: rows.join("\n\n"),
    // What is out can’t lose its approval by the rules of today.
    publishingStartedAt: post.state.createdAt,
  };
  const text = { title, slug, excerpt, tags, media, coverId };
  const by = { destinations, contributors, contentRevision, reviews: [] };
  return {
    ...post,
    state,
    approved: { ...text, ...by, body: old.join("\n\n") },
  };
}

const [TUE, GLUE, WED] = ["Until Tuesday.", "Bring glue.", "Until Wednesday."];

describe("what somebody has to see on the Desk and the Board", () => {
  it("has a name that says in which line it stands", () => {
    const old = [TUE, GLUE, TUE];
    const last = toSee(inReview(old, [TUE, GLUE, WED]));
    const first = toSee(inReview(old, [WED, GLUE, TUE]));
    const both = toSee(inReview(old, [WED, GLUE, WED]));
    expect(last.length).toBeGreaterThan(0);
    expect(first.some((key) => last.includes(key))).toBe(false);
    expect(both.length).toBe(2 * last.length);
  });

  it("keeps the names of lines that stay as they are", () => {
    const old = [TUE, GLUE, TUE];
    const before = toSee(inReview(old, [TUE, GLUE, WED]));
    const after = toSee(inReview(old, [TUE, "And tea.", GLUE, WED]));
    expect(before.every((key) => after.includes(key))).toBe(true);
    expect(after.length).toBeGreaterThan(before.length);
  });

  it("names another image and the copies of outside ones, also for one place", () => {
    const post = inReview([TUE], [TUE]);
    const [cover] = post.state.media;
    const other = {
      ...cover,
      id: "other",
      ref: "attachment://v1:other" as const,
    };
    const media = [cover, other];
    const FAR = "https://far.example/a.png";
    const change = { mediaId: "other", text: `![A lamp](${FAR})` };
    const destinations = post.state.destinations.map((one) =>
      one.role === "MAIN" ? { ...one, ...change } : one,
    );
    const { channelId } = destinations.find(({ role }) => role === "MAIN")!;
    const changed: PostDoc = {
      ...post,
      state: { ...post.state, media, destinations },
      approved: { ...post.approved!, media },
      outside: [{ url: FAR, state: "COPIED", why: null }],
    };
    const seen = toSee(changed, channelId).join("\n");
    expect(seen).toContain("file attachment://v1:other");
    expect(seen).toContain(`outside ${FAR}`);
    expect(markup(changed, channelId)).toContain("Another image now");
  });
});
