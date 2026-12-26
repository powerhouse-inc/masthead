/**
 * People approve what the preview shows. So for every module that a piece posts
 * for, posts at random go both ways: through the real piece to a platform that
 * is played on this computer, and into the preview. The two have to say the same.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { modules } from "../../../../../integrations/registry.js";
import type { IntegrationModule } from "../../../../../integrations/types.js";
import { blocking, compose, problems } from "../../../../../lib/compose.js";
import { publishInput } from "../../../../../lib/publish-input.js";
import { notesFor } from "../../../../../lib/sent/notes.js";
import {
  FILES,
  sendTo,
} from "../../../../../pieces/shared/platforms-testing.js";
import { fileIn, readAt, readHtml } from "../../../dev/as-sent.js";
import { MAIN_LINK, randomPost } from "../../../dev/random-post.js";
import { sampleNewsroom } from "../../../dev/sample.js";
import { ReadyProvider } from "../../../lib/use-newsroom.js";
import type { MainLink } from "../link.js";
import { previewOf } from "./index.js";

const POSTS = 60;
const sending = modules.filter(({ delivery }) => delivery.kind === "piece");
const newsroom = sampleNewsroom();
const ready = newsroom.snapshot();
const LINK: MainLink = {
  url: MAIN_LINK,
  text: MAIN_LINK,
  site: "putright.example",
  says: MAIN_LINK,
};

/** What stands in the parts of the preview that name something that is sent. */
function partsOf(markup: string) {
  const found = new Map<string, string[]>();
  const open: { tag: string; name: string | null; from: number }[] = [];
  const buttons = /<button\b[^]*?<\/button>/g;
  const alts = [...markup.matchAll(/data-alt="([^"]*)"/g)].map(
    ([, alt]) => readHtml(alt).text,
  );
  const html = markup.replace(buttons, "");
  for (const match of html.matchAll(
    /<(\/?)([a-z][a-z\d]*)((?:"[^"]*"|[^">])*)>/g,
  )) {
    const [all, end, tag, attributes] = match;
    if (/^(?:img|br|hr|input|path|circle)$/.test(tag) || all.endsWith("/>")) {
      continue;
    }
    if (!end) {
      const name = /data-(?:sent|is)="([^"]*)"/.exec(attributes)?.[1] ?? null;
      open.push({ tag, name, from: match.index + all.length });
      continue;
    }
    const { name, from } = open.pop()!;
    if (name === null) continue;
    const { text } = readHtml(html.slice(from, match.index));
    found.set(name, [...(found.get(name) ?? []), text]);
  }
  return { alts, of: (name: string) => found.get(name) ?? [] };
}

/** Words and signs. How lines and blocks are apart is the platform's. */
const close = (text: string) => text.replace(/[\s\u200b]+/g, "");
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

function show(module: IntegrationModule, seed: number) {
  const { state, place } = randomPost(seed, module);
  const fine = () => ({
    enabled: true,
    connected: true,
    settings: [{ key: "longPosts", value: "yes" }],
  });
  if (blocking(problems(state, () => module, fine, module.id)).length > 0) {
    return null;
  }
  const input = publishInput(state, module.id, module, {
    link: MAIN_LINK,
    addressOf: ({ ref }) => ref,
    deliveryId: `delivery-${seed}`,
  });
  const { media } = compose(state, module.id, module);
  const preview = createElement(previewOf(module), {
    input,
    media,
    module,
    settings: [],
    account: null,
    publication: {
      name: "Put Right",
      slug: "p",
      language: "en",
      timezone: null,
    },
    author: "Somebody Else",
    link: LINK,
    page: { title: state.title, excerpt: state.excerpt, media: null },
    at: null,
  });
  const markup = renderToStaticMarkup(
    <ReadyProvider newsroom={newsroom} ready={ready}>
      {preview}
    </ReadyProvider>,
  );
  const isWithout = state.coverId !== null && place.withoutMedia;
  return { input, media, markup, isWithout };
}

