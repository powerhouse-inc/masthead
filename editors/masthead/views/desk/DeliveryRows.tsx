/** What a person has to do about a post that is on its way. */
import { useState, type FormEvent } from "react";
import { compose } from "../../../../lib/compose.js";
import { waitsForLink } from "../../../../lib/deliveries.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import {
  ADDRESS_STAYS,
  addressOf,
  shortAddress,
} from "../../lib/page-address.js";
import { sentAgainSays } from "../../lib/said.js";
import { channelTrouble } from "../../lib/standing.js";
import { capital, delayText, joined } from "../../lib/time.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import { Button, Field, LinkButton } from "../../ui/index.js";
import { Do, Quote, Why } from "./Row.js";

interface Row {
  post: PostDoc;
  channelId: string;
}

/** The places that wait for the link of the main one, if this is it. */
function useFollowers({ post: { state }, channelId }: Row) {
  const room = useRoom();
  const isMain = state.destinations.some(
    (place) => place.channelId === channelId && place.role === "MAIN",
  );
  if (!isMain) return [];
  return state.destinations.filter(
    (place) =>
      waitsForLink(place, room.moduleOf) &&
      state.deliveries.some(
        (delivery) =>
          delivery.channelId === place.channelId &&
          (delivery.status === "WAITING" || delivery.status === "QUEUED"),
      ),
  );
}

export function Unclear({ post, channelId }: Row) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct();
  const followers = useFollowers({ post, channelId });
  const name = room.channelName(channelId);
  const account = room.channel(channelId)?.accountLabel;
  return (
    <>
      <Why>
        {name} stopped answering while the post was being sent, so nobody knows
        if it is there. Look at {account ? <b>{account}</b> : name}, then say
        what you see.
      </Why>
      {followers.length > 0 && (
        <LinkForm post={post} channelId={channelId} label="It is there" />
      )}
      <Do>
        {followers.length === 0 && (
          <Button
            look="solid"
            busy={isBusy}
            onClick={() =>
              void act(() => actions.confirmSent(post.id, channelId), {
                done: `Marked as posted on ${name}.`,
              })
            }
          >
            It is there
          </Button>
        )}
        <Button
          busy={isBusy}
          onClick={() =>
            void act(() => actions.sendAgain(post.id, channelId), {
              done: (_, { posts }, now) =>
                sentAgainSays(
                  posts.find(({ id }) => id === post.id) ?? post,
                  channelId,
                  room,
                  now,
                ),
            })
          }
        >
          It isn’t there, send it again
        </Button>
      </Do>
    </>
  );
}

export function Failed({ post, channelId }: Row) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct();
  const name = room.channelName(channelId);
  const trouble = channelTrouble(channelId, room);
  const delivery = post.state.deliveries.find(
    (candidate) => candidate.channelId === channelId,
  );
  if (delivery && !delivery.approved) {
    const last = delivery.reviews.at(-1);
    return (
      <>
        <Why>
          {last ? capital(room.shortName(last.reviewer.id)) : "Somebody"}{" "}
          doesn’t want the new text for {name} to go out like that:
        </Why>
        {last?.comment && <Quote>{last.comment}</Quote>}
        <Do>
          <LinkButton look="solid" href={hrefOf("post", post.id, channelId)}>
            Change the text
          </LinkButton>
        </Do>
      </>
    );
  }
  return (
    <>
      <Why>{delivery?.error ?? `${name} didn’t take it.`}</Why>
      <Do>
        {trouble && (
          <LinkButton look="solid" href={hrefOf("integrations", channelId)}>
            {trouble}
          </LinkButton>
        )}
        <Button
          look={trouble ? "line" : "solid"}
          busy={isBusy}
          onClick={() =>
            void act(() => actions.sendAgain(post.id, channelId), {
              done: (_, { posts }, now) =>
                sentAgainSays(
                  posts.find(({ id }) => id === post.id) ?? post,
                  channelId,
                  room,
                  now,
                ),
            })
          }
        >
          Send it again
        </Button>
        <LinkButton href={hrefOf("post", post.id, channelId)}>
          Change the text
        </LinkButton>
      </Do>
    </>
  );
}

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

export function HandOff({ post, channelId }: Row) {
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

function LinkForm({ post, channelId, label }: Row & { label: string }) {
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
      <Button look="solid" type="submit" busy={isBusy} busyLabel="Saving">
        {label}
      </Button>
    </form>
  );
}

/** The main post is out without a link, so nothing can point to it. */
export function NoLink({ post }: { post: PostDoc }) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct();
  const waiting = post.state.destinations.filter(
    (place) =>
      waitsForLink(place, room.moduleOf) &&
      post.state.deliveries.some(
        ({ channelId, status }) =>
          channelId === place.channelId &&
          (status === "WAITING" || status === "QUEUED"),
      ),
  );
  const names = joined(
    waiting.map(({ channelId }) => room.channelName(channelId)),
  );
  async function leaveOut() {
    for (const { channelId } of waiting) {
      const answer = await act(() => actions.skip(post.id, channelId));
      if (!answer.ok) return;
    }
  }
  return (
    <>
      <Why>
        There is no link to the main post, so what should point to it can’t go
        out: {names}.
      </Why>
      <Do>
        <Button look="solid" busy={isBusy} onClick={() => void leaveOut()}>
          Leave {waiting.length > 1 ? "them" : "it"} out
        </Button>
        <LinkButton href={hrefOf("post", post.id)}>Open the post</LinkButton>
      </Do>
    </>
  );
}
