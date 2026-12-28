/** What a person has to do about a post that is on its way. */
import { useState } from "react";
import { waitsForLink } from "../../../../lib/deliveries.js";
import {
  helpAfterRefusal,
  toConnect,
  type Help,
} from "../../lib/after-refusal.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { strandedPlaces } from "../../lib/runsheet.js";
import { sentAgainSays } from "../../lib/said.js";
import { quoted } from "../../lib/standing.js";
import { capital, joined } from "../../lib/time.js";
import { useInbox } from "../../lib/use-inbox.js";
import {
  refusalSays,
  useAct,
  useMinute,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { Button, LinkButton, useToaster } from "../../ui/index.js";
import { LinkForm } from "./HandOff.js";
import { Do, Quote, Why } from "./Row.js";

export interface Row {
  post: PostDoc;
  channelId: string;
}

/** The places that wait for the link of the main one, if this is it. */
export function useFollowers({ post: { state }, channelId }: Row) {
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

/** What a person decides is about the delivery as they have it before them. */
export const seenAtOf = ({ post: { state }, channelId }: Row): string =>
  state.deliveries.find((one) => one.channelId === channelId)?.at ?? "";

/**
 * Sends it again. If that can't work any more, `isOver` says so, and all that is
 * left is to leave it out.
 */
function useSendAgain({ post, channelId }: Row, mayBeThere: boolean) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct(post);
  const { say } = useToaster();
  const [isOver, setOver] = useState(false);
  const inbox = useInbox();
  async function sendAgain() {
    const step = { is: "again", channelId, mayBeThere } as const;
    if (!(await inbox(post.id, step))) return;
    await act(
      () =>
        actions.sendAgain(post.id, channelId, seenAtOf({ post, channelId })),
      {
        done: (_, { posts }, now) =>
          sentAgainSays(
            posts.find(({ id }) => id === post.id) ?? post,
            channelId,
            room,
            now,
          ),
        refused(why) {
          if (why.code === "ONLY_SKIP") setOver(true);
          else say({ text: refusalSays(why, post), isRefusal: true });
        },
      },
    );
  }
  return { sendAgain: () => void sendAgain(), isBusy, isOver };
}

const Over = ({ post, channelId }: Row) => (
  <div role="alert">
    <Why>
      What it points to was taken down, so it can’t go out any more. All that is
      left is to leave it out.
    </Why>
    <Do>
      <LeaveOut post={post} channelId={channelId} look="solid" />
    </Do>
  </div>
);

export function Unclear({ post, channelId }: Row) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy: isConfirming } = useAct(post);
  const { say } = useToaster();
  const again = useSendAgain({ post, channelId }, true);
  const isBusy = isConfirming || again.isBusy;
  /** Somebody has come to wait for its link, and the server knows. */
  const [isLinkNeeded, setLinkNeeded] = useState(false);
  const followers = useFollowers({ post, channelId });
  const asksLink = followers.length > 0 || isLinkNeeded;
  const name = room.channelName(channelId);
  const account = room.channel(channelId)?.accountLabel;
  return (
    <>
      <Why>
        {name} stopped answering while the post was being sent, so nobody knows
        if it is there. Look at {account ? <b>{account}</b> : name}, then say
        what you see.
      </Why>
      {asksLink && (
        <LinkForm post={post} channelId={channelId} label="It is there" />
      )}
      <Do>
        {!asksLink && (
          <Button
            decides
            look="solid"
            busy={isBusy}
            onClick={() =>
              void act(
                () =>
                  actions.confirmSent(
                    post.id,
                    channelId,
                    seenAtOf({ post, channelId }),
                  ),
                {
                  done: `${quoted(post)} counts as out on ${name}.`,
                  refused(why) {
                    if (why.code === "LINK_NEEDED") setLinkNeeded(true);
                    else say({ text: refusalSays(why, post), isRefusal: true });
                  },
                },
              )
            }
          >
            It is there
          </Button>
        )}
        {!again.isOver && (
          <Button decides busy={isBusy} onClick={again.sendAgain}>
            It isn’t there, send it again
          </Button>
        )}
      </Do>
      {again.isOver && <Over post={post} channelId={channelId} />}
    </>
  );
}

export function Failed({
  post,
  channelId,
  onChange,
}: Row & {
  /** Where the text is on the same screen: shows it. */
  onChange?: () => void;
}) {
  const room = useRoom();
  const { sendAgain, isBusy, isOver } = useSendAgain(
    { post, channelId },
    false,
  );
  const name = room.channelName(channelId);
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
          <LinkButton
            look="solid"
            href={hrefOf("post", post.id, channelId)}
            onClick={onChange}
          >
            Change the text
          </LinkButton>
        </Do>
      </>
    );
  }
  const helps = helpAfterRefusal(post.state, channelId, room);
  const change = (label: string, look: "solid" | "line") => (
    <LinkButton
      key={label}
      look={look}
      href={hrefOf("post", post.id, channelId)}
      onClick={onChange}
    >
      {label}
    </LinkButton>
  );
  const buttonFor = (help: Help, isFirst: boolean) => {
    const look = isFirst ? "solid" : "line";
    switch (help) {
      case "connect":
        return (
          <LinkButton
            key={help}
            look={look}
            href={hrefOf("integrations", channelId)}
          >
            {toConnect(channelId, room)}
          </LinkButton>
        );
      case "text":
        return change("Change the text", look);
      case "file":
        return change("Choose another image, or none", look);
      case "again":
        return (
          <Button
            decides
            key={help}
            look={look}
            busy={isBusy}
            onClick={sendAgain}
          >
            Send it again
          </Button>
        );
      case "leave-out":
        return (
          <LeaveOut key={help} post={post} channelId={channelId} look={look} />
        );
    }
  };
  if (isOver) return <Over post={post} channelId={channelId} />;
  return (
    <>
      <Why>{delivery?.error ?? `${name} didn’t take it.`}</Why>
      <Do>{helps.map((help, index) => buttonFor(help, index === 0))}</Do>
    </>
  );
}

/** Gives up on one place. What points to it goes with it. */
export function LeaveOut({
  post,
  channelId,
  look = "line",
}: Row & { look?: "solid" | "line" | "quiet" }) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct(post);
  const followers = useFollowers({ post, channelId });
  const name = room.channelName(channelId);
  const names = joined(followers.map((one) => room.channelName(one.channelId)));
  return (
    <Button
      decides
      look={look}
      busy={isBusy}
      onClick={() =>
        void act(
          () => actions.skip(post.id, channelId, seenAtOf({ post, channelId })),
          {
            done: names
              ? `Left ${name} out of ${quoted(post)}, and ${names} with it.`
              : `Left ${name} out of ${quoted(post)}.`,
          },
        )
      }
    >
      {names ? `Leave ${name} out, with ${names}` : `Leave ${name} out`}
    </Button>
  );
}

/** There is no main post with a link, so nothing can point to it. */
export function NoLink({ post }: { post: PostDoc }) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct(post);
  const waiting = strandedPlaces(post.state, room, useMinute());
  const names = joined(waiting.map(room.channelName));
  async function leaveOut() {
    for (const channelId of waiting) {
      const seenAt = seenAtOf({ post, channelId });
      const answer = await act(() => actions.skip(post.id, channelId, seenAt));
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
        <Button
          decides
          look="solid"
          busy={isBusy}
          onClick={() => void leaveOut()}
        >
          Leave {waiting.length > 1 ? "them" : "it"} out
        </Button>
        <LinkButton href={hrefOf("post", post.id)}>Open the post</LinkButton>
      </Do>
    </>
  );
}
