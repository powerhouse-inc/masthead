/** The headline, whose address follows it until somebody has read the post. */
import { memo, type RefObject } from "react";
import type { PostDoc } from "../../lib/newsroom.js";
import { outOf } from "../../lib/payoff.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { Clashes } from "./Clashes.js";
import type { Draft } from "./draft.js";
import { InkField } from "./InkField.js";

export const Title = memo(function Title({
  draft,
  view,
  coloring,
  isLocked: locked,
  whose,
  next,
  onType,
}: {
  draft: Draft;
  view: ReturnType<Draft["view"]>;
  coloring: Parameters<typeof InkField>[0]["coloring"];
  isLocked: boolean;
  whose: string | null;
  /** Where Enter goes. */
  next: RefObject<HTMLTextAreaElement | null>;
  /** Its address goes with it. */
  onType: (typed: string, before: string) => void;
}) {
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
          onType={onType}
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

/** Why nobody, or not this person, can type here. */
export function Locked({ post, mayEdit }: { post: PostDoc; mayEdit: boolean }) {
  const room = useRoom();
  const author = post.state.author?.id ?? "";
  const { status } = post.state;
  const why =
    status === "ARCHIVED"
      ? "Archived posts can’t be changed."
      : status === "PUBLISHING" || status === "PUBLISHED"
        ? `It is ${status === "PUBLISHED" || outOf(post.state) ? "out" : "going out"}, so the text is locked.`
        : !mayEdit
          ? `Only ${room.shortName(author)} and editors can change this text.`
          : null;
  return why && <p className="mb-4 text-mh-ink-soft">{why}</p>;
}
