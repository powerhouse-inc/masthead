/** Where a post is written, checked, approved and planned. */
import {
  memo,
  startTransition,
  useCallback,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { can } from "../../../../lib/roles.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf, type Place } from "../../lib/place.js";
import { placesOf } from "../../lib/places.js";
import { slugFor } from "../../lib/slug.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { idIn, isPlace, type Field } from "../../lib/words.js";
import { EmptyState, LinkButton, Tabs, useToaster } from "../../ui/index.js";
import { After } from "./After.js";
import { AskFirst } from "./AskFirst.js";
import { Clashes } from "./Clashes.js";
import { Details } from "./Details.js";
import { isLocked, type Draft } from "./draft.js";
import { useDraft, useDraftView, useUploads } from "./drafts.js";
import { Head } from "./Head.js";
import { InkField } from "./InkField.js";
import { MediaPart } from "./MediaPart.js";
import { whyNotFile } from "./takes.js";
import { Notices } from "./Notices.js";
import { AddPlace, PlaceLine } from "./PlaceLine.js";
import { Places, tabId } from "./Places.js";
import { PreviewPart, type Caret } from "./PreviewPart.js";
import { More } from "./More.js";
import { NextStep } from "./NextStep.js";
import { Plan, SlotButton } from "./Plan.js";
import { RefusedPart, useRefusedChange } from "./RefusedPart.js";
import { withChange } from "./refused.js";
import { ReviewPart } from "./ReviewPart.js";
import { Problems } from "./Problems.js";
import { TextPart } from "./TextPart.js";
import { fieldOf } from "./typed.js";
import { useAdvice } from "./use-advice.js";
import { useColoring } from "./use-coloring.js";
import { usePresence } from "./use-presence.js";

export function Composer({ place }: { place: Place }) {
  const { posts } = useReady();
  const post = posts.find(({ id }) => id === place.id);
  return post ? (
    <Open key={post.id} post={post} tab={place.detail} />
  ) : (
    <div className="px-(--mh-gutter) pt-6 pb-20">
      <EmptyState
        title="This post isn’t here"
        action={
          <LinkButton look="solid" href={hrefOf("desk")}>
            Back to the desk
          </LinkButton>
        }
      >
        It may belong to another publication, or the link is incomplete.
      </EmptyState>
    </div>
  );
}

function Open({ post, tab }: { post: PostDoc; tab: string | null }) {
  const draft = useDraft(post.id);
  // It is there within a frame, so nothing says that it loads.
  return draft && <Writing draft={draft} tab={tab} />;
}

/** The open tab, which the address follows, so a reload comes back to it. */
function useTab(post: PostDoc, asked: string | null) {
  const [chosen, setChosen] = useState(asked);
  const [before, setBefore] = useState(asked);
  if (asked !== before) {
    setBefore(asked);
    setChosen(asked);
  }
  const places = placesOf(post.state);
  const open =
    places.find(({ channelId }) => channelId === chosen) ?? places.at(0);
  const choose = useCallback(
    (channelId: string) => {
      setChosen(channelId);
      window.history.replaceState(
        window.history.state,
        "",
        hrefOf("post", post.id, channelId),
      );
    },
    [post.id],
  );
  return [open ?? null, choose] as const;
}

type View = "text" | "preview" | "review";
const PHONE_VIEWS = [
  { id: "text", label: "Text" },
  { id: "preview", label: "Preview" },
  { id: "review", label: "Review" },
] as const;

function Writing({ draft, tab }: { draft: Draft; tab: string | null }) {
  // The field that is typed in follows each key by itself. What is around it
  // comes a moment later, and never holds up the next key.
  const view = useDeferredValue(useDraftView(draft));
  const { post, words } = view;
  const room = useRoom();
  const [place, choose] = useTab(post, tab);
  const [shown, setShown] = useState<View>("text");
  const [whose, setWhose] = useState<string | null>(null);
  const [caret, setCaret] = useState<Caret | null>(null);
  /** The preview follows when there is time for it. */
  const followCaret = useCallback(
    (next: Caret) => startTransition(() => setCaret(next)),
    [],
  );
  const input = useRef<HTMLTextAreaElement>(null);
  const openId = place?.channelId ?? null;
  const advice = useAdvice(view, openId);
  const coloring = useColoring(post);
  usePresence(post.id, words);

  const mayEdit = can(
    room.me.role,
    "editPost",
    post.state.author?.id === room.me.id,
  );
  const locked = !mayEdit || isLocked(post.state);
  const isOut =
    post.state.status === "PUBLISHING" || post.state.status === "PUBLISHED";
  const isFirst =
    place === null || placesOf(post.state).at(0)?.channelId === place.channelId;

  const me = room.me.id;
  const show = useCallback(
    (field: Field, by: readonly string[]) => {
      if (isPlace(field)) choose(idIn(field));
      setShown("text");
      setWhose(by.find((id) => id !== me) ?? null);
      if (field !== "body") return;
      const now = draft.view();
      const places = placesOf(now.post.state);
      const showing = places.filter(
        (one) => fieldOf(one, now.words) === "body",
      );
      if (!showing.some((one) => one.channelId === openId)) {
        if (showing.length > 0) choose(showing[0].channelId);
      }
    },
    [draft, choose, me, openId],
  );

  const [, uploads] = useUploads(post.id);
  const { say } = useToaster();
  const isOwn =
    place !== null &&
    (place.role !== "MAIN" || place.mediaId !== null || place.withoutMedia);
  const target = isOwn ? place.channelId : null;
  const onFiles = useCallback(
    (files: readonly File[]) => {
      const why = files.map(whyNotFile).find((one) => one !== null);
      if (why) say({ text: why, isRefusal: true });
      const fit = files.filter((file) => whyNotFile(file) === null);
      if (fit.length > 0) uploads.add(fit, target);
      return files.length > 0;
    },
    [uploads, target, say],
  );

  const mayHandle = can(room.me.role, "handleDelivery", false);
  const [change, setChange, endChange] = useRefusedChange(post, place);
  const previewed = useMemo(
    () =>
      change && openId && mayHandle
        ? withChange(advice.typed, openId, change)
        : advice.typed,
    [change, openId, mayHandle, advice.typed],
  );

  const [isPlanning, setPlanning] = useState(false);
  const openPlan = useCallback(() => setPlanning(true), []);
  /** To what stands in the way, on a phone in another view. */
  const goTo = useCallback(
    (channelId: string | null) => {
      if (channelId !== null) choose(channelId);
      setShown("text");
      const field = channelId === null ? "mh-cx-title" : tabId(channelId);
      requestAnimationFrame(() => {
        const element = document.getElementById(field);
        element?.scrollIntoView({ block: "center" });
        (element?.querySelector("textarea") ?? element)?.focus();
      });
    },
    [choose],
  );

  const addPlace = useMemo(
    () => !locked && <AddPlace draft={draft} post={post} />,
    [locked, draft, post],
  );

  return (
    <AskFirst post={post}>
      <div className="px-(--mh-gutter) pt-4 pb-20">
        <Head draft={draft} post={post} saving={view.saving}>
          <NextStep
            draft={draft}
            view={view}
            typed={advice.typed}
            problems={advice.all}
          />
          <SlotButton post={post} onOpen={openPlan} />
          <More draft={draft} post={post} />
        </Head>
        <Notices draft={draft} view={view} onShow={show} />
        <Title
          draft={draft}
          view={view}
          coloring={coloring("title")}
          isLocked={locked}
          whose={whose}
          next={input}
        />
        <Problems found={advice.all} spot="title" />
        <Places
          post={advice.typed}
          selected={openId}
          onSelect={choose}
          problems={advice.all}
          lengths={advice.lengths}
        >
          {addPlace}
        </Places>
        <div className="mh-views">
          <Tabs
            label="Show"
            name="mh-cx-view"
            tabs={PHONE_VIEWS}
            selected={shown}
            onSelect={setShown}
          />
        </div>
        <div
          className="mh-cols"
          data-view={shown}
          id="mh-cx-panel"
          role="tabpanel"
          aria-labelledby={place ? tabId(place.channelId) : undefined}
        >
          <section className="mh-cx-text min-w-0" aria-label="Text">
            {place && (
              <div className="mb-4 grid gap-2">
                <PlaceLine
                  draft={draft}
                  post={post}
                  place={place}
                  mayEdit={!locked}
                />
                <Problems found={advice.here} spot="place" />
              </div>
            )}
            {locked && <Locked post={post} mayEdit={mayEdit} />}
            {change && place && mayHandle && (
              <div className="mb-6">
                <RefusedPart
                  draft={draft}
                  post={post}
                  place={place}
                  change={change}
                  onChange={setChange}
                  onDone={endChange}
                />
              </div>
            )}
            <TextPart
              draft={draft}
              view={view}
              advice={advice}
              place={place}
              coloring={coloring}
              isLocked={locked}
              whose={whose}
              onWhose={setWhose}
              onCaret={followCaret}
              onFiles={onFiles}
              input={input}
            />
            <MediaPart
              draft={draft}
              view={view}
              advice={advice}
              place={place}
              coloring={coloring}
              isLocked={locked}
              onFiles={onFiles}
            />
            {isFirst && (
              <Details
                draft={draft}
                view={view}
                coloring={coloring}
                isLocked={locked}
                problems={advice.all}
              />
            )}
          </section>
          <div className="mh-side">
            <section className="mh-cx-preview" aria-label="Preview">
              {place && (
                <PreviewPart post={previewed} place={place} caret={caret} />
              )}
            </section>
            <aside className="mh-cx-review" aria-label="Review">
              <ReviewPart
                draft={draft}
                view={view}
                typed={advice.typed}
                problems={advice.all}
                whose={whose}
                onWhose={setWhose}
                onGo={goTo}
                onPlan={openPlan}
              >
                {isOut && <After draft={draft} post={post} onGo={goTo} />}
              </ReviewPart>
            </aside>
          </div>
        </div>
        {isPlanning && (
          <Plan draft={draft} post={post} onClose={() => setPlanning(false)} />
        )}
      </div>
    </AskFirst>
  );
}

const Title = memo(function Title({
  draft,
  view,
  coloring,
  isLocked: locked,
  whose,
  next,
}: {
  draft: Draft;
  view: ReturnType<Draft["view"]>;
  coloring: Parameters<typeof InkField>[0]["coloring"];
  isLocked: boolean;
  whose: string | null;
  /** Where Enter goes. */
  next: RefObject<HTMLTextAreaElement | null>;
}) {
  const { state, approved } = view.post;
  // Once somebody has read it, its address is no longer the title's shadow.
  const follows = useMemo(
    () => state.reviews.length === 0 && approved === null,
    [state, approved],
  );
  const refusal = view.refused.get("title");
  return (
    <>
      {view.clashes.has("title") && (
        <div className="mt-4">
          <Clashes draft={draft} view={view} field="title" />
        </div>
      )}
      <h1 id="mh-cx-title" className="mh-cx-title">
        <InkField
          draft={draft}
          field="title"
          coloring={coloring}
          label="Headline"
          placeholder="Headline"
          isLocked={locked}
          isLine
          whose={whose}
          spellCheck
          onEnter={() => next.current?.focus()}
          onType={(typed, before) => {
            const slug = draft.view().words.slug ?? "";
            if (follows && (slug === "" || slug === slugFor(before))) {
              draft.write("slug", slugFor(typed));
            }
          }}
        />
      </h1>
      {refusal && (
        <p role="alert" className="mb-3 text-mh-sm font-semibold text-mh-red">
          {refusal.message}
        </p>
      )}
    </>
  );
});

function Locked({ post, mayEdit }: { post: PostDoc; mayEdit: boolean }) {
  const room = useRoom();
  const author = post.state.author?.id ?? "";
  const { status } = post.state;
  const why =
    status === "ARCHIVED"
      ? "Archived posts can’t be changed."
      : status === "PUBLISHING" || status === "PUBLISHED"
        ? "The text is locked, because it is going out or already out."
        : !mayEdit
          ? `Only ${room.shortName(author)} and editors can change this text.`
          : null;
  return why && <p className="mb-4 text-mh-ink-soft">{why}</p>;
}
