/**
 * Whether the words are saved, and what a person has to decide, in view at
 * every place of a long text. It has room of its own beside the part that
 * scrolls, so it never covers the text: at the bottom, and on a phone at the
 * top, where no keyboard comes over it.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { missedSlotOf, quoted, slotOf, titleOf } from "../../lib/standing.js";
import { capital } from "../../lib/time.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { fieldsOf, isSaved, type Field } from "../../lib/words.js";
import { Button, StatusMark, useToaster } from "../../ui/index.js";
import { keepCaretInView } from "./caret.js";
import { isStuck, type Draft, type DraftView } from "./draft.js";
import { useUploads } from "./drafts.js";
import { textsOf, type Texts } from "./fields.js";
import { fieldName, namesOf } from "./naming.js";
import { writersOf } from "./news.js";
import { CopyButton, NOTICES } from "./Notices.js";
import type { Version } from "./open-drafts.js";
import { Versions } from "./Versions.js";

/** Whether the header, in which `mark` is, has been scrolled out of view. */
function useIsAway(mark: Element | null): boolean {
  const [isAway, setAway] = useState(false);
  useEffect(() => {
    const head = mark?.closest("header");
    if (!head) return;
    const page = head.closest(".mh-scroll");
    const top = page?.querySelector(".mh-top");
    if (!top) return;
    let observer: IntersectionObserver | null = null;
    // What is under the band isn't in view, and a phone that is turned has
    // another band.
    const band = new ResizeObserver(() => {
      observer?.disconnect();
      observer = new IntersectionObserver(
        ([{ isIntersecting }]) => setAway(!isIntersecting),
        { root: page, rootMargin: `-${top.clientHeight}px 0px 0px` },
      );
      observer.observe(head);
    });
    band.observe(top);
    return () => {
      band.disconnect();
      observer?.disconnect();
    };
  }, [mark]);
  return isAway;
}

export function StateLine({
  draft,
  view,
  onShow,
}: {
  draft: Draft;
  view: DraftView;
  /** Goes to a text. */
  onShow: (field: Field) => void;
}) {
  const [mark, setMark] = useState<Element | null>(null);
  const app = mark?.closest(".mh-app") ?? null;
  const isAway = useIsAway(mark);
  const isAsking = isStuck(view.saving) || view.leftovers.length > 0;
  const isShown = isAway || isAsking;

  // Whatever is pressed from now on is about what has just been drawn.
  useLayoutEffect(() => draft.saw(view), [draft, view]);

  useEffect(() => {
    /** Out of habit many press it to save. Here it leads to the question. */
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "s" || event.shiftKey || event.altKey) {
        return;
      }
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      void draft.flush();
      app?.querySelector<HTMLElement>(".mh-state button")?.focus();
    };
    app?.addEventListener("keydown", onKeyDown as EventListener);
    return () =>
      app?.removeEventListener("keydown", onKeyDown as EventListener);
  }, [app, draft]);

  return (
    <>
      <span ref={setMark} hidden />
      {app &&
        isShown &&
        createPortal(
          <Line
            draft={draft}
            view={view}
            isAsking={isAsking}
            onShow={onShow}
          />,
          app,
        )}
    </>
  );
}

