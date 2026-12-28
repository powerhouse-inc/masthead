/** One model each for text, images and videos. */
import { useCallback, useState, type ReactNode } from "react";
import type { AiKind, AiModel, AiOffer, AiUse } from "../../lib/newsroom.js";
import { joined } from "../../lib/time.js";
import { useAnswer } from "../../lib/use-answer.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { Button } from "../../ui/index.js";
import { ModelPanel } from "./ModelPanel.js";
import { atMost } from "../../lib/money.js";
import { useMayChange } from "./use-may.js";

const KINDS: readonly { kind: AiKind; name: string }[] = [
  { kind: "text", name: "Text" },
  { kind: "image", name: "Images" },
  { kind: "video", name: "Videos" },
];

/** `at most $0.06 for one image`. */
export const priceOf = ({ maxUsd, priceFor }: AiModel): string =>
  `at most ${atMost(maxUsd)} for ${priceFor}`;

export function AiModels() {
  const { ai } = useReady();
  const mayChange = useMayChange();
  const used = KINDS.flatMap(({ kind, name }) => {
    const use = ai.uses[kind];
    return use ? [{ kind, name, use }] : [];
  });
  return (
    <div className="grid gap-4">
      <ul className="border-b-[1.5px] border-mh-rule">
        {used.map(({ kind, name, use }) =>
          mayChange ? (
            <Choosable key={kind} kind={kind} name={name} use={use} />
          ) : (
            <Row key={kind} name={name}>
              <Used use={use} />
            </Row>
          ),
        )}
      </ul>
      <Privacy used={used} />
    </div>
  );
}

const Row = ({
  name,
  children,
  action,
}: {
  name: string;
  children: ReactNode;
  action?: ReactNode;
}) => (
  <li className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 border-t-[1.5px] border-mh-rule py-3.5 mh-phone:grid-cols-1! mh-phone:justify-items-start!">
    <h3 className="mh-hl text-mh-h-sm">{name}</h3>
    <div className="grid gap-1">{children}</div>
    {action}
  </li>
);

function Used({ use, price }: { use: AiUse; price?: string }) {
  if (use.problem !== null) {
    return <p className="font-semibold text-mh-red">{use.problem}</p>;
  }
  return (
    <>
      <p>
        <b className="font-semibold">{use.model}</b>
        {price}
      </p>
      <p className="text-mh-sm text-mh-ink-soft">
        {use.mayKeep ? "May keep what it gets for a while." : "Keeps nothing."}
      </p>
    </>
  );
}

/** For admins, with the price and all the others. */
function Choosable({
  kind,
  name,
  use,
}: {
  kind: AiKind;
  name: string;
  use: AiUse;
}) {
  const { actions } = useReady();
  const { publication } = useRoom();
  const ask = useCallback(() => actions.aiModels(kind), [actions, kind]);
  const [offer] = useAnswer(ask);
  const [isOpen, setOpen] = useState(false);
  const chosenId = publication[`${kind}Model`] ?? null;
  return (
    <Row
      name={name}
      action={
        offer.status === "ready" && (
          <Button onClick={() => setOpen(true)}>
            Choose another
            <span className="sr-only"> for {name.toLowerCase()}</span>
          </Button>
        )
      }
    >
      <Used
        use={use}
        price={
          offer.status === "ready"
            ? priceIn(offer.value, chosenId)
            : offer.status === "loading"
              ? ". Loading its price."
              : "."
        }
      />
      {offer.status === "failed" && (
        <div className="grid justify-items-start gap-2" role="alert">
          <p className="font-semibold text-mh-red">{offer.message}</p>
          <Button onClick={offer.retry}>Try again</Button>
        </div>
      )}
      {isOpen && offer.status === "ready" && (
        <ModelPanel
          kind={kind}
          name={name}
          offer={offer.value}
          chosenId={chosenId}
          onClose={() => setOpen(false)}
        />
      )}
    </Row>
  );
}

function priceIn({ models, usualId }: AiOffer, chosenId: string | null) {
  const model = models.find(({ id }) => id === (chosenId ?? usualId));
  if (!model) return ".";
  const whose = chosenId === null ? " It is this Switchboard’s choice." : "";
  return `, ${priceOf(model)}.${whose}`;
}

/** What the short words stand for, each sentence once. */
function Privacy({ used }: { used: { name: string; use: AiUse }[] }) {
  const sentences = [...new Set(used.map(({ use }) => use.privacy))].filter(
    Boolean,
  );
  if (sentences.length === 0) return null;
  return (
    <details className="mh-more max-w-160">
      <summary>What becomes of what the AI gets</summary>
      <div className="mt-2 grid gap-2 text-mh-sm">
        {sentences.map((sentence) => (
          <p key={sentence}>
            <b className="font-semibold">
              {joined(
                used
                  .filter(({ use }) => use.privacy === sentence)
                  .map(({ name }) => name),
              )}
              .
            </b>{" "}
            {sentence}
          </p>
        ))}
      </div>
    </details>
  );
}
