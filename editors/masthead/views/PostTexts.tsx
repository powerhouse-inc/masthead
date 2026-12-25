/** Everything that would be published, place by place, as a reviewer reads it. */
import { useMemo } from "react";
import type { PostDoc } from "../lib/newsroom.js";
import { titleOf } from "../lib/standing.js";
import { textsOf } from "../lib/texts.js";
import { useRoom } from "../lib/use-newsroom.js";
import { isMarked } from "../lib/ink.js";
import { ChannelMark, InkText } from "../ui/index.js";

export function PostTexts({
  post,
  only,
}: {
  post: PostDoc;
  /** The one place to show. */
  only?: string;
}) {
  const room = useRoom();
  const texts = useMemo(
    () =>
      textsOf(post, room).filter(
        ({ channelId }) => only === undefined || channelId === only,
      ),
    [post, room, only],
  );
  const { state, approved } = post;
  const cover = state.media.find(({ id }) => id === state.coverId);
  const hasTitle = texts.some(({ isLong }) => isLong);
  const extras = [
    { name: "Summary", text: state.excerpt, before: approved?.excerpt },
    {
      name: "Tags",
      text: state.tags.join(", "),
      before: approved?.tags.join(", "),
    },
  ].filter(({ text }) => text !== "");

  return (
    <div className="mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] gap-2.5">
      {isMarked(state) && (
        <p className="col-span-full text-mh-xs text-mh-ink-soft">
          <span className="font-semibold text-mh-ink">Black</span> was approved
          before. <span className="font-semibold text-mh-pencil">Blue</span> is
          new.
        </p>
      )}
      {texts.map(({ channelId, moduleId, name, text, approved, isLong }) => (
        <section
          key={channelId}
          className={`rounded-mh-page border-[1.5px] border-mh-pencil-line bg-mh-paper px-3 py-2.5 ${isLong ? "col-span-full" : ""}`}
        >
          <h4 className="mb-1.5 flex items-center gap-1.5 text-mh-sm font-semibold">
            <ChannelMark moduleId={moduleId} size="s" />
            {name}
          </h4>
          {isLong && hasTitle && (
            <p className="mh-hl mb-2 text-mh-h-md">
              {state.title.trim() ? (
                <InkText
                  text={state.title}
                  approved={post.approved?.title ?? null}
                  post={post}
                />
              ) : (
                titleOf(post)
              )}
            </p>
          )}
          <p
            className={`max-w-[68ch] break-words whitespace-pre-line ${isLong ? "" : "text-mh-sm"}`}
          >
            {text.trim() ? (
              <InkText text={text} approved={approved} post={post} />
            ) : (
              <span className="text-mh-ink-soft">Nothing written yet</span>
            )}
          </p>
        </section>
      ))}
      {(cover || extras.length > 0) && only === undefined && (
        <dl className="col-span-full grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-mh-sm">
          {cover && (
            <>
              <dt className="text-mh-ink-soft">
                {cover.kind === "IMAGE" ? "Image" : "Video"}
              </dt>
              <dd>{cover.alt || "Without a description"}</dd>
            </>
          )}
          {extras.map(({ name, text, before }) => (
            <div key={name} className="contents">
              <dt className="text-mh-ink-soft">{name}</dt>
              <dd>
                <InkText text={text} approved={before ?? null} post={post} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