function Line({
  draft,
  view,
  isAsking,
  onShow,
}: {
  draft: Draft;
  view: DraftView;
  isAsking: boolean;
  onShow: (field: Field) => void;
}) {
  const room = useRoom();
  const line = useRef<HTMLDivElement>(null);
  const [files] = useUploads(draft.postId);
  const { post, saving } = view;
  const isMissed = missedSlotOf(post.state, room.rules) !== null;

  // It takes room from the text, which stays where it is under the eyes.
  useLayoutEffect(() => {
    const element = line.current;
    const scroller = element?.parentElement?.querySelector(".mh-scroll");
    if (!element || !scroller) return;
    let height = 0;
    const isAbove = () =>
      element.getBoundingClientRect().top <
      scroller.getBoundingClientRect().top;
    const adjust = (next: number) => {
      if (isAbove() && scroller.scrollTop > 0) {
        scroller.scrollTop += next - height;
      }
      height = next;
      element.parentElement?.style.setProperty(
        "--mh-state-height",
        `${next}px`,
      );
      keepCaretInView(scroller);
    };
    adjust(element.offsetHeight);
    const observer = new ResizeObserver(() => {
      if (element.offsetHeight !== height) adjust(element.offsetHeight);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      if (scroller.scrollTop > 0 && isAbove()) scroller.scrollTop -= height;
    };
  }, []);

  return (
    <div
      ref={line}
      className="mh-state"
      data-asks={isAsking || undefined}
      role="region"
      aria-label="Whether it is saved"
    >
      {isAsking ? (
        <Trouble draft={draft} view={view} onShow={onShow} />
      ) : (
        <>
          <StatusMark status={isMissed ? "MISSED" : post.state.status} />
          <span className="min-w-0 flex-1 truncate font-semibold">
            {view.words.title?.trim() || titleOf(post)}
          </span>
          <span className="text-mh-ink-soft">
            {saving.is !== "saved"
              ? "Saving"
              : files.length > 0
                ? "The text is saved. A file isn’t added yet"
                : "Saved"}
          </span>
        </>
      )}
    </div>
  );
}

const Says = ({
  isUrgent = true,
  children,
  actions,
}: {
  isUrgent?: boolean;
  children: ReactNode;
  actions: ReactNode;
}) => (
  <>
    <div
      role={isUrgent ? "alert" : "status"}
      className="min-w-0 flex-[1_1_18rem] wrap-anywhere"
    >
      {children}
    </div>
    <div className="flex flex-wrap items-center gap-2">{actions}</div>
  </>
);

/** Each text that isn't saved, beside the one that is. */
function versionsIn({ words, post }: DraftView): Version[] {
  const saved = textsOf(post.state) as Partial<Texts>;
  return fieldsOf(words)
    .map((field) => ({
      ...{ field, mine: words[field] ?? "", theirs: saved[field] ?? null },
    }))
    .filter(({ field, mine, theirs }) => !isSaved(field, mine, theirs ?? ""));
}

/** What isn't saved and why, and what a person can do about it. */
function Trouble({
  draft,
  view,
  onShow,
}: {
  draft: Draft;
  view: DraftView;
  onShow: (field: Field) => void;
}) {
  const room = useRoom();
  const now = useMinute();
  const { say } = useToaster();
  const { online } = useReady();
  const { saving, post, clashes, isKept } = view;
  const loose = !isKept && <OnlyHere view={view} />;
  if (saving.is === "held") {
    const at = slotOf(post.state);
    const goes =
      at !== null && at > now
        ? ` and goes out ${room.times.whenAt(at, now)} without it`
        : "";
    return (
      <Says
        actions={
          <>
            <Button look="solid" onClick={() => draft.consent()}>
              Save my change
            </Button>
            <Button
              onClick={() => {
                const undo = draft.revert();
                say({
                  text: `${quoted(post)} has its approved text again.`,
                  undo,
                });
              }}
            >
              Undo it
            </Button>
            {loose}
          </>
        }
      >
        <b className="font-semibold">Your change isn’t saved yet.</b> The post
        is approved{goes}. With your change, somebody has to approve it again
        first.
        <details>
          <summary className="mh-link w-fit cursor-pointer">
            Look at both versions
          </summary>
          <div className="max-h-[40vh] overflow-y-auto">
            <Versions versions={versionsIn(view)} />
          </div>
        </details>
      </Says>
    );
  }
  if (saving.is === "clash") {
    const [[field, { base }]] = clashes;
    const who = capital(namesOf(writersOf(field, base, post), room));
    return (
      <Says
        actions={
          <>
            <Button look="solid" onClick={() => onShow(field)}>
              Choose
            </Button>
            {loose}
          </>
        }
      >
        <b className="font-semibold">Not saved yet.</b> {who} changed{" "}
        {fieldName(field, room)} at the same time as you, so there are two
        versions of it.
      </Says>
    );
  }
  if (saving.is === "unsaved") {
    return (
      <Says
        actions={
          <>
            {/* Offline it can't help, and goes on by itself afterwards. */}
            {online && <Button onClick={draft.retry}>Try now</Button>}
            {loose}
          </>
        }
      >
        <b className="font-semibold">Not saved.</b>{" "}
        {online ? saving.why.message : "It will be, once you are online again."}
        {isKept &&
          " Your words are kept on this device, also for 7 days after you sign out."}
      </Says>
    );
  }
  return (
    <Says
      actions={
        <>
          <Button
            onClick={() =>
              document
                .getElementById(NOTICES)
                ?.scrollIntoView({ block: "center" })
            }
          >
            Show them
          </Button>
          {loose}
        </>
      }
    >
      <b className="font-semibold">Some of your words aren’t in the post.</b>{" "}
      They have no place in it any more.
    </Says>
  );
}

/** The device is full, or keeps nothing. */
function OnlyHere({ view: { words, post, leftovers } }: { view: DraftView }) {
  const room = useRoom();
  const saved = post.state;
  const texts = [
    ...fieldsOf(words).map((field) => ({ field, text: words[field] ?? "" })),
    ...leftovers,
  ].filter(({ text }) => text.trim() !== "" && !saved.body.includes(text));
  const all = texts
    .map(({ field, text }) => `${fieldName(field, room)}:\n${text}`)
    .join("\n\n");
  return (
    <>
      <span role="alert" className="font-semibold text-mh-red">
        This device can’t keep your words. They are only on this page.
      </span>
      <CopyButton text={all} label="Copy them" />
    </>
  );
}
