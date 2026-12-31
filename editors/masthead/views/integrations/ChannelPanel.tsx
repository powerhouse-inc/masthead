/** Everything about one channel, or about a module that has none yet. */
import { useId, useState } from "react";
import type { IntegrationModule } from "../../../../integrations/types.js";
import { can } from "../../../../lib/roles.js";
import type { Channel } from "../../lib/newsroom.js";
import { nextThere, type NextThere } from "../../lib/next-there.js";
import { hrefOf } from "../../lib/place.js";
import { inSentence } from "../../lib/places.js";
import { adminsOf } from "../../lib/room.js";
import { titleOf } from "../../lib/standing.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { goTo } from "../../lib/use-place.js";
import { Button, ChannelMark, SidePanel } from "../../ui/index.js";
import { Facts, Notes } from "./About.js";
import { postCount } from "../Affected.js";
import { Broken, useReason } from "./Broken.js";
import { ByHand } from "./ByHand.js";
import { ChannelSwitch } from "./ChannelSwitch.js";
import { Connected } from "./Connected.js";
import { standOf } from "./gallery.js";
import { KeysForm } from "./KeysForm.js";
import { Manage } from "./Manage.js";
import { SignIn } from "./SignIn.js";
import { Trouble } from "./Trouble.js";
import { useConnect } from "./use-connect.js";
import { useForm } from "./use-form.js";

const close = () => goTo(hrefOf("integrations"));

/** `id` is a channel's, or a module's as long as that has none. */
export function ChannelPanel({
  id,
  isAnother,
  onMade,
}: {
  id: string;
  isAnother: boolean;
  /** A channel was made here, and the panel is about that one from now on. */
  onMade: (channelId: string) => void;
}) {
  const { publication, modules } = useReady();
  const { channels } = publication.state;
  const named = channels.find((one) => one.id === id);
  const moduleId = named?.moduleId ?? id;
  const module = modules.find((one) => one.id === moduleId);
  const known = isAnother
    ? undefined
    : (named ?? channels.find((one) => one.moduleId === moduleId));
  if (!module) return <Missing channel={known} />;
  return <Body module={module} known={known} onMade={onMade} />;
}

function Body({
  module,
  known,
  onMade,
}: {
  module: IntegrationModule;
  known: Channel | undefined;
  onMade: (channelId: string) => void;
}) {
  const { publication, workflowsMissing } = useReady();
  const room = useRoom();
  const mayChange = can(room.me.role, "manageChannels", false);
  const connecting = useConnect(module.id, known, onMade);
  const { channel } = connecting;
  const { kind } = module.delivery;
  // The number that it would have, if there is one already.
  const [suggested] = useState(() => {
    const same = publication.state.channels.filter(
      ({ moduleId }) => moduleId === module.id,
    );
    const isFirst = known !== undefined || same.length === 0;
    return isFirst ? null : `${module.name} ${same.length + 1}`;
  });
  const cell = { key: "", moduleId: module.id, module, channel, name: "" };
  return (
    <SidePanel
      title={channel?.name ?? suggested ?? module.name}
      start={
        <ChannelMark
          moduleId={module.id}
          state={standOf(cell, room).mark}
          size="l"
        />
      }
      onClose={close}
    >
      <div className="grid gap-5">
        <p>{module.summary}</p>
        {channel && <OnOff channel={channel} mayChange={mayChange} />}
        <Notes module={module} isKnown={channel !== undefined} />
        {kind === "handoff" && (
          <ByHand
            module={module}
            channel={channel}
            mayChange={mayChange}
            suggested={suggested}
            connecting={connecting}
          />
        )}
        {kind === "piece" &&
          mayChange &&
          (workflowsMissing === null ? (
            <Connecting
              module={module}
              connecting={connecting}
              suggested={suggested}
            />
          ) : (
            <Trouble text={workflowsMissing} />
          ))}
        {!mayChange && (
          <p>
            Only an admin can {channel ? "change this" : "connect it"}. Ask{" "}
            {adminsOf(room)}.
          </p>
        )}
        <Facts module={module} />
        {channel && kind !== "blog" && mayChange && (
          <Manage channel={channel} module={module} />
        )}
      </div>
    </SidePanel>
  );
}

