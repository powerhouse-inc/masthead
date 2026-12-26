/** Feeds: X, Bluesky, Mastodon and LinkedIn. */
import type { ReactNode } from "react";
import { MAX_LENGTH } from "../../../../../integrations/x/limits.js";
import { blueskyCard, linkedinCard } from "../../../../../lib/sent/cards.js";
import { countX } from "../../../../../lib/text.js";
import { asRead } from "../link.js";
import { Attached, Card, Face, Fold, Note, Plain } from "./parts.js";
import type { PreviewProps } from "./types.js";

/** The card that a platform makes itself, of the page that the text links to. */
function pageCard({ input, link, page }: PreviewProps) {
  if (link === null || !input.text.includes(link.url)) return null;
  return (
    <Card
      title={page.title}
      description={page.excerpt}
      site={link.site}
      media={page.media?.kind === "IMAGE" ? page.media : null}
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

export function X(props: PreviewProps) {
  const { input, media, link, module, publication, account } = props;
  const { text } = input;
  const card = media ? null : pageCard(props);
  return (
    <Post name={publication.name} account={account}>
      <div className="mh-pv-text">
        <Fold
          text={text}
          most={countX(text) > MAX_LENGTH ? MAX_LENGTH : Infinity}
          more="Show more"
        >
          {(shown) => <Plain text={shown} link={link} moduleId={module.id} />}
        </Fold>
      </div>
      <Attached media={media} hasAiMark={module.content.marksAi} />
      {card}
      {card && <Note>X makes the card itself, from the page.</Note>}
    </Post>
  );
}

/** With a link it is a card of Masthead's making, whose image is the post's. */
export function Bluesky({
  input,
  media,
  link,
  module,
  publication,
  account,
}: PreviewProps) {
  const card = blueskyCard(input);
  return (
    <Post name={publication.name} account={account}>
      <div className="mh-pv-text">
        <Plain text={input.text} link={link} moduleId={module.id} />
      </div>
      {card && link ? (
        <Card
          title={asRead(card.title, link)}
          description={card.description}
          site={link.site}
          media={media}
          isSent
        />
      ) : (
        <Attached media={media} />
      )}
    </Post>
  );
}

export function Mastodon(props: PreviewProps) {
  const { input, media, link, module, publication, account } = props;
  const card = media ? null : pageCard(props);
  return (
    <Post name={publication.name} account={account} isSquare>
      <div className="mh-pv-text text-[1rem]">
        <Plain text={input.text} link={link} moduleId={module.id} />
      </div>
      <Attached media={media} />
      {card}
      {card && <Note>Mastodon makes the card itself, from the page.</Note>}
    </Post>
  );
}

/** LinkedIn shows about this much before "more". */
const FOLD = 210;

export function LinkedIn({
  input,
  media,
  link,
  module,
  publication,
  account,
}: PreviewProps) {
  const name = account ?? publication.name;
  const card = linkedinCard(input);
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
        <Fold text={input.text} most={FOLD} more="more">
          {(shown) => <Plain text={shown} link={link} moduleId={module.id} />}
        </Fold>
      </div>
      {card && link ? (
        <Card
          title={asRead(card.title, link)}
          description={card.description}
          site={link.site}
          media={media}
          isSent
        />
      ) : (
        <Attached media={media} />
      )}
    </article>
  );
}