describe.each(sending.map((module) => [module.id, module] as const))(
  "the preview of %s",
  (id, module) => {
    it(`says what the piece sends, in ${POSTS} random posts`, async () => {
      let count = 0;
      const met = { files: 0, without: 0, long: 0 };
      for (let seed = 1; count < POSTS; seed++) {
        const shown = show(module, seed);
        if (!shown) continue;
        count++;
        const { input, media, markup, isWithout } = shown;
        const given = await sendTo(id, input);
        expect(given.error, `seed ${seed}`).toBeNull();
        const sent = await readAt(id, given.posts, given.requests, input);
        const parts = partsOf(markup);
        const isFolded = markup.includes("mh-pv-more");
        const about = `seed ${seed}\n${input.markdown}`;

        // The file that goes along, and the words about it. A page that is read
        // out names it by them.
        const file = fileIn(given.requests, input, FILES);
        const shownFile =
          /class="mh-media" role="img" aria-label="([^"]*)" data-kind="(\w+)"/.exec(
            markup,
          );
        expect(shownFile?.[2] ?? null, about).toBe(file?.kind ?? null);
        if (file?.isDescribed) {
          expect(readHtml(shownFile![1]).text, about).toBe(media?.alt);
        }
        if (file) met.files++;
        if (isWithout) met.without++;
        if (isFolded) met.long++;

        // No place is told who wrote it: it shows whose account it is.
        expect(markup, about).not.toContain("Somebody Else");
        // The link stands where the text says so, also in the Markdown.
        if (input.link) expect(sent.text, about).not.toContain("{link}");

        const text = parts.of("text").join("");
        const online = parts.of("online").join("");
        if (isFolded) {
          const [start] = [text.trimEnd()];
          expect(sent.text.startsWith(start), about).toBe(true);
        } else if (module.content.shape === "short") {
          // Also its spaces and lines, which every platform keeps.
          expect(text, about).toBe(sent.text);
        } else {
          expect(close(text + online), about).toBe(close(sent.text));
        }
        if (id !== "buttondown" && !module.content.audience) {
          expect(parts.alts, about).toEqual(sent.alts);
        } else {
          // Its readers get no image of the text, and see none here.
          expect([parts.alts, sent.alts], about).toEqual([[], []]);
        }

        const same = (name: string, value: string | undefined) =>
          expect(tidy(parts.of(name).join()), `${name}, ${about}`).toBe(
            tidy(value ?? ""),
          );
        if (module.content.shape === "article") {
          same("title", sent.title);
          same("summary", sent.summary);
          same("subject", sent.subject);
          same("inbox", sent.inbox);
          expect(parts.of("tag").map(tidy), about).toEqual(
            (sent.tags ?? []).map(tidy),
          );
          expect(parts.of("beside").map(tidy), about).toEqual(
            (sent.beside ?? []).map(tidy),
          );
        } else if (!isFolded) {
          if (sent.tags) expect(parts.of("tag"), about).toEqual(sent.tags);
          if (sent.links) expect(parts.of("link"), about).toEqual(sent.links);
        }
        if (id === "telegram") {
          expect(markup.includes("mh-pv-card"), about).toBe(sent.card !== null);
        } else if (sent.card !== undefined) {
          same("card-title", sent.card?.title);
          same("card-text", sent.card?.text);
          expect(markup.includes("mh-pv-card"), about).toBe(sent.card !== null);
        }

        // Readers are told only where the place is told.
        expect(parts.of("ai").length > 0, about).toBe(sent.saysAi);
        const isNoted = notesFor(module, input).some((note) =>
          note.includes("doesn’t show that"),
        );
        expect(isNoted, about).toBe(
          Boolean(media?.aiGenerated) && !sent.saysAi,
        );
      }
      // What is compared has to be there, or nothing would be noticed.
      const { image, video } = module.content;
      if (image.use !== "none" || video.use !== "none") {
        expect(met.files).toBeGreaterThan(9);
        expect(met.without).toBeGreaterThan(0);
      }
      if (id === "x") expect(met.long).toBeGreaterThan(9);
    }, 60_000);
  },
);
