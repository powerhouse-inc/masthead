/**
 * Ideas for a free slot, on the Desk, in the Calendar and in New post. One of
 * them becomes a post with its draft offered, or is only kept as an idea.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { aiDoor } from "../../../lib/ai-door.js";
import { whyNoAi } from "../../../lib/ai-says.js";
import { newRequest } from "../../../lib/asking.js";
import type { Idea, SlotChoice } from "../../../lib/newsroom.js";
import { hrefOf } from "../../../lib/place.js";
import { slotIdeas } from "../../../lib/slot-ideas.js";
import { undoneFor } from "../../../lib/said.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
} from "../../../lib/use-newsroom.js";
import { goTo } from "../../../lib/use-place.js";
import { Button, SidePanel } from "../../../ui/index.js";
import { KeyLink, Privacy } from "./parts.js";

interface SlotIdeasProps {
  slot: SlotChoice;
  /** What the slot is usually for. */
  presetId: string | null | undefined;
  /** Authors write, and an editor chooses the slot. */
  mayPlan: boolean;
  /** For a post that is being started: the idea goes into it. */
  onPick?: (idea: Idea) => void;
  /** Where there is no room for them: they open beside the page, so named. */
  aside?: string;
  /** What stands beside the button. */
  children?: ReactNode;
}

