/** For places without a preview of their own, by the shape of what they get. */
import { MediaView } from "../../../ui/index.js";
import { Attached, Face, Html, Nothing, Plain } from "./parts.js";
import type { PreviewProps } from "./types.js";

export function Short({ composed, link, publication, account }: PreviewProps) {
  return (
    <article className="mh-pv mh-pv-post">
      <Face name={publication.name} />
      <div className="min-w-0">
        <p>
          <b>{publication.name}</b>{" "}
          <span className="mh-pv-soft">{account}</span>
        </p>
        <div className="mh-pv-text">
          <Plain text={composed.text} link={link} />
        </div>
        <Attached media={composed.media} />
      </div>
    </article>
  );
}

const Body = ({ html }: { html: string }) =>
  html.trim() ? (
    <Html className="mh-pv-prose" html={html} />
  ) : (
    <p className="mt-5">
      <Nothing />
    </p>
  );

export function Article({ composed, module, author, account }: PreviewProps) {
  const { title, excerpt, html, media, tags } = composed;
  return (
    <article className="mh-pv mh-pv-article">
      <p className="mh-pv-channel">{account ?? module.name}</p>
      <div className="mh-pv-page">
        <h3 dir="auto">{title.trim() || <Nothing>No title yet</Nothing>}</h3>
        {excerpt.trim() && <p className="mh-pv-stand">{excerpt}</p>}
        {author && <p className="mh-pv-by">{author}</p>}
        {media && <MediaView media={media} />}
        <Body html={html} />
        {tags.length > 0 && (
          <p className="mh-pv-soft mt-5">
            {tags.map((tag) => `#${tag}`).join(" ")}
          </p>
        )}
      </div>
    </article>
  );
}

export function Newsletter({ composed, publication, account }: PreviewProps) {
  const { title, excerpt, html, media } = composed;
  return (
    <article className="mh-pv mh-pv-article">
      <dl className="mh-pv-mail">
        <dt>From</dt>
        <dd>{publication.name}</dd>
        <dt>To</dt>
        <dd>{account ?? "Everybody who subscribed"}</dd>
        <dt>Subject</dt>
        <dd>
          <b>{title.trim() || <Nothing>No title yet</Nothing>}</b>
        </dd>
      </dl>
      <div className="mh-pv-page">
        {excerpt.trim() && <p className="mh-pv-stand">{excerpt}</p>}
        {media && <MediaView media={media} />}
        <Body html={html} />
      </div>
    </article>
  );
}
