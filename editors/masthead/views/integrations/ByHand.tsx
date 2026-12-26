/** A place where people publish by hand: its address, and how that goes. */
import { useState, type FormEvent } from "react";
import type { IntegrationModule } from "../../../../integrations/types.js";
import type { Channel } from "../../lib/newsroom.js";
import {
  ADDRESS_STAYS,
  addressOf,
  shortAddress,
} from "../../lib/page-address.js";
import { Button, Field } from "../../ui/index.js";
import { Prose } from "./Prose.js";
import type { Connecting } from "./use-connect.js";

const HowItGoes = ({ steps }: { steps: string[] }) => (
  <div className="grid gap-3">
    <h3 className="mh-hl text-mh-h-md">How it goes</h3>
    <p>At the slot, the post comes onto the desk with these steps:</p>
    <ol className="mh-steps">
      {steps.map((step) => (
        <li key={step}>
          <span>
            <Prose text={step} />
          </span>
        </li>
      ))}
    </ol>
  </div>
);

export function ByHand({
  module: { name, delivery },
  channel,
  mayChange,
  suggested,
  connecting: { channelFor, problem, isBusy },
}: {
  module: IntegrationModule;
  channel: Channel | undefined;
  mayChange: boolean;
  suggested: string | null;
  connecting: Connecting;
}) {
  const [address, setAddress] = useState("");
  const [title, setTitle] = useState(suggested ?? name);
  if (delivery.kind !== "handoff") return null;
  const { steps } = delivery;
  const own = channel && addressOf(channel);
  if (channel) {
    return (
      <>
        {own && (
          <div>
            <h3 className="mh-hl text-mh-h-md wrap-anywhere">
              <a
                className="underline-offset-3 hover:underline"
                href={own}
                target="_blank"
                rel="noreferrer"
              >
                {shortAddress(own)}
              </a>
            </h3>
            <p className="mt-1 text-mh-sm text-mh-ink-soft">{ADDRESS_STAYS}</p>
          </div>
        )}
        <HowItGoes steps={steps} />
      </>
    );
  }
  return (
    <>
      <HowItGoes steps={steps} />
      {mayChange && (
        <form
          className="grid gap-4"
          noValidate
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void channelFor(title, address);
          }}
        >
          {suggested !== null && (
            <Field
              label="Name in Masthead"
              hint="You have one of these already. Only your team sees the name."
              value={title}
              autoComplete="off"
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
          <Field
            label="Address of your page there"
            hint={`Links that people bring back are compared with it. ${ADDRESS_STAYS}`}
            type="url"
            inputMode="url"
            placeholder={delivery.ownPage?.example ?? "https://"}
            value={address}
            error={problem}
            autoComplete="off"
            onChange={(event) => setAddress(event.target.value)}
          />
          <div>
            <Button look="solid" type="submit" busy={isBusy}>
              Add {name}
            </Button>
          </div>
        </form>
      )}
    </>
  );
}
