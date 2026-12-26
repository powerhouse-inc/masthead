/** A channel that works: whose account it is, who reads it, and a test. */
import { useEffect, useRef } from "react";
import type { IntegrationModule } from "../../../../integrations/types.js";
import type { Channel } from "../../lib/newsroom.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { Button } from "../../ui/index.js";
import { Trouble } from "./Trouble.js";
import type { Connecting } from "./use-connect.js";

const number = new Intl.NumberFormat("en");

export function Connected({
  module,
  channel,
  connecting: { check, reason, problem, isBusy, test },
  onOtherKeys,
}: {
  module: IntegrationModule;
  channel: Channel;
  connecting: Connecting;
  onOtherKeys: () => void;
}) {
  const { publication, times } = useRoom();
  const now = useMinute();
  const heading = useRef<HTMLHeadingElement>(null);
  // The channel is connected a moment before the answer to that is here.
  const isNew = useRef(isBusy || check !== null);
  const isLetter = module.category === "newsletter";
  // The form that had the focus is gone.
  useEffect(() => {
    const { activeElement } = document;
    const isLost =
      activeElement === document.body || activeElement?.tagName === "DIALOG";
    if (check !== null && isLost) heading.current?.focus();
  }, [check]);
  // The number belongs beside every newsletter, and only the service knows it.
  useEffect(() => {
    if (isLetter && !isNew.current) void test();
  }, [isLetter, test]);

  const twin = publication.channels.find(
    (other) =>
      other.id !== channel.id &&
      other.moduleId === channel.moduleId &&
      other.accountLabel !== null &&
      other.accountLabel === channel.accountLabel,
  );
  return (
    <div className="grid gap-3">
      <h3
        ref={heading}
        tabIndex={-1}
        className="mh-hl text-mh-h-md wrap-anywhere outline-none"
      >
        {channel.accountLabel
          ? `Connected as ${channel.accountLabel}`
          : "Connected"}
      </h3>
      {isLetter && <Readers check={check} isBusy={isBusy} />}
      <p role="status" className="empty:-mt-3">
        {check?.state === "CONNECTED" &&
          `${module.name} answered at ${times.clock(now)}. Everything works, and nothing was posted.`}
      </p>
      <Trouble text={reason ?? problem} />
      {twin && (
        <p className="mh-notes" data-look="red">
          “{twin.name}” posts to the same account, so a post for both would
          appear there twice.
        </p>
      )}
      <div className="flex flex-wrap items-start gap-2">
        <Button
          busy={isBusy}
          busyLabel={`Asking ${module.name}`}
          onClick={() => void test()}
        >
          Test it{module.testCost && ` (costs ${module.testCost})`}
        </Button>
        <Button look="quiet" onClick={onOtherKeys}>
          Use other keys
        </Button>
      </div>
    </div>
  );
}

function Readers({
  check,
  isBusy,
}: {
  check: Connecting["check"];
  isBusy: boolean;
}) {
  if (check === null) {
    return <p>{isBusy ? "Counting the readers." : null}</p>;
  }
  const { readers } = check;
  return (
    <p>
      {readers === null ? (
        "The number of readers isn’t known right now."
      ) : (
        <>
          <b className="font-mh-head text-mh-h-lg font-normal">
            {number.format(readers)}
          </b>{" "}
          {readers === 1 ? "person gets" : "people get"} every post as an email.
          It can’t be taken back.
        </>
      )}
    </p>
  );
}
