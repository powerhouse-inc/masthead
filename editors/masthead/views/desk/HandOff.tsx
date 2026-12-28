/** What a person publishes by hand, and the link that they bring back. */
import { useState, type FormEvent } from "react";
import { addressOf, shortAddress } from "../../lib/page-address.js";
import { quoted } from "../../lib/standing.js";
import { delayText, joined } from "../../lib/time.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import { Button, Field, LinkButton, MediaView } from "../../ui/index.js";
import { seenAtOf, useFollowers, type Row } from "./DeliveryRows.js";
import { fileName, handOver, type HandedOver } from "./hand-over.js";
import { Do, Why } from "./Row.js";

const COPIED_FOR = 4000;

/** Copies with its headings and links, where the other side can take them. */
async function copy(text: string, html?: string) {
  if (html === undefined) return navigator.clipboard.writeText(text);
  const as = (type: string, content: string) => new Blob([content], { type });
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/plain": as("text/plain", text),
      "text/html": as("text/html", html),
    }),
  ]);
}

export function HandOff({
  post,
  channelId,
  hasSteps = false,
}: Row & {
  /** Names every step, where there is room for them. */
  hasSteps?: boolean;
}) {
  const room = useRoom();
  const followers = useFollowers({ post, channelId });
  const name = room.channelName(channelId);
  const module = room.moduleOf(channelId);
  const byHand = module?.delivery.kind === "handoff" ? module.delivery : null;

  const taken = byHand ? handOver(post.state, channelId, room) : null;
  const names = followers.map((place) => room.channelName(place.channelId));
  return (
    <>
      <Why>
        {byHand
          ? `Publish it on ${name}, then bring back the link.`
          : `It is on ${name}, but ${name} gave no link back. Look it up and paste it here.`}{" "}
        {names.length > 0 &&
          `The ${names.length > 1 ? "teasers" : "teaser"} on ${joined(names)} ${names.length > 1 ? "wait" : "waits"} for it.`}
      </Why>
      {byHand && hasSteps && (
        <ol className="mt-2 grid list-decimal gap-1 pl-5 text-mh-sm">
          {byHand.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      {byHand && taken && (
        <Taken post={post} taken={taken} name={name} openUrl={byHand.openUrl} />
      )}
      <LinkForm post={post} channelId={channelId} label="Save the link" />
    </>
  );
}

type Part = "title" | "summary" | "text" | "address" | "description";

/** Each part of the post with its button, in the order in which it is pasted. */
function Taken({
  post,
  taken,
  name,
  openUrl,
}: {
  post: Row["post"];
  taken: HandedOver;
  name: string;
  openUrl: string;
}) {
  const { loadMedia } = useReady();
  const [copied, setCopied] = useState<Part | "failed" | null>(null);
  const { title, summary, text, html, image, link, lacksLink } = taken;

  function take(what: Part, words: string, formatted?: string) {
    copy(words, formatted)
      .then(() => setCopied(what))
      .catch(() => setCopied("failed"))
      .finally(() => setTimeout(() => setCopied(null), COPIED_FOR));
  }
  /** As a file, since not every browser copies one. */
  async function save(file: NonNullable<HandedOver["image"]>) {
    const answer = await loadMedia(file.ref);
    if (!answer.ok) return setCopied("failed");
    const anchor = document.createElement("a");
    anchor.href = answer.value;
    anchor.download = fileName(post.state, file);
    anchor.target = "_blank";
    anchor.rel = "noreferrer";
    anchor.click();
  }
  const button = (what: Part, words: string | null, formatted?: string) =>
    words !== null && (
      <Button icon="copy" onClick={() => take(what, words, formatted)}>
        {copied === what ? "Copied" : `Copy the ${what}`}
      </Button>
    );
  const noun = image?.kind === "VIDEO" ? "video" : "image";
  return (
    <>
      <Do>
        {button("title", title)}
        {button("summary", summary)}
        {button("text", text, html)}
        {button("address", link)}
        <LinkButton icon="out" away href={openUrl}>
          Open {name}
        </LinkButton>
        <span role="status" className="sr-only">
          {copied && copied !== "failed" ? `The ${copied} is copied.` : ""}
        </span>
      </Do>
      {image && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
          <span className="w-24 flex-none">
            <MediaView media={image} />
          </span>
          <Button onClick={() => void save(image)}>Save the {noun}</Button>
          {button("description", image.alt.trim() || null)}
        </div>
      )}
      {lacksLink && (
        <p className="mt-2 border-l-4 border-mh-red pl-3 text-mh-sm">
          The text has {"{link}"} in it, where the main post’s link goes, and
          there is none yet. Wait for it, or put it in on {name}.
        </p>
      )}
      {copied === "failed" && (
        <p role="alert" className="mt-2 font-semibold text-mh-red">
          That didn’t work in this browser. Open the post and copy it there.
        </p>
      )}
    </>
  );
}

export function LinkForm({ post, channelId, label }: Row & { label: string }) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct(post);
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** The server can't open it, so the person has to. */
  const [isUnsure, setUnsure] = useState(false);
  const [first] = useFollowers({ post, channelId }).toSorted(
    (one, other) => one.delayMinutes - other.delayMinutes,
  );
  const channel = room.channel(channelId);
  const address = channel && addressOf(channel);
  // `first` is there only if something waits for the link.
  const follow = (first as typeof first | undefined) && {
    name: room.channelName(first.channelId),
    delay: first.delayMinutes,
  };

  function save(hasOpened: boolean) {
    setError(null);
    const link = { url: url.trim(), hasOpened };
    const seenAt = seenAtOf({ post, channelId });
    void act(() => actions.saveLink(post.id, channelId, seenAt, link), {
      done: !follow
        ? `Saved the link to ${quoted(post)}.`
        : follow.delay === 0
          ? `Saved the link to ${quoted(post)}. ${follow.name} follows now.`
          : `Saved the link to ${quoted(post)}. ${follow.name} follows in ${delayText(follow.delay)}.`,
      refused({ code, message }) {
        setUnsure(code === "LINK_UNSURE");
        if (code !== "LINK_UNSURE") setError(message);
      },
    });
  }
  return (
    <form
      className="mt-2.5 flex flex-wrap items-start gap-2"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save(false);
      }}
      noValidate
    >
      <div className="min-w-[min(100%,14rem)] flex-1">
        <Field
          label="Link of the published post"
          hideLabel
          type="url"
          inputMode="url"
          autoComplete="off"
          placeholder={`${address ?? "https://…"}/…`}
          hint={
            address && `The link has to start with ${shortAddress(address)}.`
          }
          value={url}
          error={error}
          onChange={(event) => {
            setUrl(event.target.value);
            setUnsure(false);
          }}
        />
      </div>
      <Button
        decides
        look="solid"
        type="submit"
        busy={isBusy}
        busyLabel="Saving"
      >
        {label}
      </Button>
      {isUnsure && (
        <div role="alert" className="w-full border-l-4 border-mh-red pl-3">
          <p>
            The server can’t open this link. Open it in a private window. Can
            everybody read the post there?
          </p>
          <Do>
            <Button decides busy={isBusy} onClick={() => save(true)}>
              Yes, everybody can read it
            </Button>
            <LinkButton href={url.trim()} away>
              Open the link
            </LinkButton>
          </Do>
        </div>
      )}
    </form>
  );
}
