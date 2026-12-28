/** What all parts of the AI are put together from. */
import { useState, type ReactNode, type RefObject } from "react";
import type { AiKind } from "../../../lib/newsroom.js";
import { privacySays, whyNoAi } from "../../../lib/ai-says.js";
import { mayRepeat } from "../../../lib/asking.js";
import type { Destination, PostDoc } from "../../../lib/newsroom.js";
import { hrefOf } from "../../../lib/place.js";
import { can } from "../../../../../lib/roles.js";
import { useReady, useRoom } from "../../../lib/use-newsroom.js";
import type { Field } from "../../../lib/words.js";
import { Button, LinkButton } from "../../../ui/index.js";
import type { Follow } from "./apply.js";
import type { Fit } from "./fit.js";
import type { Kind, Question, Questions } from "./questions.js";
import type { Draft, DraftView } from "../draft.js";
import { CopyButton } from "../Notices.js";

export interface AiProps {
  draft: Draft;
  view: DraftView;
  /** The post as it is on the screen. */
  typed: PostDoc;
  /** The open place, or null for a post without one. */
  place: Destination | null;
  /** The text that the open tab shows. */
  field: Field;
  input: RefObject<HTMLTextAreaElement | null>;
  follow: Follow;
  /** Goes to these words of a text, and marks them. False if they are gone. */
  onWords: (field: Field, quote: string) => boolean;
}

/** Why this person can't use it now, and where an admin can change that. */
export function useWhyNot(kind: AiKind): string | null {
  return whyNoAi(useReady(), useRoom(), kind);
}
export function KeyLink() {
  const { hasAi } = useReady();
  const { me } = useRoom();
  if (hasAi || !can(me.role, "manageSettings", false)) return null;
  return (
    <a className="mh-link w-fit" href={hrefOf("settings", "ai")}>
      Open the settings
    </a>
  );
}

/** The model's own sentence, where somebody decides whether to send a text. */
export function Privacy({ kind }: { kind: AiKind }) {
  const { ai } = useReady();
  const use = ai.uses[kind];
  if (!use) return null;
  return <PrivacyNote {...use} />;
}
export function PrivacyNote({
  model,
  mayKeep,
  privacy,
}: {
  model?: string;
  mayKeep: boolean;
  privacy: string;
}) {
  if (privacy === "") return null;
  return (
    <p className="text-mh-sm text-pretty text-mh-ink-soft">
      {model && (
        <>
          It goes to <b className="font-semibold">{model}</b>.{" "}
        </>
      )}
      {mayKeep ? (
        <span className="font-semibold text-mh-ink">
          {privacySays(privacy)}
        </span>
      ) : (
        <InShort text={privacySays(privacy)} />
      )}
    </p>
  );
}

/** The first sentence, which is what counts, and the rest for who asks. */
function InShort({ text }: { text: string }) {
  const [isOpen, setOpen] = useState(false);
  const end = text.indexOf(". ") + 1;
  if (end === 0) return text;
  return (
    <>
      {isOpen ? text : text.slice(0, end)}{" "}
      <button
        type="button"
        className="mh-link"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
      >
        {isOpen ? "Less" : "Details"}
      </button>
    </>
  );
}

/** While somebody waits, or why nothing has come. */
export function Status<K extends Kind>({
  question,
  questions,
  kind,
  doing,
  isLong = false,
}: {
  question: Question<K> | undefined;
  questions: Questions;
  kind: K;
  /** Such as “Writing a draft”. */
  doing: string;
  isLong?: boolean;
}) {
  if (!question || question.state === "there") return null;
  const { state, why } = question;
  if (state === "asking") {
    return (
      <div>
        <p className="font-semibold">
          {question.isLooking ? "Looking for what you asked for before" : doing}
        </p>
        <div className="mh-writing" aria-hidden="true">
          <i style={{ width: "92%" }} />
          <i style={{ width: "74%" }} />
          <i style={{ width: "83%" }} />
        </div>
        <p className="mt-2 text-mh-sm text-mh-ink-soft">
          {isLong ? "This can take a few minutes." : "This can take a minute."}{" "}
          Go on writing, or open another screen: the answer waits here.
        </p>
        <div className="mt-2 -ml-2.5">
          <Button look="quiet" onClick={() => questions.stop(kind)}>
            Stop waiting
          </Button>
        </div>
      </div>
    );
  }
  const elsewhere = why && "postId" in why ? why.postId : undefined;
  const isUnheard = why !== null && mayRepeat(why.code);
  const hasPrice = kind === "images" || kind === "video";
  return (
    <div className="mh-slip">
      <p
        role={state === "failed" ? "alert" : undefined}
        className={state === "failed" ? "font-semibold text-mh-red" : undefined}
      >
        {why?.message}
      </p>
      <div className="flex flex-wrap gap-2">
        {/* What has a price is ordered anew, at the price of then. */}
        {(isUnheard || (!hasPrice && question.wish !== null)) && (
          <Button onClick={() => questions.again(kind)}>
            {isUnheard ? "Get the answer" : "Try again"}
          </Button>
        )}
        {elsewhere !== undefined && (
          <LinkButton href={hrefOf("post", elsewhere)}>
            Open that post
          </LinkButton>
        )}
        <Button look="quiet" onClick={() => void questions.discard(kind)}>
          Discard
        </Button>
      </div>
      {isUnheard && (
        <p className="text-mh-sm text-mh-ink-soft">
          It is the same question, so it isn’t paid twice.
        </p>
      )}
    </div>
  );
}