export function SlotIdeas({
  slot,
  presetId,
  mayPlan,
  onPick,
  aside,
  children,
}: SlotIdeasProps) {
  const ready = useReady();
  const room = useRoom();
  const now = useMinute();
  const key = `${ready.publication.id} ${room.me.id} ${slot.at.getTime()} ${slot.slotId}`;
  const [ideas, setIdeas] = useState<readonly Idea[] | null>(null);
  const [isTold, setTold] = useState(false);
  const [waiting, setWaiting] = useState<AbortController | null>(null);
  // The same goes for the post that one of the ideas becomes.
  const origins = useRef(new Map<string, string>());
  const search = useAct();
  const create = useAct();
  const why = whyNoAi(ready, room, "text");
  const [isOpen, setOpen] = useState(false);
  const heading = useRef<HTMLParagraphElement>(null);
  const isAnswered = useRef(false);
  // The focus goes where the button was, and only if it was there.
  useEffect(() => {
    if (!isAnswered.current) return;
    if (document.activeElement === document.body) heading.current?.focus();
  }, [ideas]);

  /** What has been used or thrown away goes from the tab's memory, too. */
  function show(next: readonly Idea[] | null) {
    slotIdeas.keep(key, next);
    setIdeas(next);
  }

  async function find() {
    setOpen(true);
    if (why !== null) return setTold(true);
    // Those that have come are paid for, and still there.
    if (waiting || ideas !== null) return;
    const kept = slotIdeas.kept(key);
    if (kept !== null) return setIdeas(kept);
    const own = new AbortController();
    setWaiting(own);
    const answer = await search.act(() =>
      slotIdeas.find(key, (request) =>
        ready.actions.findIdeas({ slot }, { request, signal: own.signal }),
      ),
    );
    setWaiting(null);
    if (!answer.ok) return;
    isAnswered.current = true;
    setIdeas(answer.value.ideas);
  }

  function make(idea: Idea, status: "IDEA" | "DRAFT") {
    const preset = room.publication.presets.find(({ id }) => id === presetId);
    const origin = origins.current.get(idea.title) ?? newRequest();
    origins.current.set(idea.title, origin);
    const { title, brief } = idea;
    const when = room.times.when(slot.at.getTime(), now);
    const isDraft = status === "DRAFT";
    void create
      .act(
        () =>
          ready.actions.createPost({
            title,
            brief,
            status,
            origin,
            destinations: preset?.destinations ?? [],
            slot: mayPlan ? slot : undefined,
          }),
        {
          done: ({ withoutSlot }) => {
            const what = isDraft ? "a draft" : "an idea";
            if (withoutSlot) {
              return `“${title}” is ${what} now, but without a slot: somebody took this one meanwhile.`;
            }
            return mayPlan
              ? `“${title}” is ${what} for ${when}.`
              : `“${title}” is ${what} now. An editor gives it a slot.`;
          },
          // Only editors may put a post away again.
          undo:
            mayPlan && !isDraft
              ? ({ postId, madeOn }) =>
                  // Not once somebody has gone on with it.
                  ready.actions.archive(postId, {
                    status: "IDEA",
                    contentRevision: madeOn,
                    seenReviews: 0,
                  })
              : undefined,
          undone: () => undoneFor(`“${title}”`),
        },
      )
      .then((answer) => {
        if (!answer.ok) return;
        const left = slotIdeas.kept(key)?.filter((one) => one !== idea);
        show(left ?? null);
        if (!isDraft) return;
        aiDoor.open(answer.value.postId, "draft");
        goTo(hrefOf("post", answer.value.postId));
      });
  }

  let found: ReactNode = null;
  if (waiting) {
    found = (
      <div className="grid w-full justify-items-start gap-1.5">
        <p role="status" className="text-mh-ink-soft">
          Looking at your style guide and recent titles
        </p>
        <div className="mh-writing w-full" aria-hidden="true">
          <i style={{ width: "80%" }} />
          <i style={{ width: "60%" }} />
        </div>
        <button
          type="button"
          className="mh-link text-mh-sm"
          onClick={() => waiting.abort()}
        >
          Stop waiting
        </button>
      </div>
    );
  } else if (ideas !== null) {
    found = (
      <div className="grid w-full justify-items-start gap-1.5">
        <p ref={heading} tabIndex={-1} className="sr-only" role="status">
          {ideas.length === 1
            ? "One idea is here."
            : `${ideas.length} ideas are here.`}
        </p>
        {ideas.length === 0 && (
          <p className="text-mh-ink-soft">
            Nothing new this time. Ask again, or start with an empty page.
          </p>
        )}
        <ul className="w-full">
          {ideas.map((idea) => (
            <li
              key={idea.title}
              className="grid justify-items-start gap-1.5 border-mh-rule py-2.5 not-first:border-t"
            >
              <span className="mh-hl text-mh-h-sm text-mh-pencil">
                {idea.title}
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <Button
                  look="blue"
                  busy={create.isBusy}
                  aria-label={
                    onPick
                      ? `Use “${idea.title}”`
                      : `Write a draft of “${idea.title}”`
                  }
                  onClick={() => {
                    if (!onPick) return make(idea, "DRAFT");
                    onPick(idea);
                    setIdeas(null);
                  }}
                >
                  {onPick ? "Use it" : "Write a draft of it"}
                </Button>
                {!onPick && (
                  <button
                    type="button"
                    className="mh-link text-mh-sm"
                    aria-label={`Keep “${idea.title}” as an idea`}
                    onClick={() => {
                      if (!create.isBusy) make(idea, "IDEA");
                    }}
                  >
                    Keep as idea
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="mh-link text-mh-sm"
          onClick={() => show(null)}
        >
          {ideas.length > 0 ? "Discard these ideas" : "Close"}
        </button>
        <Privacy kind="text" />
      </div>
    );
  }
  if (found !== null && !aside) return found;
  return (
    <div className="grid justify-items-start gap-1.5">
      <div className="flex flex-wrap gap-2">
        {aside ? (
          <button
            type="button"
            className="mh-link"
            onClick={() => void find()}
          >
            Find ideas
          </button>
        ) : (
          <Button
            look={why === null ? "line" : "quiet"}
            onClick={() => void find()}
          >
            Find ideas for it
          </Button>
        )}
        {children}
      </div>
      {found !== null && isOpen && (
        <SidePanel title={aside ?? ""} onClose={() => setOpen(false)}>
          {found}
        </SidePanel>
      )}
      {why !== null && isTold && (
        <p role="status" className="text-mh-sm text-mh-ink-soft">
          {why} <KeyLink />
        </p>
      )}
    </div>
  );
}
