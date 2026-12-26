/** One model each for text, images and videos. */
import { useCallback, useState } from "react";
import type { AiKind, AiModel, AiOffer } from "../../lib/newsroom.js";
import { useAnswer } from "../../lib/use-answer.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { Button } from "../../ui/index.js";
import { ModelPanel } from "./ModelPanel.js";
import { usd } from "./money.js";
import { useMayChange } from "./use-may.js";

const KINDS: readonly { kind: AiKind; name: string; per: string }[] = [
  { kind: "text", name: "Text", per: "a draft" },
  { kind: "image", name: "Images", per: "an image" },
  { kind: "video", name: "Videos", per: "a short video" },
];

/** `usually $0.035 an image`. */
export const priceOf = ({ usualUsd }: AiModel, per: string): string =>
  usualUsd === null
    ? "nobody has used it here, so its usual price isn’t known"
    : `usually ${usd(usualUsd)} ${per}`;

export const AiModels = () => (
  <ul className="border-b-[1.5px] border-mh-rule">
    {KINDS.map((one) => (
      <OneKind key={one.kind} {...one} />
    ))}
  </ul>
);

function OneKind({
  kind,
  name,
  per,
}: {
  kind: AiKind;
  name: string;
  per: string;
}) {
  const { actions } = useReady();
  const { publication } = useRoom();
  const mayChange = useMayChange();
  const ask = useCallback(() => actions.aiModels(kind), [actions, kind]);
  const [offer] = useAnswer(ask);
  const [isOpen, setOpen] = useState(false);
  const chosenId = publication[`${kind}Model`] ?? null;
  return (
    <li className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 border-t-[1.5px] border-mh-rule py-3.5 mh-phone:grid-cols-1! mh-phone:justify-items-start!">
      <h3 className="mh-hl text-mh-h-sm">{name}</h3>
      <div className="grid gap-1">
        {offer.status === "loading" && (
          <p role="status" className="text-mh-ink-soft">
            Loading the models
          </p>
        )}
        {offer.status === "failed" && (
          <div className="grid justify-items-start gap-2" role="alert">
            <p className="font-semibold text-mh-red">{offer.message}</p>
            <Button onClick={offer.retry}>Try again</Button>
          </div>
        )}
        {offer.status === "ready" && (
          <Current offer={offer.value} chosenId={chosenId} per={per} />
        )}
      </div>
      {mayChange && offer.status === "ready" && (
        <Button onClick={() => setOpen(true)}>
          Choose another
          <span className="sr-only"> for {name.toLowerCase()}</span>
        </Button>
      )}
      {isOpen && offer.status === "ready" && (
        <ModelPanel
          kind={kind}
          name={name}
          per={per}
          offer={offer.value}
          chosenId={chosenId}
          onClose={() => setOpen(false)}
        />
      )}
    </li>
  );
}

function Current({
  offer: { models, usualId },
  chosenId,
  per,
}: {
  offer: AiOffer;
  chosenId: string | null;
  per: string;
}) {
  const id = chosenId ?? usualId;
  const model = models.find((one) => one.id === id);
  if (!model) {
    return (
      <p className="font-semibold text-mh-red" role="alert">
        {id} isn’t offered any more, so this doesn’t work until{" "}
        {chosenId === null ? "somebody" : "an admin"} chooses another one.
      </p>
    );
  }
  return (
    <>
      <p>
        <b className="font-semibold">{model.name}</b>, {priceOf(model, per)}.
        {chosenId === null && " It is this Switchboard’s choice."}
      </p>
      <p className="max-w-[72ch] text-mh-sm text-mh-ink-soft">
        {model.privacy}
      </p>
    </>
  );
}
