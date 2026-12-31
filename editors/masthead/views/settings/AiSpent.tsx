/** The month's budget, what is gone of it, and videos that nobody has a bill of. */
import { useCallback, useState, type FormEvent } from "react";
import type { AiSpending, FailedVideo } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { titleOf } from "../../lib/standing.js";
import { useAnswer } from "../../lib/use-answer.js";
import { useEdits } from "../../lib/use-edits.js";
import {
  useAct,
  useMinute,
  useLatest,
  useReady,
  useRoom,
  wordsOf,
} from "../../lib/use-newsroom.js";
import { settingBack } from "../../lib/setting-back.js";
import { Button, Field } from "../../ui/index.js";
import { budgetIn, usd } from "../../lib/money.js";
import { Save } from "./Part.js";
import { useMayChange } from "./use-may.js";

export function AiSpent() {
  const { actions } = useReady();
  const { publication } = useRoom();
  const limitUsd = publication.monthlyBudgetUsd;
  const ask = useCallback(() => actions.aiSpending(), [actions]);
  const [spending, put] = useAnswer(ask);
  return (
    <div className="grid max-w-160 gap-4">
      <h3 className="mh-hl text-mh-h-md">This month</h3>
      {spending.status === "loading" && (
        <p role="status" className="text-mh-ink-soft">
          Adding it up
        </p>
      )}
      {spending.status === "failed" && (
        <div className="grid justify-items-start gap-2" role="alert">
          <p className="font-semibold text-mh-red">{spending.message}</p>
          <Button onClick={spending.retry}>Try again</Button>
        </div>
      )}
      {spending.status === "ready" && (
        // The limit of this moment, also right after somebody has changed it.
        <Spent spending={{ ...spending.value, limitUsd }} onCorrect={put} />
      )}
      <Budget
        limitUsd={limitUsd}
        usedUsd={spending.status === "ready" ? spending.value.usedUsd : null}
      />
    </div>
  );
}

