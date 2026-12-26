/** Feeds: X, Bluesky, Mastodon and LinkedIn. */
import type { ReactNode } from "react";
import { Attached, Card, Face, Fold, Plain } from "./parts.js";
import type { PreviewProps } from "./types.js";

/** Below the text: the image, or else the card of the page it links to. */
function pageCard({ link, main, state, composed }: PreviewProps) {
  if (!composed.text.includes("{link}") || !link) return null;
  return (
    <Card
      title={state.title}
      description={state.excerpt}
      site={link.site}
      media={main?.media?.kind === "IMAGE" ? main.media : null}
    />
  );
}

function Post({
  name,
  account,
  isSquare,
  children,
}: {
  name: string;
  account: string | null;
  isSquare?: boolean;
  children: ReactNode;
}) {
  return (
    <article className="mh-pv mh-pv-post">
      <Face name={name} isSquare={isSquare} />
      <div className="min-w-0">
        <p>
          <b>{name}</b>{" "}
          <span className="mh-pv-soft">{account ?? "@…"} · now</span>
        </p>
        {children}
      </div>
    </article>
  );
}

const NOTE = "mt-2 text-mh-xs mh-pv-soft";

export function X(props: PreviewProps) {
  const { composed, link, publication, account } = props;
  const card = composed.media ? null : pageCard(props);
  return (
    <Post name={publication.name} account={account}>
      <div className="mh-pv-text">
        <Plain text={composed.text} link={link} hasTags />
      </div>
      <Attached media={composed.media} />
      {card}
      {card && <p className={NOTE}>X makes the card itself, from the page.</p>}
    </Post>
  );
}

/** With a link it is a card of Masthead's making, whose image is the post's. */
export function Bluesky({
  composed,
  link,
  publication,
  account,
  place,
}: PreviewProps) {
  const { media, title, excerpt } = composed;
  const hasCard =
    place.role !== "POST" && link !== null && media?.kind !== "VIDEO";
  return (
    <Post name={publication.name} account={account}>
      <div className="mh-pv-text">
        <Plain text={composed.text} link={link} hasTags />
      </div>
      {hasCard ? (
        <Card
          title={title}
          description={excerpt}
          site={link.site}
          media={media}
        />
      ) : (
        <Attached media={media} />
      )}
    </Post>
  );
}

export function Mastodon(props: PreviewProps) {
  const { composed, link, publication, account } = props;
  const card = composed.media ? null : pageCard(props);
  return (
    <Post name={publication.name} account={account} isSquare>
      <div className="mh-pv-text text-[1rem]">
        <Plain text={composed.text} link={link} hasTags />
      </div>
      <Attached media={composed.media} />
      {card}
      {card && (
        <p className={NOTE}>Mastodon makes the card itself, from the page.</p>
      )}
    </Post>
  );
}

/** LinkedIn shows about this much before "more". */
const FOLD = 210;

export function LinkedIn({
  composed,
  link,
  publication,
  account,
  place,
}: PreviewProps) {
  const { media, title, excerpt, text } = composed;
  const name = account ?? publication.name;
  const hasCard =
    place.role !== "POST" && link !== null && media?.kind !== "VIDEO";
  return (
    <article className="mh-pv mh-pv-wide">
      <div className="flex items-center gap-2.5 px-3.5 pt-3">
        <Face name={name} />
        <p className="min-w-0">
          <b className="block">{name}</b>
          <span className="mh-pv-soft text-mh-xs">Now</span>
        </p>
      </div>
      <div className="mh-pv-text px-3.5 py-2.5">
        <Fold text={text} most={FOLD}>
          {(shown) => <Plain text={shown} link={link} hasTags />}
        </Fold>
      </div>
      {hasCard ? (
        <Card
          title={title}
          description={excerpt}
          site={link.site}
          media={media}
        />
      ) : (
        <Attached media={media} />
      )}
    </article>
  );
}
