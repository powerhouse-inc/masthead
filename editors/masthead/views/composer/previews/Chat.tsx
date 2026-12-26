/** Messages in a channel: Telegram, Discord and Slack. */
import { MediaView } from "../../../ui/index.js";
import { Attached, Card, Face, Plain } from "./parts.js";
import type { PreviewProps } from "./types.js";

/** An image comes with the text below it, and a link alone with its card. */
export function Telegram({
  composed,
  link,
  publication,
  account,
  state,
  main,
}: PreviewProps) {
  const { media, text } = composed;
  return (
    <article className="mh-pv mh-pv-chat">
      <div className="mh-pv-bubble">
        {media && <MediaView media={media} />}
        <div className="px-3 py-2">
          <b className="mh-pv-link">{account ?? publication.name}</b>
          <div className="mh-pv-text">
            <Plain text={text} link={link} hasTags />
          </div>
          {!media && link && text.includes("{link}") && (
            <Card
              title={state.title}
              description={state.excerpt}
              site={link.site}
              media={main?.media?.kind === "IMAGE" ? main.media : null}
            />
          )}
        </div>
      </div>
    </article>
  );
}

function Message(props: PreviewProps & { isSquare?: boolean }) {
  const { composed, link, publication, account, isSquare } = props;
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
            <Plain text={composed.text} link={link} />
          </div>
          <Attached media={composed.media} />
        </div>
      </div>
    </>
  );
}

export function Discord(props: PreviewProps) {
  const { composed, link, state, main } = props;
  const hasCard = link !== null && composed.text.includes("{link}");
  return (
    <article className="mh-pv mh-pv-wide">
      <Message {...props} />
      {hasCard && (
        <div className="px-4 pb-3 pl-16">
          <Card
            title={state.title}
            description={state.excerpt}
            site={link.site}
            media={main?.media?.kind === "IMAGE" ? main.media : null}
          />
          <p className="mh-pv-soft mt-2 text-mh-xs">
            Discord makes the card itself, from the page.
          </p>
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