function Spent({
  spending: {
    usedUsd,
    reservedUsd,
    limitUsd,
    serverLimitReached,
    failedVideos,
  },
  onCorrect,
}: {
  spending: AiSpending;
  onCorrect: (spending: AiSpending) => void;
}) {
  const { ai } = useReady();
  const left = Math.max(0, limitUsd - usedUsd - reservedUsd);
  const part = (amount: number) =>
    `${limitUsd > 0 ? Math.min(100, (100 * amount) / limitUsd) : 100}%`;
  return (
    <>
      <div className="grid gap-2">
        <p>
          <b className="font-mh-head text-mh-h-lg font-normal">
            {usd(usedUsd)}
          </b>{" "}
          of {usd(limitUsd)} is spent
          {reservedUsd > 0 &&
            `, and up to ${usd(reservedUsd)} more is on its way`}
          . {left > 0 ? `${usd(left)} is left.` : ""}
        </p>
        <div className="mh-meter" aria-hidden="true">
          <i style={{ width: part(usedUsd) }} />
          <i data-look="open" style={{ width: part(reservedUsd) }} />
        </div>
      </div>
      {left === 0 && (
        <p className="mh-notes" data-look="red">
          The budget is used up. Nothing new starts before next month, unless an
          admin raises it.
        </p>
      )}
      {serverLimitReached && ai.key === "SWITCHBOARD" && (
        <p className="mh-notes" data-look="red">
          Your workspace’s own budget for AI is used up for this month, for all
          its publications together. Whoever runs your workspace can raise it,
          or an admin saves a key of your own below.
        </p>
      )}
      {failedVideos.length > 0 && (
        <div className="grid gap-2">
          <h4 className="font-semibold">Failed videos</h4>
          <p className="text-mh-sm text-mh-ink-soft">
            Nobody says what they cost, so each counts at the most that it can
            have been. OpenRouter lists the real price under Activity.
          </p>
          <ul className="border-b-[1.5px] border-mh-rule">
            {failedVideos.map((video) => (
              <Failed key={video.id} video={video} onCorrect={onCorrect} />
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Failed({
  video: { id, postId, countedUsd, correctedUsd, createdAt },
  onCorrect,
}: {
  video: FailedVideo;
  onCorrect: (spending: AiSpending) => void;
}) {
  const { actions, posts } = useReady();
  const { times } = useRoom();
  const now = useMinute();
  const mayChange = useMayChange();
  const { act, isBusy } = useAct();
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const post = posts.find((one) => one.id === postId);

  function save(event: FormEvent) {
    event.preventDefault();
    const cost = budgetIn(typed ?? "");
    if (cost === null || cost > countedUsd) {
      setError(`Enter an amount from 0 to ${countedUsd.toFixed(2)}.`);
      return;
    }
    void act(() => actions.correctVideo(id, cost), {
      done: `It counts ${usd(cost)} now.`,
      refused: (refusal) => setError(wordsOf(refusal)),
    }).then((answer) => {
      if (!answer.ok) return;
      onCorrect(answer.value);
      setTyped(null);
    });
  }
  return (
    <li className="grid gap-2 border-t-[1.5px] border-mh-rule py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <p className="min-w-60 flex-1">
          {post ? (
            <a className="mh-link" href={hrefOf("post", postId)}>
              {titleOf(post)}
            </a>
          ) : (
            "A post that is gone"
          )}
          <span className="block text-mh-sm text-mh-ink-soft">
            {times.when(Date.parse(createdAt), now)}.{" "}
            {correctedUsd === null
              ? `It counts ${usd(countedUsd)}.`
              : `It counts ${usd(correctedUsd)}, as an admin said, instead of ${usd(countedUsd)}.`}
          </span>
        </p>
        {mayChange && typed === null && (
          <Button onClick={() => setTyped("")}>Correct it</Button>
        )}
      </div>
      {typed !== null && (
        <form
          className="flex flex-wrap items-end gap-2"
          noValidate
          onSubmit={save}
        >
          <div className="w-44">
            <Field
              label="What it cost, in dollars"
              inputMode="decimal"
              value={typed}
              error={error}
              autoFocus
              autoComplete="off"
              onChange={(event) => {
                setTyped(event.target.value);
                setError(null);
              }}
            />
          </div>
          <Button look="solid" type="submit" busy={isBusy}>
            Save
          </Button>
          <Button onClick={() => setTyped(null)}>Cancel</Button>
        </form>
      )}
    </li>
  );
}

function Budget({
  limitUsd,
  usedUsd,
}: {
  limitUsd: number;
  usedUsd: number | null;
}) {
  const { actions } = useReady();
  const mayChange = useMayChange();
  const latest = useLatest();
  const { act, isBusy } = useAct();
  const [error, setError] = useState<string | null>(null);
  const { value, isChanged, set, reset } = useEdits("budget", {
    limit: String(limitUsd),
  });
  const amount = budgetIn(value.limit);
  const isTooLow = amount !== null && usedUsd !== null && amount <= usedUsd;
  function save(event: FormEvent) {
    event.preventDefault();
    if (!isChanged || amount === null) return;
    void act(() => actions.setAiSettings({ monthlyBudgetUsd: amount }), {
      done: `The AI may spend ${usd(amount)} a month now.`,
      undo: settingBack({
        latest,
        isMine: (now) => now.monthlyBudgetUsd === amount,
        stays: "Somebody has set another budget since, so that one stays.",
        back: () => actions.setAiSettings({ monthlyBudgetUsd: limitUsd }),
      }),
      refused: (refusal) => setError(wordsOf(refusal)),
    }).then(({ ok }) => ok && reset());
  }
  return (
    <form className="grid gap-3" noValidate onSubmit={save}>
      <div className="max-w-60">
        <Field
          label="Budget for a month, in dollars"
          inputMode="decimal"
          hint="Before an image or a video, people see what it costs."
          value={value.limit}
          disabled={!mayChange || isBusy}
          error={
            error ??
            (amount === null
              ? "Enter an amount such as 20. With 0, nothing starts."
              : null)
          }
          autoComplete="off"
          onChange={(event) => {
            set({ limit: event.target.value });
            setError(null);
          }}
        />
      </div>
      {isChanged && isTooLow && (
        <p className="mh-notes" data-look="red">
          {usd(usedUsd)} is spent already, so nothing new would start before
          next month.
        </p>
      )}
      {mayChange && isChanged && (
        <Save
          isChanged
          isBusy={isBusy}
          why={amount === null ? "Enter an amount first." : null}
          onReset={() => {
            reset();
            setError(null);
          }}
        >
          Save the budget
        </Save>
      )}
    </form>
  );
}
