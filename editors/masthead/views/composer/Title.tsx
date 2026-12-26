/** The headline, whose address follows it until somebody has read the post. */
import { memo, useMemo, type RefObject } from "react";
import type { PostDoc } from "../../lib/newsroom.js";
import { slugFor } from "../../lib/slug.js";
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

/** Why nobody, or not this person, can type here. */
export function Locked({ post, mayEdit }: { post: PostDoc; mayEdit: boolean }) {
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
