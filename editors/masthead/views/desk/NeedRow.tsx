/** One thing that needs a person, and what they can do about it right here. */
import type { Need } from "../../lib/needs.js";
import { hrefOf } from "../../lib/place.js";
import { channelTrouble, titleOf } from "../../lib/standing.js";
import { capital, span } from "../../lib/time.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { Button, LinkButton } from "../../ui/index.js";
import { Failed, HandOff, NoLink, Unclear } from "./DeliveryRows.js";
import { Changes, Missed, Review } from "./PostRows.js";
import { ReviewHere } from "./ReviewHere.js";
import { Do, Frame, Why } from "./Row.js";

type NeedOf<K extends Need["kind"]> = Extract<Need, { kind: K }>;

export function NeedRow({ need }: { need: Need }) {
  const room = useRoom();
  const now = useMinute();
  const { times } = room;
  if (need.kind === "alone") {
    return (
      <Frame
        when="Alone"
        about="for now"
        title="Nobody can approve your posts"
        href={hrefOf("settings", "members")}
      >
        <Alone />
      </Frame>
    );
  }
  const { post, kind, at } = need;
  const about = {
    title: titleOf(post),
    href: hrefOf("post", post.id, "channelId" in need ? need.channelId : null),
  };
  const ago = { when: span(now - (at ?? now)), about: "ago", isLate: true };
  const onDay =
    at === null
      ? { when: "No slot", about: "yet" }
      : {
          when: capital(times.dayName(at, now)),
          about: `at ${times.clock(at)}`,
          isLate: true,
        };
  const until =
    at === null
      ? { when: "No slot", about: "yet" }
      : { when: span(at - now), about: "until its slot" };

  switch (kind) {
    case "unclear":
      return (
        <Frame {...ago} {...about}>
          <Unclear post={post} channelId={need.channelId} />
        </Frame>
      );
    case "failed":
      return (
        <Frame {...ago} {...about}>
          <Failed post={post} channelId={need.channelId} />
        </Frame>
      );
    case "handoff":
      return (
        <Frame {...onDay} {...about}>
          <HandOff post={post} channelId={need.channelId} />
        </Frame>
      );
    case "no-link":
      return (
        <Frame {...ago} {...about}>
          <NoLink post={post} />
        </Frame>
      );
    case "review-place":
      return (
        <Frame {...ago} {...about}>
          <Why>
            {room.channelName(need.channelId)} had refused its text, and it was
            changed. It goes there once you approve the new one.
          </Why>
          <ReviewHere post={post} channelId={need.channelId} />
        </Frame>
      );
    case "review":
      return (
        <Frame {...until} {...about}>
          <Review post={post} at={at} />
        </Frame>
      );
    case "changes":
      return (
        <Frame {...until} {...about}>
          <Changes post={post} />
        </Frame>
      );
    case "unfinished":
      return (
        <Frame {...until} {...about}>
          <Why>
            It isn’t finished. If nobody has approved it by then, it stays here.
          </Why>
          <Do>
            <LinkButton look="solid" href={about.href}>
              Go on writing
            </LinkButton>
          </Do>
        </Frame>
      );
    case "missed":
      return (
        <Frame {...onDay} {...about}>
          <Missed post={post} />
        </Frame>
      );
    case "reconnect":
      return <Reconnect need={need} />;
  }
}

function Reconnect({ need }: { need: NeedOf<"reconnect"> }) {
  const room = useRoom();
  const now = useMinute();
  const { post, channelId, at } = need;
  const name = room.channelName(channelId);
  const channel = room.channel(channelId);
  const place = post.state.destinations.find(
    (candidate) => candidate.channelId === channelId,
  );
  const what = place?.role === "TEASER" ? "teaser" : "text";
  const title = !channel?.enabled
    ? `${name} is switched off`
    : channel.connectionState === "NEEDS_RECONNECT"
      ? `${name} needs a new sign-in`
      : `${name} isn’t connected`;
  return (
    <Frame
      when={span(at - now)}
      about="until it is needed"
      title={title}
      href={hrefOf("integrations", channelId)}
    >
      <Why>
        “{titleOf(post)}” has a {what} for it {room.times.whenAt(at, now)}.{" "}
        {channel?.connectionState === "NEEDS_RECONNECT"
          ? "Without the sign-in"
          : "Until then"}
        , that {what} stays here.
      </Why>
      <Do>
        <LinkButton look="solid" href={hrefOf("integrations", channelId)}>
          {channel?.enabled
            ? channelTrouble(channelId, room)
            : `Switch ${name} on`}
        </LinkButton>
      </Do>
    </Frame>
  );
}

function Alone() {
  const { actions, rules } = useReady();
  const { act, isBusy } = useAct();
  const allow = (allowSelfApproval: boolean) =>
    actions.setReviewRules({
      requiredApprovals: rules.requiredApprovals,
      allowSelfApproval,
    });
  return (
    <>
      <Why>
        You are the only member, and nobody approves their own words. Allow
        yourself to, or add somebody who reads along.
      </Why>
      <Do>
        <Button
          look="solid"
          busy={isBusy}
          onClick={() =>
            void act(() => allow(true), {
              done: "You can approve your own posts now.",
              undo: () => allow(false),
            })
          }
        >
          Let me approve my own posts
        </Button>
        <LinkButton href={hrefOf("settings", "members")}>
          Add a member
        </LinkButton>
      </Do>
    </>
  );
}
