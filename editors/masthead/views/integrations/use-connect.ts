/** Connecting a channel, from the first key to the account that was found. */
import { useCallback, useState } from "react";
import type {
  Answering,
  Channel,
  ChannelCheck,
  ConnectForm,
} from "../../lib/newsroom.js";
import { openAway } from "../../lib/open-away.js";
import { useAct, useReady, wordsOf } from "../../lib/use-newsroom.js";
import { keysOf, type Typed } from "./typed.js";

export function useConnect(moduleId: string, known: Channel | undefined) {
  const { actions, publication } = useReady();
  const { act, isBusy } = useAct();
  /** One that was made here. The panel stays open on it. */
  const [madeId, setMadeId] = useState<string | null>(null);
  const [check, setCheck] = useState<ChannelCheck | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const id = known?.id ?? madeId;
  const channel = publication.state.channels.find((one) => one.id === id);

  /** Runs one step, and keeps what is wrong beside the form. */
  const step = useCallback(
    async <T>(task: () => Answering<T>): Promise<T | null> => {
      setProblem(null);
      const answer = await act(task, {
        refused: (refusal) => setProblem(wordsOf(refusal)),
      });
      return answer.ok ? answer.value : null;
    },
    [act],
  );

  const keep = useCallback((next: ChannelCheck | null) => {
    if (next === null) return;
    setCheck(next);
    setProblem(next.problem);
  }, []);

  /** Makes the channel if there is none, and only once. */
  const channelFor = useCallback(
    async (name: string, address?: string) => {
      if (id !== null) return id;
      const made = await step(() =>
        actions.addChannel(moduleId, name.trim(), address),
      );
      if (made !== null) setMadeId(made);
      return made;
    },
    [id, step, actions, moduleId],
  );

  return {
    channel,
    check,
    problem,
    isBusy,
    channelFor,

    /** Ends in whether the keys are good, or the person has to sign in next. */
    connect: async (form: ConnectForm, typed: Typed, name: string) => {
      const channelId = await channelFor(name);
      if (channelId === null) return false;
      const next = await step(() =>
        actions.connectChannel(channelId, keysOf(form, typed)),
      );
      keep(next);
      return next !== null && next.problem === null;
    },

    test: useCallback(async () => {
      if (id !== null) keep(await step(() => actions.testChannel(id)));
    }, [id, keep, step, actions]),

    /** Opens the service's own page. */
    signIn: async () => {
      if (id === null) return false;
      const end = await openAway(async () => {
        const next = await step(() => actions.signInToChannel(id));
        return next?.address ?? null;
      });
      if (end === "blocked") {
        setProblem(
          "Your browser didn’t open the page. Allow pop-ups for this site, and press again.",
        );
      }
      return end === "opened";
    },
  };
}

export type Connecting = ReturnType<typeof useConnect>;
