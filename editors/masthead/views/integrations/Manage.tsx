/** Its name, another one of the kind, and the two ways out. */
import { useState, type FormEvent } from "react";
import type { IntegrationModule } from "../../../../integrations/types.js";
import type { Channel } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { useAct, useReady, wordsOf } from "../../lib/use-newsroom.js";
import { goTo } from "../../lib/use-place.js";
import { Button, Field, LinkButton } from "../../ui/index.js";
import { LeaveDialog } from "./LeaveDialog.js";
import type { Leaving } from "./leaving.js";

export function Manage({
  channel,
  module,
}: {
  channel: Channel;
  module: IntegrationModule | undefined;
}) {
  const { workflowsMissing } = useReady();
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const isPiece = module?.delivery.kind === "piece";
  const hasKeys = isPiece && channel.connectionState !== "DISCONNECTED";
  // The server refuses it as well: it couldn't delete the keys.
  const isStuck = hasKeys && workflowsMissing !== null;
  return (
    <div className="grid gap-4">
      <Rename key={channel.name} channel={channel} />
      <div className="flex flex-wrap items-start gap-2">
        {module && (
          <LinkButton
            icon="plus"
            href={hrefOf("integrations", module.id, "another")}
          >
            Add another {module.name}
          </LinkButton>
        )}
        {hasKeys && (
          <Button disabled={isStuck} onClick={() => setLeaving("disconnect")}>
            Disconnect
          </Button>
        )}
        <Button disabled={isStuck} onClick={() => setLeaving("remove")}>
          Remove
        </Button>
      </div>
      {isStuck && (
        <p className="text-mh-sm text-mh-ink-soft">
          It can’t be disconnected or removed while workflows are off, because
          they hold its keys. You can switch it off.
        </p>
      )}
      {leaving && (
        <LeaveDialog
          channel={channel}
          leaving={leaving}
          onClose={() => setLeaving(null)}
          onDone={() => leaving === "remove" && goTo(hrefOf("integrations"))}
        />
      )}
    </div>
  );
}

function Rename({ channel: { id, name } }: { channel: Channel }) {
  const { actions } = useReady();
  const { act, isBusy } = useAct();
  const [typed, setTyped] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const isSame = typed.trim() === name;
  return (
    <form
      className="flex items-end gap-2"
      noValidate
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (isSame) return;
        void act(() => actions.renameChannel(id, typed), {
          refused: (refusal) => setError(wordsOf(refusal)),
        });
      }}
    >
      <Field
        label="Name in Masthead"
        value={typed}
        error={error}
        autoComplete="off"
        onChange={(event) => {
          setTyped(event.target.value);
          setError(null);
        }}
      />
      {!isSame && (
        <Button type="submit" busy={isBusy}>
          Rename
        </Button>
      )}
    </form>
  );
}
