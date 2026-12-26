/** Every model on offer, with its price and whether it keeps what it gets. */
import {
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { AiKind, AiOffer } from "../../lib/newsroom.js";
import { settingBack } from "../../lib/setting-back.js";
import {
  useAct,
  useLatest,
  useReady,
  wordsOf,
} from "../../lib/use-newsroom.js";
import { Button, Field, Icon, SidePanel } from "../../ui/index.js";
import { priceOf } from "./AiModels.js";

/** There are hundreds for text. More than this nobody reads. */
const SHOWN = 40;

export function ModelPanel({
  kind,
  name,
  offer: { models, usualId },
  chosenId,
  onClose,
}: {
  kind: AiKind;
  name: string;
  offer: AiOffer;
  chosenId: string | null;
  onClose: () => void;
}) {
  const { actions } = useReady();
  const latest = useLatest();
  const { act, isBusy } = useAct();
  const [query, setQuery] = useState("");
  // Empty stands for the Switchboard's own choice.
  const [picked, setPicked] = useState(chosenId ?? "");
  const [error, setError] = useState<string | null>(null);
  const group = useId();
  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return models.filter((model) => {
      const text = `${model.name} ${model.id}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [models, query]);
  const usual = models.find(({ id }) => id === usualId)?.name ?? usualId;
  const isSame = picked === (chosenId ?? "");
  const pickedModel = models.find(({ id }) => id === (picked || usualId));
  const field = `${kind}Model` as const;

  function save(event: FormEvent) {
    event.preventDefault();
    if (isSame) return onClose();
    void act(() => actions.setAiSettings({ [field]: picked }), {
      done: `${name}: ${pickedModel?.name ?? picked} from now on.`,
      undo: settingBack({
        latest,
        isMine: (now) => (now[field] ?? "") === picked,
        stays: "Somebody has chosen another model since, so that one stays.",
        back: () => actions.setAiSettings({ [field]: chosenId ?? "" }),
      }),
      refused: (refusal) => setError(wordsOf(refusal)),
    }).then(({ ok }) => ok && onClose());
  }

  return (
    <SidePanel title={`Model for ${name.toLowerCase()}`} onClose={onClose}>
      <form className="grid gap-4" noValidate onSubmit={save}>
        {models.length > 8 && (
          <div className="mh-round">
            <div className="mh-search">
              <Field
                type="search"
                label="Search models"
                hideLabel
                placeholder="Search models"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <Icon name="find" />
            </div>
          </div>
        )}
        <fieldset>
          <legend className="sr-only">Model for {name.toLowerCase()}</legend>
          <Choice
            group={group}
            isOn={picked === ""}
            title="Whatever this Switchboard uses"
            onChoose={() => setPicked("")}
          >
            {usual} at the moment.
          </Choice>
          {found.slice(0, SHOWN).map((model) => (
            <Choice
              key={model.id}
              group={group}
              isOn={picked === model.id}
              title={model.name}
              onChoose={() => setPicked(model.id)}
            >
              {priceOf(model).replace(/^./, (first) => first.toUpperCase())}.{" "}
              {model.mayKeep ? (
                <b className="font-semibold text-mh-ink">
                  May keep what it gets for a while.
                </b>
              ) : (
                "Keeps nothing."
              )}
            </Choice>
          ))}
          {found.length === 0 && (
            <p className="border-t-[1.5px] border-mh-rule py-3">
              No model has “{query.trim()}” in its name.
            </p>
          )}
        </fieldset>
        {found.length > SHOWN && (
          <p className="text-mh-sm text-mh-ink-soft">
            {found.length - SHOWN} more. Search to see them.
          </p>
        )}
        {pickedModel && (
          <p className="mh-notes text-mh-sm" aria-live="polite">
            {pickedModel.privacy}
          </p>
        )}
        <p role="alert" className="font-semibold text-mh-red empty:-mt-4">
          {error}
        </p>
        <div className="sticky -bottom-10 flex flex-wrap gap-2 bg-mh-paper py-3">
          <Button look="solid" type="submit" busy={isBusy} busyLabel="Saving">
            {isSame ? "Keep it" : "Use this one"}
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </SidePanel>
  );
}

const Choice = ({
  group,
  isOn,
  title,
  onChoose,
  children,
}: {
  group: string;
  isOn: boolean;
  title: string;
  onChoose: () => void;
  children: ReactNode;
}) => (
  <label className="grid cursor-pointer grid-cols-[20px_minmax(0,1fr)] gap-x-3 border-t-[1.5px] border-mh-rule py-2.5">
    <input
      type="radio"
      name={group}
      className="mh-check"
      checked={isOn}
      onChange={onChoose}
    />
    <span className="min-w-0">
      <b className="font-semibold wrap-anywhere">{title}</b>
      <span className="block text-mh-sm text-mh-ink-soft">{children}</span>
    </span>
  </label>
);
