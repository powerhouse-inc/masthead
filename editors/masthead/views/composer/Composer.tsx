/** Where a post is written, checked, approved and planned. */
import {
  startTransition,
  useCallback,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
} from "react";
import { can } from "../../../../lib/roles.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf, type Place } from "../../lib/place.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { useGoOn } from "../../lib/use-shortcuts.js";
import type { NewPart } from "../../lib/what-is-new.js";
import { EmptyState, LinkButton, Tabs, useToaster } from "../../ui/index.js";
import { aiDoor, useAiDoor } from "../../lib/ai-door.js";
import { useIsPhone } from "../../lib/use-width.js";
import { useAddress } from "./address.js";
import { After } from "./After.js";
import { AiButton } from "./ai/AiButton.js";
import { AiPart } from "./ai/AiPart.js";
import { useVideosOf } from "./ai/use-videos-of.js";
import { useWords } from "./ai/use-words.js";
import { AskFirst } from "./AskFirst.js";
import { isLocked, type Draft } from "./draft.js";
import { useDraft, useDraftView, useUploads } from "./drafts.js";
import { Head } from "./Head.js";
import { whyNotFile, whyNotFiles } from "./takes.js";
import { Notices } from "./Notices.js";
import { AddPlace } from "./AddPlace.js";
import { Places, tabId } from "./Places.js";
import { PreviewPart, type Caret } from "./PreviewPart.js";
import { More } from "./More.js";
import { NewsLine } from "./NewsLine.js";
import { NextStep, ReviewBar } from "./NextStep.js";
import { Plan } from "./Plan.js";
import { SlotButton } from "./SlotButton.js";
import { ReadArea, ReadingContext, TakenOut } from "./ReadArea.js";
import { useRefusedChange } from "./RefusedPart.js";
import { withChange } from "./refused.js";
import { ReviewPart } from "./ReviewPart.js";
import { stepOf } from "./step.js";
import { fieldOf } from "./typed.js";
import { Problems } from "./Problems.js";
import { TextColumn } from "./TextColumn.js";
import { Title } from "./Title.js";
import { useAdvice } from "./use-advice.js";
import { useColoring } from "./use-coloring.js";
import { usePresence } from "./use-presence.js";
import { useFirstWords } from "./use-first-words.js";
import { useReading } from "./use-reading.js";
import { useTab, useWays } from "./use-ways.js";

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

type View = "text" | "preview" | "review" | "ai";
const PHONE_VIEWS = [
  { id: "text", label: "Text" },
  { id: "preview", label: "Preview" },
  { id: "review", label: "Review" },
  { id: "ai", label: "AI" },
] as const;

