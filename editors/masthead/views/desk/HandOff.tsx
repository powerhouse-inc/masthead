/** What a person publishes by hand, and the link that they bring back. */
import { useState, type FormEvent } from "react";
import { compose } from "../../../../lib/compose.js";
import {
  ADDRESS_STAYS,
  addressOf,
  shortAddress,
} from "../../lib/page-address.js";
import { delayText, joined } from "../../lib/time.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import { Button, Field, LinkButton } from "../../ui/index.js";
import { useFollowers, type Row } from "./DeliveryRows.js";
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
  const [copied, setCopied] = useState<"title" | "text" | "failed" | null>(
    null,
  );
  const followers = useFollowers({ post, channelId });
  const name = room.channelName(channelId);
  const module = room.moduleOf(channelId);
  const byHand = module?.delivery.kind === "handoff" ? module.delivery : null;

  function take(what: "title" | "text") {
    if (!module) return;
    const { title, text, html } = compose(post.state, channelId, module);
    const copying = what === "title" ? copy(title) : copy(text, html);
    copying
      .then(() => setCopied(what))
      .catch(() => setCopied("failed"))
      .finally(() => setTimeout(() => setCopied(null), COPIED_FOR));
  }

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
      {byHand && (
        <Do>
          <Button icon="copy" onClick={() => take("title")}>
            {copied === "title" ? "Copied" : "Copy the title"}
          </Button>
          <Button icon="copy" onClick={() => take("text")}>
            {copied === "text" ? "Copied" : "Copy the text"}
          </Button>
          <LinkButton icon="out" away href={byHand.openUrl}>
            Open {name}
          </LinkButton>
          <span role="status" className="sr-only">
            {copied && copied !== "failed" ? `The ${copied} is copied.` : ""}
          </span>
        </Do>
      )}
      {copied === "failed" && (
        <p className="mt-2 font-semibold text-mh-red">
          This browser doesn’t let the app copy. Open the post and copy it
          there.
        </p>
      )}
      <LinkForm post={post} channelId={channelId} label="Save the link" />
    </>
  );
}

export function LinkForm({ post, channelId, label }: Row & { label: string }) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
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

  function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    void act(() => actions.saveLink(post.id, channelId, url.trim()), {
      done: !follow
        ? "Link saved."
        : follow.delay === 0
          ? `Link saved. ${follow.name} follows now.`
          : `Link saved. ${follow.name} follows in ${delayText(follow.delay)}.`,
      refused: ({ message }) => setError(message),
    });
  }
  return (
    <form
      className="mt-2.5 flex flex-wrap items-start gap-2"
      onSubmit={save}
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
            address &&
            `It has to be on ${shortAddress(address)}. ${ADDRESS_STAYS}`
          }
          value={url}
          error={error}
          onChange={(event) => setUrl(event.target.value)}
        />
      </div>
      <Button look="solid" type="submit" busy={isBusy} busyLabel="Saving">
        {label}
      </Button>
    </form>
  );
}
