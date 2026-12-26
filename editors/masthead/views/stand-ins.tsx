/** In place of the screens that aren't built yet: what will be there. */
import type { ReactNode } from "react";
import { NOT_YET, NOT_YET_TEXT } from "../lib/not-yet.js";
import { ADDRESS_STAYS, addressOf, shortAddress } from "../lib/page-address.js";
import { hrefOf, type Place } from "../lib/place.js";
import { channelTrouble } from "../lib/places.js";
import { missedSlotOf, slotOf, standing, titleOf } from "../lib/standing.js";
import { capital } from "../lib/time.js";
import { useMinute, useReady, useRoom } from "../lib/use-newsroom.js";
import {
  ChannelMark,
  EmptyState,
  LinkButton,
  StatusMark,
} from "../ui/index.js";
import { PostTexts } from "./PostTexts.js";

export function Page({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="grid justify-items-start gap-6 px-(--mh-gutter) pt-6 pb-20">
      <h1 className="font-mh-head text-mh-h-xl leading-none">{title}</h1>
      {children}
    </div>
  );
}

const Soon = ({ children }: { children: ReactNode }) => (
  <EmptyState
    title="This screen comes next"
    action={
      <LinkButton look="solid" href={hrefOf("desk")}>
        Back to the desk
      </LinkButton>
    }
  >
    {children}
  </EmptyState>
);

export const Calendar = () => (
  <Page title="Calendar">
    <Soon>
      Week and month, with every slot as a place to drop a post on. Until then,
      you can move posts from the desk.
    </Soon>
  </Page>
);

export const Board = () => (
  <Page title="Board">
    <Soon>
      All posts in columns, from idea to published. You will drag a post to its
      next step, and the column says why if it can’t go there.
    </Soon>
  </Page>
);

export function NewPost({ place: { id } }: { place: Place }) {
  const { times } = useRoom();
  const now = useMinute();
  const at = id === null ? NaN : Date.parse(id);
  return (
    <Page title="Where does it go?">
      <Soon>
        You will choose the main place and its teasers first, then start blank,
        from a brief or with a draft.
        {!Number.isNaN(at) &&
          ` This one would go out ${times.whenAt(at, now)}.`}
      </Soon>
    </Page>
  );
}

export const Settings = () => (
  <Page title="Settings">
    <Soon>
      The publication’s name and style guide, its review rules, its weekly slots
      and its members. You will add people here by their address, not by sharing
      the drive in Connect.
    </Soon>
  </Page>
);

export function Integrations() {
  const { publication } = useReady();
  const room = useRoom();
  return (
    <Page title="Integrations">
      <Soon>
        Every place a post can go to, with a switch, a test and what it costs.
        This is what the publication has today.
      </Soon>
      <ul className="grid w-full max-w-160">
        {publication.state.channels.map(
          ({ id, name, moduleId, ...channel }) => {
            const trouble = channelTrouble(id, room);
            const address = addressOf(channel);
            const account = channel.accountLabel;
            return (
              <Line
                key={id}
                moduleId={moduleId}
                name={name}
                state={trouble ? "trouble" : "on"}
              >
                {trouble ??
                  (address
                    ? `Published by hand on ${shortAddress(address)}. ${ADDRESS_STAYS}`
                    : account
                      ? `Connected as ${account}`
                      : "On, built in")}
              </Line>
            );
          },
        )}
        {NOT_YET.map(({ moduleId, name }) => (
          <Line key={moduleId} moduleId={moduleId} name={name} state="off">
            {NOT_YET_TEXT}
          </Line>
        ))}
      </ul>
    </Page>
  );
}

const Line = ({
  moduleId,
  name,
  state,
  children,
}: {
  moduleId: string;
  name: string;
  state: "on" | "off" | "trouble";
  children: ReactNode;
}) => (
  <li className="flex items-center gap-3.5 border-t-[1.5px] border-mh-rule py-3">
    <ChannelMark moduleId={moduleId} state={state} size="l" />
    <span>
      <b className="block text-mh-lg leading-tight font-semibold">{name}</b>
      <span
        className={`text-mh-sm ${state === "trouble" ? "font-semibold text-mh-red" : "text-mh-ink-soft"}`}
      >
        {children}
      </span>
    </span>
  </li>
);

/** Read only until the composer comes. */
export function Post({ place: { id } }: { place: Place }) {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const post = posts.find((candidate) => candidate.id === id);
  if (!post) {
    return (
      <Page title="This post isn’t here">
        <EmptyState
          action={
            <LinkButton look="solid" href={hrefOf("desk")}>
              Back to the desk
            </LinkButton>
          }
        >
          It may belong to another publication, or the link is incomplete.
        </EmptyState>
      </Page>
    );
  }
  const at = slotOf(post.state);
  const { text, urgent } = standing(post.state, room);
  const isMissed = missedSlotOf(post.state, room.rules) !== null;
  return (
    <Page title={titleOf(post)}>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <StatusMark status={isMissed ? "MISSED" : post.state.status} />
        {urgent && <b className="font-semibold text-mh-red">{text}</b>}
        <span className="text-mh-ink-soft">
          {at === null ? "No slot" : capital(room.times.when(at, now))}
        </span>
      </p>
      <div className="w-full max-w-240">
        <PostTexts post={post} />
      </div>
      <Soon>
        Here you will write: one tab per place, a preview that follows your
        typing, and the review beside it.
      </Soon>
    </Page>
  );
}
