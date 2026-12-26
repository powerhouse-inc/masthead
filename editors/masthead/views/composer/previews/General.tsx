/** For places without a preview of their own, by the shape of what they get. */
import { articleAt, emailAt } from "../../../../../lib/sent/article.js";
import { MediaView } from "../../../ui/index.js";
import { asRead, type MainLink } from "../link.js";
import { Html } from "./Html.js";
import { Attached, Face, Nothing, Plain } from "./parts.js";
import type { PreviewProps } from "./types.js";

export function Short({
  input,
  media,
  link,
  module,
  publication,
  account,
}: PreviewProps) {
  return (
    <article className="mh-pv mh-pv-post">
      <Face name={publication.name} />
      <div className="min-w-0">
        <p>
          <b>{publication.name}</b>{" "}
          <span className="mh-pv-soft">{account}</span>
        </p>
        <div className="mh-pv-text">
          <Plain text={input.text} link={link} moduleId={module.id} />
        </div>
        <Attached media={media} hasAiMark={module.content.marksAi} />
      </div>
    </article>
  );
}

const Body = ({ html, link }: { html: string; link: MainLink | null }) =>
  html.trim() ? (
    <Html className="mh-pv-prose" html={html} link={link} />
  ) : (
    <p className="mt-5">
      <Nothing />
    </p>
  );

export function Article({
  input,
  media,
  module,
  settings,
  account,
  link,
}: PreviewProps) {
  const { title, summary, html, tags, beside } = articleAt(
    module.id,
    input,
    settings,
  );
  return (
    <article className="mh-pv mh-pv-article">
      <p className="mh-pv-channel">{account ?? module.name}</p>
      <div className="mh-pv-page">
        <h3 dir="auto">
          {title.trim() ? (
            <span data-sent="title">{title}</span>
          ) : (
            <Nothing>No title yet</Nothing>
          )}
        </h3>
        {summary?.trim() && (
          <p className="mh-pv-stand" data-sent="summary">
            {summary}
          </p>
        )}
        {media && <MediaView media={media} />}
        {media?.aiGenerated && module.content.marksAi && (
          <p className="mh-pv-soft mt-1 text-mh-xs" data-sent="ai">
            Made with AI
          </p>
        )}
        <Body html={html} link={link} />
        {tags.length > 0 && (
          <p className="mh-pv-soft mt-5">
            {tags.map((tag, index) => (
              // The same tag can stand there twice.
              <span key={index}>
                {index > 0 && " "}#<span data-sent="tag">{tag}</span>
              </span>
            ))}
          </p>
        )}
      </div>
      {beside.length > 0 && (
        <dl className="mh-pv-mail mh-pv-beside">
          {beside.map(({ name, text }) => (
            <div key={name} className="contents">
              <dt>{name}</dt>
              <dd data-sent="beside">{asRead(text, link)}</dd>
            </div>
          ))}
        </dl>
      )}
    </article>
  );
}

export function Newsletter(props: PreviewProps) {
  const { input, media, module, publication, account, link } = props;
  const email = emailAt(module.id, input);
  if (email === null) return <Article {...props} />;
  const { subject, preview, title, html, online } = email;
  return (
    <article className="mh-pv mh-pv-article">
      <dl className="mh-pv-mail">
        <dt>From</dt>
        <dd>{publication.name}</dd>
        <dt>To</dt>
        <dd>{account ?? "Everybody who subscribed"}</dd>
        <dt>Subject</dt>
        <dd>
          <b>
            {subject ? (
              <span data-sent="subject">{subject}</span>
            ) : (
              <Nothing>No title yet</Nothing>
            )}
          </b>
        </dd>
        <dt>Preview text</dt>
        <dd>
          {preview ? (
            <span data-sent="inbox">{preview}</span>
          ) : (
            <Nothing>None. The summary would stand here.</Nothing>
          )}
        </dd>
      </dl>
      <div className="mh-pv-page">
        {title !== null && (
          <h3 dir="auto" data-sent="title">
            {title}
          </h3>
        )}
        {media && <MediaView media={media} />}
        <Body html={html} link={link} />
        {online !== null && (
          <p className="mt-4">
            <span className="mh-pv-link underline" data-sent="online">
              Read it online
            </span>
          </p>
        )}
      </div>
    </article>
  );
}
