/** Beside the text: what really goes to the open place, as it looks there. */
import {
  createElement,
  memo,
  useEffect,
  useMemo,
  useRef,
  type RefObject,
} from "react";
import { compose } from "../../../../lib/compose.js";
import { publishInput } from "../../../../lib/publish-input.js";
import { notesFor } from "../../../../lib/sent/notes.js";
import type { Destination, PostDoc } from "../../lib/newsroom.js";
import { inSentence } from "../../lib/places.js";
import { slotOf } from "../../lib/standing.js";
import { delayText, MINUTE } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { mainLink } from "./link.js";
import { CopiesContext, useCopiesOf } from "./previews/copies.js";
import { previewOf } from "./previews/index.js";

export interface Caret {
  /** The words before the cursor. */
  before: string;
  length: number;
}

export const PreviewPart = memo(function PreviewPart({
  post,
  place,
  caret,
}: {
  /** As it is on the screen. */
  post: PostDoc;
  place: Destination;
  caret: Caret | null;
}) {
  const room = useRoom();
  const now = useMinute();
  const { state } = post;
  const { channelId, role, delayMinutes } = place;
  const module = room.moduleOf(channelId);
  const main = state.destinations.find((one) => one.role === "MAIN");
  const mainModule = main && room.moduleOf(main.channelId);
  const isThere = state.destinations.some((one) => one.channelId === channelId);
  const link = useMemo(() => mainLink(state, room), [state, room]);
  const sent = useMemo(() => {
    if (!module || !isThere) return null;
    const url = link?.url ?? null;
    const input = publishInput(state, channelId, module, {
      link: url,
      addressOf: ({ ref }) => ref,
      deliveryId: channelId,
    });
    const { media } = compose(state, channelId, module);
    return { input, media, notes: notesFor(module, input) };
  }, [state, channelId, module, isThere, link]);
  const page = useMemo(
    () => ({
      title: state.title,
      excerpt: state.excerpt,
      media:
        main && mainModule && main.channelId !== channelId
          ? compose(state, main.channelId, mainModule).media
          : null,
    }),
    [state, main, mainModule, channelId],
  );
  const copies = useCopiesOf(post);
  const frame = useRef<HTMLDivElement>(null);
  useFollow(frame, caret);

  if (!module || !sent) {
    return (
      <p className="text-mh-ink-soft">
        This place isn’t available any more, so there is nothing to show.
      </p>
    );
  }
  const { name, slug, language, timezone } = room.publication;
  const slot = slotOf(state);
  const start =
    state.publishingStartedAt == null
      ? slot
      : Date.parse(state.publishingStartedAt);
  const at =
    start === null
      ? null
      : Math.max(start, state.publishingStartedAt ? 0 : now) +
        delayMinutes * MINUTE;
  const channel = room.channel(channelId);
  const author = state.author ? room.fullName(state.author.id) : null;
  return (
    <>
      <div className="mb-2.5 flex min-h-8 items-center justify-between gap-3 text-mh-sm">
        <h2 className="font-semibold">On {inSentence(channelId, room)}</h2>
        <span className="text-mh-ink-soft">
          {role === "MAIN"
            ? module.delivery.kind === "handoff"
              ? "A person pastes it"
              : "The full post"
            : role === "POST"
              ? "On its own"
              : delayMinutes === 0
                ? "Right after the main post"
                : `${delayText(delayMinutes)} after the main post`}
        </span>
      </div>
      <div ref={frame} className="mh-cx-frame">
        <CopiesContext value={copies}>
          {createElement(previewOf(module), {
            input: sent.input,
            media: sent.media,
            module,
            settings: channel?.settings ?? [],
            account: channel?.accountLabel ?? null,
            publication: {
              name: name ?? "",
              slug: slug ?? null,
              language: language ?? null,
              timezone: timezone ?? null,
            },
            author,
            link,
            page,
            at,
          })}
        </CopiesContext>
        {sent.notes.length > 0 && (
          <ul className="mh-cx-notes" aria-label="About this preview">
            {sent.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
});

const PARAGRAPH = /\n[^\S\n]*\n/;

/** Keeps what is being written in sight. */
function useFollow(
  frame: RefObject<HTMLDivElement | null>,
  caret: Caret | null,
) {
  useEffect(() => {
    const element = frame.current;
    if (!element || !caret) return;
    const { scrollHeight, clientHeight } = element;
    if (scrollHeight <= clientHeight + 40) return;
    const parts = element.querySelector(".mh-pv-prose")?.children;
    // Paragraphs of the text and of the page are mostly the same. Where they
    // aren't, such as in a list, the part of the way is close enough.
    const index =
      caret.before.split(PARAGRAPH).filter((one) => one.trim()).length - 1;
    const part = parts?.[Math.min(Math.max(index, 0), parts.length - 1)];
    const top = part
      ? part.getBoundingClientRect().top -
        element.getBoundingClientRect().top +
        element.scrollTop
      : (caret.before.length / Math.max(1, caret.length)) * scrollHeight;
    const isInSight =
      top > element.scrollTop + 20 &&
      top < element.scrollTop + clientHeight * 0.75;
    if (!isInSight) element.scrollTo({ top: top - clientHeight * 0.3 });
  }, [frame, caret]);
}
