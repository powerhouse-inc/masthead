/** From the service's own page to the keys in here, step by step. */
import { useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import type { IntegrationModule } from "../../../../integrations/types.js";
import { nextThere, untilNewKeys } from "../../lib/next-there.js";
import type { Channel, ConnectForm } from "../../lib/newsroom.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { Button, Field } from "../../ui/index.js";
import { Affected } from "../Affected.js";
import { guideOf, linked } from "./guide.js";
import { KeyFields } from "./KeyFields.js";
import { useLeaving } from "./LeaveDialog.js";
import { Prose } from "./Prose.js";
import { Trouble } from "./Trouble.js";
import { missingIn, withoutSecrets, type Typed } from "./typed.js";
import type { Connecting } from "./use-connect.js";

interface KeysFormProps {
  module: IntegrationModule;
  form: ConnectForm;
  connecting: Connecting;
  /** What to call it, if there is another one already. */
  suggested: string | null;
  onDone: () => void;
  /** Given where there are keys already. */
  onCancel?: () => void;
}

export function KeysForm({
  module,
  form,
  connecting: { channel, connect, problem, isBusy },
  suggested,
  onDone,
  onCancel,
}: KeysFormProps) {
  const [typed, setTyped] = useState<Typed>({});
  const [errors, setErrors] = useState<Typed>({});
  const [name, setName] = useState(suggested ?? module.name);
  const asksName = suggested !== null && channel === undefined;
  const lacksAddress = form.signIn && form.callbackAddress === null;

  async function submit(element: HTMLFormElement) {
    const missing = {
      ...missingIn(form, typed),
      ...(asksName && name.trim() === "" ? { name: "Give it a name." } : {}),
    };
    flushSync(() => setErrors(missing));
    if (Object.keys(missing).length > 0) {
      element.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
      return;
    }
    const isFine = await connect(form, typed, name);
    if (!isFine) return;
    setTyped(withoutSecrets(form, typed));
    onDone();
  }

  return (
    <form
      className="grid gap-4"
      noValidate
      autoComplete="off"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void submit(event.currentTarget);
      }}
    >
      <HowTo module={module} form={form} />
      {asksName && (
        <Field
          label="Name in Masthead"
          hint={`You have one of these already. Only your team sees the name, such as “${module.name} for events”.`}
          value={name}
          error={errors.name}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      )}
      <KeyFields
        form={form}
        serviceName={module.name}
        typed={typed}
        errors={errors}
        onChange={(field, value) => {
          setTyped({ ...typed, [field]: value });
          setErrors({});
        }}
      />
      <p className="text-mh-sm text-mh-ink-soft">
        Keys go to your workspace only, which stores them encrypted. Nobody can
        read them again, you included.
      </p>
      {channel?.connectionState === "CONNECTED" && (
        <OldKeys channel={channel} serviceName={module.name} />
      )}
      <Trouble text={problem} />
      <div className="flex flex-wrap items-start gap-2">
        <Button
          look="solid"
          type="submit"
          busy={isBusy}
          busyLabel={`Asking ${module.name}`}
          why={
            lacksAddress
              ? `Masthead doesn’t know its own public address, so ${module.name} couldn’t send you back here. Whoever looks after your workspace has to set it first.`
              : null
          }
        >
          {form.signIn
            ? "Save and go on to sign in"
            : `Connect ${module.name}${channel ? " again" : ""}`}
        </Button>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

/** What new keys do to a channel that works. */
function OldKeys({
  channel: { id, enabled },
  serviceName,
}: {
  channel: Channel;
  serviceName: string;
}) {
  const { lines } = useLeaving(id, "rekey");
  const { posts, workflowsMissing } = useReady();
  const room = useRoom();
  const { held } = nextThere(id, posts, room, workflowsMissing === null);
  return (
    <div className="mh-notes" data-look="red">
      <p className="font-semibold">
        Count on the old keys being gone as soon as you press, even if the new
        ones turn out wrong. Nobody can bring them back.
      </p>
      <p>
        {untilNewKeys(serviceName, {
          lost: lines.length,
          held: held.length,
          isOn: enabled,
        })}
      </p>
      <Affected lines={lines} />
    </div>
  );
}

function HowTo({
  module: { setupUrl },
  form: { description },
}: {
  module: IntegrationModule;
  form: ConnectForm;
}) {
  const { intro, steps } = guideOf(description);
  const host = setupUrl && URL.parse(setupUrl)?.host.replace(/^www\./, "");
  // The step that leads to the right page has the link already.
  const isLinked = steps.some((step) => linked(step).some(({ href }) => href));
  return (
    <div className="grid gap-3">
      <h3 className="mh-hl text-mh-h-md">How to connect it</h3>
      {intro && (
        <p>
          <Prose text={intro} />
        </p>
      )}
      {steps.length > 0 && (
        <ol className="mh-steps">
          {steps.map((step) => (
            <li key={step}>
              <span>
                <Prose text={step} />
              </span>
            </li>
          ))}
        </ol>
      )}
      {host && !isLinked && (
        <p className="text-mh-sm">
          The page for it:{" "}
          <a
            className="mh-link"
            href={setupUrl}
            target="_blank"
            rel="noreferrer"
          >
            {host}
          </a>
        </p>
      )}
    </div>
  );
}
