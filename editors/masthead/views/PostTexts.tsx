/** Everything that an approval covers, place by place, as a reviewer reads it. */
import { useMemo } from "react";
import {
  coverageOf,
  hasNews,
  seesNews,
  type Detail,
  type PlaceText,
} from "../lib/coverage.js";
import { isMarked } from "../lib/ink.js";
import type { PostDoc } from "../lib/newsroom.js";
import { maybeOutOf } from "../lib/may-be-out.js";
import { onePlaceOf } from "../lib/one-place.js";
import { capital, joined } from "../lib/time.js";
import { useRoom } from "../lib/use-newsroom.js";
import { useHost } from "../shell/host.js";
import { ChannelMark, InkText, MediaView } from "../ui/index.js";
import { MaybeOutList } from "./MayBeOut.js";
import { OutsideImages } from "./OutsideImages.js";

export function PostTexts({
  post,
  only,
}: {
  post: PostDoc;
  /** The one place to show. */
  only?: string;
}) {
  const room = useRoom();
  const coverage = useMemo(() => coverageOf(post, room), [post, room]);
  const { version, title, body, details, gone } = coverage;
  const places = coverage.places.filter(
    ({ channelId }) => only === undefined || channelId === only,
  );
  const isWhole = only === undefined;
  // Shown with the first long text, or else on its own: it is approved, too.
  const firstLong = places.find(({ isLong }) => isLong);
  /** What the one place gets beside its text. */
  const one = useMemo(
    () => (only === undefined ? null : onePlaceOf(post, only, room)),
    [post, only, room],
  );
  const files = one ? (one.file ? [one.file] : []) : post.state.media;
  const isNewFile = (id: string) =>
    Boolean(one?.news) ||
    (isMarked(post.state) && !version?.media.some((file) => file.id === id));
  const outside = one?.outside ?? post.outside;

  return (
    <div className="mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,190px),1fr))] gap-2.5">
      {isMarked(post.state) && <Key hasApproved={version !== null} />}
      {maybeOutOf(post, only).length > 0 && (
        <div className="col-span-full">
          <MaybeOutList post={post} only={only} />
        </div>
      )}
      {!firstLong && isWhole && (title.text || title.approved) && (
        <p className="col-span-full wrap-anywhere">
          <span className="text-mh-sm text-mh-ink-soft">
            Title, which none of these places shows
          </span>
          <br />
          <InkText name="title" {...title} post={post} />
        </p>
      )}
      {places.map((place) => (
        <Place
          key={place.channelId}
          place={place}
          title={place === firstLong ? title : null}
          post={post}
          hasApproved={version !== null}
        />
      ))}
      {isWhole && body && (
        <section className="col-span-full min-w-0 border-[1.5px] border-dashed border-mh-pencil-line px-3 py-2.5">
          <h4 className="mb-1.5 text-mh-sm font-semibold">
            The post’s own text
            <span className="font-normal text-mh-ink-soft">
              , which no place shows like this
            </span>
          </h4>
          <p className="max-w-[68ch] text-mh-sm wrap-anywhere whitespace-pre-line">
            <InkText name="body" {...body} post={post} />
          </p>
        </section>
      )}
      {isWhole && hasNews(coverage) && !seesNews(coverage) && (
        <p
          data-see={`space ${post.state.contentRevision}`}
          className="col-span-full border-l-4 border-mh-red pl-3"
        >
          Something has changed since it was approved, but only the space
          between words.
        </p>
      )}
      {isWhole && gone.length > 0 && (
        <p
          data-see={`gone ${joined(gone)}`}
          className="col-span-full border-l-4 border-mh-red pl-3"
        >
          Taken out since it was approved: {joined(gone)}.
        </p>
      )}
      {outside.length > 0 && (
        <div className="col-span-full">
          <OutsideImages post={post} outside={outside} />
        </div>
      )}
      {one?.news && (
        <p
          data-see={`news ${one.news}`}
          className="col-span-full border-l-4 border-mh-pencil pl-3"
        >
          {one.news}.
        </p>
      )}
      {files.length > 0 && (
        <ul className="col-span-full flex flex-wrap gap-2.5">
          {files.map((file) => (
            <li
              key={file.id}
              data-see={isNewFile(file.id) ? `file ${file.ref}` : undefined}
              className="w-60 max-w-full"
            >
              <MediaView media={file} />
            </li>
          ))}
        </ul>
      )}
      {isWhole && details.length > 0 && (
        <Details details={details} post={post} />
      )}
    </div>
  );
}

const Key = ({ hasApproved }: { hasApproved: boolean }) => {
  const { isDark } = useHost();
  return (
    <p className="col-span-full text-mh-xs text-mh-ink-soft">
      {hasApproved ? (
        <>
          <b className="font-semibold text-mh-ink">
            {isDark ? "White" : "Black"}
          </b>{" "}
          is approved.{" "}
          <b className="font-semibold text-mh-pencil underline">
            Blue and underlined
          </b>{" "}
          is new. <b className="font-semibold text-mh-red line-through">Red</b>{" "}
          was taken out.
        </>
      ) : (
        <>
          All of it is <b className="font-semibold text-mh-pencil">blue</b>:
          none of it is approved.
        </>
      )}
    </p>
  );
};

function Place({
  place: { channelId, moduleId, name, role, text, approved, isLong },
  title,
  post,
  hasApproved,
}: {
  place: PlaceText;
  title: { text: string; approved: string | null } | null;
  post: PostDoc;
  hasApproved: boolean;
}) {
  const isNew = hasApproved && approved === null;
  return (
    <section
      className={`min-w-0 rounded-mh-page border-[1.5px] border-mh-pencil-line bg-mh-paper px-3 py-2.5 ${isLong ? "col-span-full" : ""}`}
    >
      <h4 className="mb-1.5 flex flex-wrap items-center gap-x-1.5 text-mh-sm font-semibold">
        <ChannelMark moduleId={moduleId ?? "gone"} size="s" />
        {capital(name)}
        <span className="font-normal text-mh-ink-soft">
          <InkText name={`role:${channelId}`} {...role} post={post} />
          {isNew && ", new place"}
        </span>
      </h4>
      {title && (
        <p dir="auto" className="mh-hl mb-2 text-mh-h-md wrap-anywhere">
          {title.text.trim() || title.approved ? (
            <InkText name="title" {...title} post={post} />
          ) : (
            "Untitled post"
          )}
        </p>
      )}
      <p
        className={`max-w-[68ch] wrap-anywhere whitespace-pre-line ${isLong ? "" : "text-mh-sm"}`}
      >
        {text.trim() || approved ? (
          <InkText
            name={`text:${channelId}`}
            text={text}
            approved={approved}
            post={post}
          />
        ) : (
          <span className="text-mh-ink-soft">Nothing written yet</span>
        )}
      </p>
    </section>
  );
}

const Details = ({
  details,
  post,
}: {
  details: readonly Detail[];
  post: PostDoc;
}) => (
  <dl className="col-span-full grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-mh-sm wrap-anywhere">
    {details.map(({ key, name, text, approved }) => (
      <div key={key} className="contents">
        <dt className="text-mh-ink-soft">{name}</dt>
        <dd>
          <InkText
            name={`detail:${key}`}
            text={text}
            approved={approved}
            post={post}
          />
        </dd>
      </div>
    ))}
  </dl>
);
