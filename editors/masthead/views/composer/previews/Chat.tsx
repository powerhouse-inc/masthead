/** Messages in a channel: Telegram, Discord and Slack. */
import { escaped } from "../../../../../integrations/discord/markdown.js";
import { MediaView } from "../../../ui/index.js";
import { Attached, Card, Face, Note, Plain } from "./parts.js";
import type { PreviewProps } from "./types.js";

/** An image comes with the text below it, and a link alone with its card. */
export function Telegram({
  input,
  media,
  link,
  module,
  publication,
  account,
  page,
}: PreviewProps) {
  return (
    <article className="mh-pv mh-pv-chat">
      <div className="mh-pv-bubble">
        {media && <MediaView media={media} />}
        <div className="px-3 py-2">
          <b className="mh-pv-link">{account ?? publication.name}</b>
          <div className="mh-pv-text">
            <Plain text={input.text} link={link} moduleId={module.id} />
          </div>
          {/* The piece asks for the card, also if the text has no link. */}
          {!media && link && input.link !== undefined && (
            <Card
              title={page.title}
              description={page.excerpt}
              site={link.site}
              media={page.media?.kind === "IMAGE" ? page.media : null}
            />
          )}
        </div>
      </div>
    </article>
  );
}

function Message({
  input,
  media,
  link,
  module,
  publication,
  account,
  isSquare,
}: PreviewProps & { isSquare?: boolean }) {
  return (
    <>
      <p className="mh-pv-channel">{account ?? "The channel"}</p>
      <div className="mh-pv-post border-0">
        <Face name={publication.name} isSquare={isSquare} />
        <div className="min-w-0">
          <p>
            <b>{publication.name}</b>{" "}
            <span className="mh-pv-soft text-mh-xs">App · now</span>
          </p>
          <div className="mh-pv-text">
            <Plain text={input.text} link={link} moduleId={module.id} />
          </div>
          <Attached media={media} />
        </div>
      </div>
    </>
  );
}

export function Discord(props: PreviewProps) {
  const { input, link, page } = props;
  // In angle brackets, which the piece sets where something hangs on a link,
  // Discord makes no card.
  const sent = escaped(input.text);
  const hasCard =
    link !== null && sent.replaceAll(`<${link.url}>`, "").includes(link.url);
  return (
    <article className="mh-pv mh-pv-wide">
      <Message {...props} />
      {hasCard && (
        <div className="px-4 pb-3 pl-16">
          <Card
            title={page.title}
            description={page.excerpt}
            site={link.site}
            media={page.media?.kind === "IMAGE" ? page.media : null}
          />
          <Note>Discord makes the card itself, from the page.</Note>
        </div>
      )}
    </article>
  );
}

export const Slack = (props: PreviewProps) => (
  <article className="mh-pv mh-pv-wide">
    <Message {...props} isSquare />
  </article>
);
