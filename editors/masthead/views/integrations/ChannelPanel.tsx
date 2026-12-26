/** Everything about one channel, or about a module that has none yet. */
import { useId, useState } from "react";
import type { IntegrationModule } from "../../../../integrations/types.js";
import { can } from "../../../../lib/roles.js";
import type { Channel } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { inSentence } from "../../lib/places.js";
import { adminsOf } from "../../lib/room.js";
import { upcoming } from "../../lib/runsheet.js";
import { titleOf } from "../../lib/standing.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { goTo } from "../../lib/use-place.js";
import { Button, ChannelMark, SidePanel } from "../../ui/index.js";
import { Facts, Notes } from "./About.js";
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
}: {
  id: string;
  isAnother: boolean;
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
  return <Body module={module} known={known} />;
}

function Body({
  module,
  known,
}: {
  module: IntegrationModule;
  known: Channel | undefined;
}) {
  const { publication, workflowsMissing } = useReady();
  const room = useRoom();
  const mayChange = can(room.me.role, "manageChannels", false);
  const connecting = useConnect(module.id, known);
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
        {!channel && <Notes module={module} />}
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
        {channel && <Notes module={module} />}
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
  const [wantsKeys, setWantsKeys] = useState(false);
  const { channel } = connecting;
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
  if (form.signIn && state === "NEEDS_RECONNECT" && !wantsKeys) {
    return (
      <SignIn
        serviceName={module.name}
        connecting={connecting}
        onOtherKeys={() => setWantsKeys(true)}
      />
    );
  }
  return (
    <KeysForm
      module={module}
      form={form}
      connecting={connecting}
      suggested={suggested}
      onDone={() => setWantsKeys(false)}
      onCancel={wantsKeys ? () => setWantsKeys(false) : undefined}
    />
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
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const label = useId();
  const next = posts
    .flatMap((post) =>
      upcoming(post, room)
        .filter(({ channelId }) => channelId === channel.id)
        .map(({ at }) => ({ post, at })),
    )
    .sort((one, other) => (one.at ?? Infinity) - (other.at ?? Infinity));
  const first = next.at(0);
  const rest = next.length - 1;
  return (
    <div className="flex items-start gap-4 border-y-[1.5px] border-mh-rule py-3">
      <div className="min-w-0 flex-1">
        <p id={label} className="font-semibold">
          {channel.enabled ? "On" : "Off"}
        </p>
        <p className="text-mh-sm wrap-anywhere">
          {first === undefined ? (
            `No planned post goes to ${inSentence(channel.id, room)}.`
          ) : (
            <>
              Next there:{" "}
              <a className="mh-link" href={hrefOf("post", first.post.id)}>
                {titleOf(first.post)}
              </a>
              {first.at !== null && `, ${room.times.whenAt(first.at, now)}`}
              {rest > 0 && `, and ${rest} more`}.
            </>
          )}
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
            ? "Its integration isn’t part of this Masthead, so it gets nothing. You can remove it, or ask whoever runs this Switchboard."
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