/** The form for the next one. Below what has come, it is folded away. */
export const Next = ({
  isFolded,
  label,
  children,
}: {
  isFolded: boolean;
  label: string;
  children: ReactNode;
}) =>
  isFolded ? (
    <details>
      <summary className="mh-link w-fit cursor-pointer">{label}</summary>
      <div className="mt-4">{children}</div>
    </details>
  ) : (
    children
  );

/** What to look at before a text is taken. */
export function LookFirst({
  gaps = [],
  newLinks = [],
  notes = [],
}: {
  gaps?: readonly string[];
  newLinks?: readonly string[];
  notes?: readonly string[];
}) {
  if (gaps.length + newLinks.length + notes.length === 0) return null;
  return (
    <div className="grid gap-1.5 text-mh-sm wrap-anywhere">
      {gaps.length > 0 && (
        <p>
          <b className="font-semibold">Still to fill in:</b> {gaps.join(", ")}.
          It stands in [brackets].
        </p>
      )}
      {newLinks.length > 0 && (
        <div>
          <p>
            <b className="font-semibold">
              {newLinks.length > 1
                ? "The AI has added these addresses."
                : "The AI has added this address."}
            </b>{" "}
            Check where {newLinks.length > 1 ? "they lead" : "it leads"} before
            you apply the text:
          </p>
          <ul className="mt-1 list-disc pl-4.5">
            {/* As text, on purpose: nobody has looked at them yet. */}
            {newLinks.map((address) => (
              <li key={address}>{address}</li>
            ))}
          </ul>
        </div>
      )}
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </div>
  );
}

const FIT_SAYS: Record<Fit, string | null> = {
  same: null,
  beside: "The text has changed elsewhere since you asked. Those changes stay.",
  changed:
    "These words have changed since you asked, so this can’t take their place. Copy what you need, or ask again.",
  unknown:
    "The page was loaded again since you asked, so this can’t find its place. Copy what you need.",
  there: "It stands in the post.",
};

/** One suggested text, which nobody has taken yet. As text, never as Markdown. */
export function Slip({
  label,
  text,
  fit,
  now = "",
  isHeadline = false,
  onApply,
  onDiscard,
  children,
}: {
  label: string;
  text: string;
  fit: Fit;
  /** What stands in its place. */
  now?: string;
  isHeadline?: boolean;
  onApply: () => void;
  onDiscard: () => void;
  children?: ReactNode;
}) {
  const isStale = fit === "changed" || fit === "unknown";
  const says = FIT_SAYS[fit];
  return (
    <section className="mh-slip" aria-label={label}>
      <h3 className="text-mh-sm font-semibold">{label}</h3>
      <div
        className={isHeadline ? "mh-slip-text mh-hl" : "mh-slip-text"}
        data-headline={isHeadline || undefined}
        dir="auto"
        // It scrolls, so the keyboard has to get there.
        tabIndex={text.length > 600 ? 0 : undefined}
        role={text.length > 600 ? "region" : undefined}
        aria-label={text.length > 600 ? `${label}, suggested` : undefined}
      >
        {text}
      </div>
      {children}
      {says && <p className="text-mh-sm">{says}</p>}
      {now.trim() !== "" && fit !== "there" && (
        <details className="text-mh-sm">
          <summary className="mh-link w-fit cursor-pointer">
            {isStale ? "Show what stands there now" : "Show what it replaces"}
          </summary>
          <p className="mt-1 max-h-32 overflow-y-auto wrap-anywhere whitespace-pre-line text-mh-ink-soft">
            {now}
          </p>
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        {isStale ? (
          <CopyButton text={text} />
        ) : (
          fit !== "there" && (
            <Button
              look="blue"
              aria-label={`Apply: ${label}`}
              onClick={onApply}
            >
              Apply
            </Button>
          )
        )}
        <Button
          look="quiet"
          aria-label={`Discard: ${label}`}
          onClick={onDiscard}
        >
          Discard
        </Button>
      </div>
    </section>
  );
}