function Writing({ draft, tab }: { draft: Draft; tab: string | null }) {
  // The field that is typed in follows each key by itself. What is around it
  // comes a moment later, and never holds up the next key.
  const view = useDeferredValue(useDraftView(draft));
  const { post } = view;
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
  usePresence(post.id, view.words);

  const mayEdit = can(
    room.me.role,
    "editPost",
    post.state.author?.id === room.me.id,
  );
  const locked = !mayEdit || isLocked(post.state);
  /** Somebody has to read, change or send something, or just had to. */
  const asks = !["IDEA", "DRAFT"].includes(post.state.status);
  const isOut =
    post.state.status === "PUBLISHING" || post.state.status === "PUBLISHED";

  const page = useRef<HTMLDivElement>(null);
  useFirstWords(draft, page);
  const nextStep = useRef<HTMLSpanElement>(null);
  const openPart = useCallback(
    ({ channelId, isHidden }: NewPart) => {
      if (channelId !== null) choose(channelId);
      setShown(isHidden ? "review" : "text");
    },
    [choose],
  );
  const reading = useReading({
    page,
    post: advice.settled,
    foreign: advice.foreign,
    openId,
    isReviewer: stepOf(post.state, room) === "judge",
    onOpen: openPart,
  });

  const showText = useCallback(() => setShown("text"), []);
  const ways = useWays({
    ...{ draft, page, reading, openId, settled: advice.settled },
    ...{ choose, setWhose },
    onText: showText,
    onReview: useCallback(() => setShown("review"), []),
  });
  useGoOn(page, ways.goOn);
  const [, uploads] = useUploads(post.id);
  const { say } = useToaster();
  const isOwn =
    place !== null &&
    (place.role !== "MAIN" || place.mediaId !== null || place.withoutMedia);
  const target = isOwn ? place.channelId : null;
  const onFiles = useCallback(
    (files: readonly File[]) => {
      const why = whyNotFiles(files);
      if (why) say({ text: why, isRefusal: true });
      const fit = files.filter((file) => whyNotFile(file) === null);
      if (fit.length > 0) uploads.add(fit, target);
      return files.length > 0;
    },
    [uploads, target, say],
  );

  const follow = useAddress(draft, view, locked);
  const isPhone = useIsPhone();
  const task = useAiDoor(post.id);
  const [taskBefore, setTaskBefore] = useState(task);
  // A phone has a view of its own for it. Elsewhere it stands beside the text.
  if (taskBefore !== task) {
    setTaskBefore(task);
    if (task !== null) setShown("ai");
    else if (shown === "ai") setShown("text");
  }
  const showView = (next: View) => {
    if (next === "ai" && task === null) aiDoor.open(post.id, "draft");
    setShown(next);
  };
  useVideosOf(post.id);
  const onWords = useWords({ draft, page, choose, onText: showText });

  const mayHandle = can(room.me.role, "handleDelivery", false);
  const refused = useRefusedChange(post, place);
  const [change] = refused;
  const previewed = useMemo(
    () =>
      change && openId && mayHandle
        ? withChange(advice.typed, openId, change)
        : advice.typed,
    [change, openId, mayHandle, advice.typed],
  );

  const [isPlanning, setPlanning] = useState(false);
  const openPlan = useCallback(() => setPlanning(true), []);
  const addPlace = useMemo(
    () => !locked && <AddPlace draft={draft} post={post} />,
    [locked, draft, post],
  );

  return (
    <AskFirst post={post}>
      <ReadingContext value={reading}>
        <p className="sr-only" aria-live="polite">
          {reading.heard}
        </p>
        <div ref={page} className="mh-cx-page px-(--mh-gutter) pt-4 pb-20">
          <Head
            draft={draft}
            post={post}
            saving={view.saving}
            news={<NewsLine draft={draft} view={view} onShow={ways.show} />}
          >
            <NextStep
              draft={draft}
              view={view}
              problems={advice.all}
              reading={reading}
              spot={nextStep}
            />
            <SlotButton post={post} onOpen={openPlan} />
            {!isPhone && (
              <AiButton
                postId={post.id}
                isOpen={task !== null}
                mayWrite={!locked}
              />
            )}
            <More draft={draft} post={post} />
          </Head>
          <Notices draft={draft} view={view} />
          <ReadArea name="title" label="Headline">
            <Title
              draft={draft}
              view={view}
              coloring={coloring("title")}
              isLocked={locked}
              whose={whose}
              next={input}
              onType={follow}
            />
            <TakenOut of={({ key }) => key === "title"} />
          </ReadArea>
          <Problems found={advice.all} spot="title" />
          {place === null && <Problems found={advice.all} spot="place" />}
          <Places
            post={advice.typed}
            selected={openId}
            onSelect={choose}
            problems={advice.all}
            lengths={advice.lengths}
            news={reading.news}
          >
            {addPlace}
          </Places>
          <div className="mh-views">
            <Tabs
              label="Show"
              name="mh-cx-view"
              tabs={PHONE_VIEWS}
              selected={shown}
              onSelect={showView}
            />
          </div>
          {/* What the three views of a phone show. */}
          <div id="mh-cx-view-panel">
            <div
              className="mh-cols"
              data-view={shown}
              data-ai={task !== null || undefined}
              id="mh-cx-panel"
              role="tabpanel"
              aria-labelledby={place ? tabId(place.channelId) : undefined}
            >
              <TextColumn
                draft={draft}
                view={view}
                advice={advice}
                place={place}
                coloring={coloring}
                isLocked={locked}
                mayEdit={mayEdit}
                refused={mayHandle ? refused : null}
                whose={whose}
                onWhose={setWhose}
                onCaret={followCaret}
                onFiles={onFiles}
                onGo={ways.goTo}
                input={input}
              />
              <div className="mh-side" data-first={asks ? "review" : undefined}>
                {task !== null && (
                  <div className="mh-cx-ai">
                    <AiPart
                      draft={draft}
                      view={view}
                      typed={advice.typed}
                      place={place}
                      field={(place && fieldOf(place, view.words)) ?? "body"}
                      input={input}
                      follow={follow}
                      task={task}
                      mayWrite={!locked}
                      onWords={onWords}
                    />
                  </div>
                )}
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
                    reading={reading}
                    whose={whose}
                    onWhose={ways.showWriter}
                    onGo={ways.goTo}
                    onPlan={openPlan}
                  >
                    {isOut && (
                      <After draft={draft} post={post} onGo={ways.goTo} />
                    )}
                  </ReviewPart>
                </aside>
              </div>
            </div>
          </div>
          <ReviewBar
            draft={draft}
            view={view}
            problems={advice.all}
            reading={reading}
            spot={nextStep}
            isAway={shown === "review"}
          />
          {isPlanning && (
            <Plan
              draft={draft}
              post={post}
              onClose={() => setPlanning(false)}
            />
          )}
        </div>
      </ReadingContext>
    </AskFirst>
  );
}
