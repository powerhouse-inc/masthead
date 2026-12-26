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
import { placesOf } from "../../lib/places.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import type { NewPart } from "../../lib/what-is-new.js";
import { idIn, isPlace, type Field } from "../../lib/words.js";
import { EmptyState, LinkButton, Tabs, useToaster } from "../../ui/index.js";
import { OutsideImages } from "../OutsideImages.js";
import { After } from "./After.js";
import { AskFirst } from "./AskFirst.js";
import { Details } from "./Details.js";
import { isLocked, type Draft } from "./draft.js";
import { useDraft, useDraftView, useUploads } from "./drafts.js";
import { focusAt, readGoal, type Goal } from "./goal.js";
import { Head } from "./Head.js";
import { MediaPart } from "./MediaPart.js";
import { whyNotFile, whyNotFiles } from "./takes.js";
import { Notices } from "./Notices.js";
import { AddPlace } from "./AddPlace.js";
import { PlaceLine } from "./PlaceLine.js";
import { Places, tabId } from "./Places.js";
import { PreviewPart, type Caret } from "./PreviewPart.js";
import { More } from "./More.js";
import { NewsLine } from "./NewsLine.js";
import { NextStep, ReviewBar } from "./NextStep.js";
import { Plan } from "./Plan.js";
import { SlotButton } from "./SlotButton.js";
import { partOf } from "./reading.js";
import { ReadArea, ReadingContext, TakenOut } from "./ReadArea.js";
import { RefusedPart, useRefusedChange } from "./RefusedPart.js";
import { withChange } from "./refused.js";
import { ReviewPart } from "./ReviewPart.js";
import { stepOf } from "./step.js";
import { Problems, ProblemsElsewhere } from "./Problems.js";
import { TextPart } from "./TextPart.js";
import { Locked, Title } from "./Title.js";
import { fieldOf } from "./typed.js";
import { useAdvice } from "./use-advice.js";
import { useColoring } from "./use-coloring.js";
import { usePresence } from "./use-presence.js";
import { useReading } from "./use-reading.js";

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

  const page = useRef<HTMLDivElement>(null);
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

  const openField = place ? fieldOf(place, words) : "body";
  /** What of the new things is about the text or the file on this tab. */
  const isOfText = ({ key }: NewPart) =>
    key === (openField ?? `made:${openId}`);
  const isOfFile = ({ key, channelId }: NewPart) =>
    key.startsWith("file:") && channelId === openId;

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
  /** Marks the new words of one person, and goes to the first of them. */
  const showWriter = useCallback(
    (person: string | null) => {
      setWhose(person);
      if (person === null) return;
      const part = partOf(person, reading, advice.settled);
      if (part) reading.go(part);
      else {
        const who = person === me ? "you" : room.shortName(person);
        say({ text: `None of the new words are by ${who}.` });
      }
    },
    [reading, advice.settled, me, room, say],
  );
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
  const firstId = placesOf(post.state).at(0)?.channelId ?? null;
  const goTo = useCallback(
    (goal: Goal) => {
      const { channelId, part } = readGoal(goal);
      const isField = channelId === null && part !== "title";
      const tab = isField ? firstId : channelId;
      if (tab !== null) choose(tab);
      setShown("text");
      if (part === null) {
        const button = document.getElementById(tabId(tab ?? ""));
        button?.scrollIntoView({ block: "center" });
        button?.focus();
      } else if (page.current) focusAt(page.current, part, channelId);
    },
    [choose, firstId],
  );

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
            news={<NewsLine draft={draft} view={view} onShow={show} />}
          >
            <NextStep
              draft={draft}
              view={view}
              typed={advice.typed}
              problems={advice.all}
              reading={reading}
              spot={nextStep}
            />
            <SlotButton post={post} onOpen={openPlan} />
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
              onSelect={setShown}
            />
          </div>
          {/* What the three views of a phone show. */}
          <div id="mh-cx-view-panel">
            <div
              className="mh-cols"
              data-view={shown}
              id="mh-cx-panel"
              role="tabpanel"
              aria-labelledby={place ? tabId(place.channelId) : undefined}
            >
              <section className="mh-cx-text min-w-0" aria-label="Text">
                {place && (
                  <ReadArea
                    name="place"
                    label="What this place is for"
                    channelId={openId}
                    className="mb-4 grid gap-2"
                  >
                    <PlaceLine
                      draft={draft}
                      post={post}
                      place={place}
                      mayEdit={!locked}
                    />
                    <Problems found={advice.here} spot="place" />
                    {!isFirst && (
                      <ProblemsElsewhere found={advice.here} onGo={goTo} />
                    )}
                  </ReadArea>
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
                <ReadArea
                  name="text"
                  label="Text"
                  channelId={openId}
                  field={openField}
                >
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
                  <TakenOut of={isOfText} />
                  {openField === "body" && <OutsideImages post={post} />}
                </ReadArea>
                <ReadArea
                  name="media"
                  label="Image or video"
                  channelId={openId}
                >
                  <MediaPart
                    draft={draft}
                    view={view}
                    advice={advice}
                    place={place}
                    coloring={coloring}
                    isLocked={locked}
                    onFiles={onFiles}
                  />
                  <TakenOut of={isOfFile} />
                </ReadArea>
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
                    reading={reading}
                    whose={whose}
                    onWhose={showWriter}
                    onGo={goTo}
                    onPlan={openPlan}
                  >
                    {isOut && <After draft={draft} post={post} onGo={goTo} />}
                  </ReviewPart>
                </aside>
              </div>
            </div>
          </div>
          <ReviewBar
            draft={draft}
            view={view}
            typed={advice.typed}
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
