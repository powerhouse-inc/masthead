/** One thing that needs a person, and what they can do about it right here. */
import { can } from "../../../../lib/roles.js";
import type { Need } from "../../lib/needs.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { adminsOf, type Room } from "../../lib/room.js";
import { channelTrouble, whyRefused, whyUnfit } from "../../lib/places.js";
import { titleOf } from "../../lib/standing.js";
import { capital, span } from "../../lib/time.js";
import {
  useAct,
  useMinute,
  useLatest,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { RULES_STAY, rulesBack, settingBack } from "../../lib/setting-back.js";
import { noWay, waitsFor } from "../../lib/waiting.js";
import { restWords } from "../../shell/live.js";
import { Button, LinkButton } from "../../ui/index.js";
import { Failed, NoLink, Unclear } from "./DeliveryRows.js";
import { HandOff } from "./HandOff.js";
import { Changes, Missed, Reapprove, Review } from "./PostRows.js";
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
      : at <= now
        ? { when: span(now - at), about: "after its slot", isLate: true }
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
            changed. {newTextWaits(post, need.channelId, room)}
          </Why>
          <ReviewHere post={post} channelId={need.channelId} />
        </Frame>
      );
    case "review":
      return (
        <Frame {...until} {...about}>
          <Review post={post} />
        </Frame>
      );
    case "unfit":
      return (
        <Frame
          {...(post.state.status === "PUBLISHING"
            ? untilNeeded(at, now)
            : until)}
          {...about}
        >
          <Unfit post={post} channelId={need.channelId} />
        </Frame>
      );
    case "no-way":
      return (
        <Frame {...(need.channelId === undefined ? until : ago)} {...about}>
          <NoWay need={need} />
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
    case "reapprove":
      return (
        <Frame {...until} {...about}>
          <Reapprove post={post} />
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

/** Whom the changed text for a place waits for, or why nobody is enough. */
function newTextWaits(post: PostDoc, channelId: string, room: Room) {
  const who = waitsFor(post.state, room, channelId);
  return who === null
    ? noWay(post.state, room, channelId)
    : `The new one waits for ${who}.`;
}

/** How long until a place gets something, or since when it should have. */
const untilNeeded = (at: number | null, now: number) =>
  at === null
    ? { when: "Soon", about: "once the link is here" }
    : {
        when: span(at - now),
        about: at <= now ? "after its time" : "until it is needed",
        isLate: at <= now,
      };

/** An approved text that can't go out, for whoever can go on with it. */
function Unfit({
  post,
  channelId,
}: {
  post: PostDoc;
  channelId: string | null;
}) {
  const room = useRoom();
  const isLocked = post.state.status === "PUBLISHING";
  const rest = isLocked
    ? channelId !== null && restWords(post.state, channelId, room)
    : "It is approved, and it stays here.";
  return (
    <>
      <Why>
        {rest && `${rest} `}
        {channelId === null
          ? whyRefused(post.state, room)
          : whyUnfit(post.state, channelId, room)}
        {!isLocked && " After the change it has to be approved again."}
      </Why>
      <Do>
        <LinkButton look="solid" href={hrefOf("post", post.id, channelId)}>
          Open the post
        </LinkButton>
      </Do>
    </>
  );
}

function NoWay({ need: { post, channelId } }: { need: NeedOf<"no-way"> }) {
  const room = useRoom();
  const mayFix = can(room.me.role, "manageMembers", false);
  return (
    <>
      <Why>
        {channelId !== undefined &&
          `The text for ${room.channelName(channelId)} was changed, and the new one has to be approved. `}
        {noWay(post.state, room, channelId)}
        {!mayFix && ` Ask ${adminsOf(room)}.`}
      </Why>
      <Do>
        {mayFix && (
          <LinkButton look="solid" href={hrefOf("settings", "members")}>
            Open the settings
          </LinkButton>
        )}
        <LinkButton href={hrefOf("post", post.id, channelId ?? null)}>
          Open the post
        </LinkButton>
      </Do>
    </>
  );
}

function Reconnect({ need }: { need: NeedOf<"reconnect"> }) {
  const room = useRoom();
  const now = useMinute();
  const { post, channelId, at } = need;
  const name = room.channelName(channelId);
  const channel = room.channel(channelId);
  const module = room.moduleOf(channelId);
  const hasModule = module !== undefined;
  const hasSignIn = module?.signIn === true;
  const place = post.state.destinations.find(
    (candidate) => candidate.channelId === channelId,
  );
  const what = place?.role === "TEASER" ? "teaser" : "text";
  const mayFix = can(room.me.role, "manageChannels", false);
  const title = !channel
    ? "A place is gone"
    : !hasModule
      ? `${name} isn’t available`
      : !channel.enabled
        ? `${name} is switched off`
        : channel.connectionState === "NEEDS_RECONNECT"
          ? hasSignIn
            ? `${name} needs a new sign-in`
            : `${name} has to be connected again`
          : `${name} isn’t connected`;
  return (
    <Frame
      {...untilNeeded(at, now)}
      title={title}
      href={hrefOf("integrations", channelId)}
    >
      <Why>
        “{titleOf(post)}” has a {what} for it
        {at !== null && ` ${room.times.whenAt(at, now)}`}.{" "}
        {hasModule
          ? hasSignIn && channel?.connectionState === "NEEDS_RECONNECT"
            ? "Without the sign-in"
            : "Until then"
          : "Without its integration"}
        , that {what} stays here.
        {!mayFix && ` Ask an admin to see to it: ${adminsOf(room)}.`}
      </Why>
      {mayFix && (
        <Do>
          <LinkButton look="solid" href={hrefOf("integrations", channelId)}>
            {channel?.enabled && hasModule
              ? channelTrouble(channelId, room)
              : channel && hasModule
                ? `Switch ${name} on`
                : "Open integrations"}
          </LinkButton>
        </Do>
      )}
    </Frame>
  );
}

function Alone() {
  const { actions } = useReady();
  const { publication } = useRoom();
  const latest = useLatest();
  const { act, isBusy } = useAct();
  const { requiredApprovals } = publication;
  const was = { requiredApprovals, allowSelfApproval: false };
  const made = { requiredApprovals, allowSelfApproval: true };
  const back = rulesBack(was, made);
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
            void act(() => actions.setReviewRules(made), {
              done: "You can approve your own posts now.",
              undo: settingBack({
                latest,
                isMine: (now) => back(now) !== null,
                stays: RULES_STAY,
                back: (now) => actions.setReviewRules(back(now)!),
              }),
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
