/** The post beside its text: address, summary, tags and brief. */
import { memo, useId, type ReactNode } from "react";
import type { Problem } from "../../../../lib/compose.js";
import { useRoom } from "../../lib/use-newsroom.js";
import type { Field } from "../../lib/words.js";
import { lacksAddress } from "./advice.js";
import type { Draft, DraftView } from "./draft.js";
import { Clashes } from "./Clashes.js";
import { InkField, type Coloring } from "./InkField.js";
import { Problems } from "./Problems.js";
import { ReadArea, TakenOut } from "./ReadArea.js";

interface DetailsProps {
  draft: Draft;
  view: DraftView;
  coloring: (field: Field) => Coloring;
  isLocked: boolean;
  /** Of the whole post. */
  problems: readonly Problem[];
}

export const Details = memo(function Details(props: DetailsProps) {
  const { view, problems } = props;
  const room = useRoom();
  const { state } = view.post;
  const isOnBlog = state.destinations.some(
    ({ channelId }) => room.moduleOf(channelId)?.delivery.kind === "blog",
  );
  const lacks = lacksAddress({
    ...state,
    slug: view.words.slug?.trim() || null,
  });
  return (
    <section
      aria-label="About the post"
      className="mt-8 grid gap-4 border-t-[1.5px] border-mh-rule pt-4"
    >
      <Detail
        {...props}
        field="excerpt"
        label="Summary"
        hint="One or two sentences, for lists, feeds and link cards."
        placeholder="What is it about?"
      >
        <Problems found={problems} spot="summary" />
      </Detail>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-4">
        <Detail
          {...props}
          field="slug"
          label="Address"
          isLine
          hint={[
            isOnBlog
              ? `On the blog: …/${room.publication.slug ?? "blog"}/${view.words.slug?.trim() || "such-as-this"}`
              : "Only the blog uses it, and this post doesn’t go there.",
            ...(lacks ? ["It needs one before a review."] : []),
          ].join(" ")}
          placeholder="such-as-this"
        />
        <Detail
          {...props}
          field="tags"
          label="Tags"
          isLine
          hint="With commas between them."
          placeholder="repair, kettle"
        >
          <Problems found={problems} spot="tags" />
        </Detail>
      </div>
      <Detail
        {...props}
        field="brief"
        label="Brief"
        hint="For planning. It is never published, and needs no approval."
        placeholder="What should this post do, and for whom?"
      />
    </section>
  );
});

function Detail({
  draft,
  view,
  coloring,
  isLocked,
  field,
  label,
  hint,
  placeholder,
  isLine,
  children,
}: DetailsProps & {
  field: Field;
  label: string;
  hint: string;
  placeholder: string;
  isLine?: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  const refusal = view.refused.get(field);
  return (
    <ReadArea name={field} label={label} className="min-w-0">
      <p className="mh-label">{label}</p>
      <Clashes draft={draft} view={view} field={field} />
      <InkField
        draft={draft}
        field={field}
        coloring={coloring(field)}
        label={label}
        placeholder={isLocked && field !== "brief" ? "" : placeholder}
        isLocked={isLocked && field !== "brief"}
        isBoxed
        isLine={isLine}
        isWrong={refusal !== undefined}
        describedBy={id}
        spellCheck={field !== "slug" && field !== "tags"}
      />
      <TakenOut of={({ key }) => key === field} />
      <div id={id} className="mt-1 grid gap-1 text-mh-sm wrap-anywhere">
        <p className="text-mh-ink-soft">{hint}</p>
        {refusal && (
          <p role="alert" className="font-semibold text-mh-red">
            {refusal.message}
          </p>
        )}
        {children}
      </div>
    </ReadArea>
  );
}