function Connecting({
  module,
  connecting,
  suggested,
}: {
  module: IntegrationModule;
  connecting: ReturnType<typeof useConnect>;
  suggested: string | null;
}) {
  const loaded = useForm(module.id);
  useReason(connecting);
  const [wantsKeys, setWantsKeys] = useState(false);
  const { channel, check } = connecting;
  const state = channel?.connectionState ?? "DISCONNECTED";
  if (channel && state === "CONNECTED" && !wantsKeys) {
    return (
      <Connected
        module={module}
        channel={channel}
        connecting={connecting}
        onOtherKeys={() => setWantsKeys(true)}
      />
    );
  }
  if (loaded.status === "loading") {
    return (
      <p role="status" className="text-mh-ink-soft">
        Loading what it needs
      </p>
    );
  }
  if (loaded.status === "failed") {
    return (
      <div className="grid justify-items-start gap-3">
        <Trouble text={loaded.message} />
        <Button onClick={loaded.retry}>Try again</Button>
      </div>
    );
  }
  const form = loaded.value;
  const isBroken = state === "NEEDS_RECONNECT" && !wantsKeys;
  if (isBroken && form.signIn && !check?.needsKeys) {
    return (
      <SignIn
        serviceName={module.name}
        connecting={connecting}
        onKeys={() => setWantsKeys(true)}
      />
    );
  }
  // One element for all cases, so that nothing typed is lost between them.
  return (
    <div className="grid gap-4">
      {isBroken && <Broken serviceName={module.name} connecting={connecting} />}
      <KeysForm
        module={module}
        form={form}
        connecting={connecting}
        suggested={suggested}
        onDone={() => setWantsKeys(false)}
        onCancel={wantsKeys ? () => setWantsKeys(false) : undefined}
      />
    </div>
  );
}

/** Whether it is on, and what comes next there. */
function OnOff({
  channel,
  mayChange,
}: {
  channel: Channel;
  mayChange: boolean;
}) {
  const { posts, workflowsMissing } = useReady();
  const room = useRoom();
  const label = useId();
  const { planned, held } = nextThere(
    channel.id,
    posts,
    room,
    workflowsMissing === null,
  );
  return (
    <div className="flex items-start gap-4 border-y-[1.5px] border-mh-rule py-3">
      <div className="min-w-0 flex-1">
        <p id={label} className="font-semibold">
          {channel.enabled ? "On" : "Off"}
        </p>
        <p className="text-mh-sm wrap-anywhere">
          {planned.length + held.length === 0 &&
            `No planned post goes to ${inSentence(channel.id, room)}.`}
          <Coming posts={planned} says="Planned there:" />
          {planned.length > 0 && held.length > 0 && " "}
          <Coming
            posts={held}
            says={`${postCount(held.length)} ${held.length === 1 ? "waits" : "wait"} for it and can’t go there now:`}
          />
        </p>
      </div>
      <ChannelSwitch
        channel={channel}
        labelledBy={label}
        mayChange={mayChange}
      />
    </div>
  );
}

/** The first of them, with its time, and how many more. */
function Coming({
  posts,
  says,
}: {
  posts: NextThere["planned"];
  says: string;
}) {
  const { times } = useRoom();
  const now = useMinute();
  const first = posts.at(0);
  if (!first) return null;
  const rest = posts.length - 1;
  return (
    <>
      {says}{" "}
      <a className="mh-link" href={hrefOf("post", first.post.id)}>
        {titleOf(first.post)}
      </a>
      {first.at !== null && `, ${times.whenAt(first.at, now)}`}
      {rest > 0 && `, and ${rest} more`}.
    </>
  );
}

/** Its integration isn't part of this Masthead, or there is no such channel. */
function Missing({ channel }: { channel: Channel | undefined }) {
  const room = useRoom();
  return (
    <SidePanel
      title={channel?.name ?? "This channel isn’t here"}
      onClose={close}
    >
      <div className="grid gap-5">
        <p>
          {channel
            ? "Its integration isn’t part of this Masthead, so it gets nothing. You can remove it, or ask whoever looks after your workspace."
            : "Somebody may have removed it, or the link is incomplete."}
        </p>
        {channel && can(room.me.role, "manageChannels", false) ? (
          <Manage channel={channel} module={undefined} />
        ) : (
          <div>
            <Button look="solid" onClick={close}>
              See all integrations
            </Button>
          </div>
        )}
      </div>
    </SidePanel>
  );
}
