/** Connecting a channel, from the first key to the account that was found. */
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Answering,
  Channel,
  ChannelCheck,
  ConnectForm,
} from "../../lib/newsroom.js";
import { openAway } from "../../lib/open-away.js";
import { useAct, useReady, wordsOf } from "../../lib/use-newsroom.js";
import { useToaster } from "../../ui/index.js";
import { keysOf, type Typed } from "./typed.js";

/** For whoever has closed the panel meanwhile: how it ended. */
export const endOf = (
  name: string,
  { account, problem, signIn }: ChannelCheck,
): string =>
  problem !== null
    ? `${name}: ${problem}`
    : signIn
      ? `${name} has its keys. Open it again to sign in there.`
      : `${name} is connected${account ? ` as ${account}` : ""}.`;

export function useConnect(
  moduleId: string,
  known: Channel | undefined,
  onMade: (channelId: string) => void,
) {
  const { actions, publication } = useReady();
  const { act, isBusy } = useAct();
  const { say } = useToaster();
  /** One that was made here. The panel stays open on it. */
  const [madeId, setMadeId] = useState<string | null>(null);
  const [check, setCheck] = useState<ChannelCheck | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Whether `problem` is what a test found, or came of what was typed. */
  const [isTest, setIsTest] = useState(false);
  const id = known?.id ?? madeId;
  const channel = publication.state.channels.find((one) => one.id === id);

  // A check can take half a minute, and nobody has to wait for it here.
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);

  /** Runs one step, and keeps what is wrong beside the form. */
  const step = useCallback(
    async <T>(task: () => Answering<T>): Promise<T | null> => {
      setProblem(null);
      const answer = await act(task, {
        refused(refusal) {
          const text = wordsOf(refusal);
          if (isOpen.current) setProblem(text);
          else say({ text, isRefusal: true });
        },
      });
      return answer.ok ? answer.value : null;
    },
    [act, say],
  );

  const keep = useCallback(
    (next: ChannelCheck | null, name: string) => {
      if (next === null) return;
      if (!isOpen.current) {
        say({ text: endOf(name, next), isRefusal: next.problem !== null });
        return;
      }
      setCheck(next);
      setProblem(next.problem);
    },
    [say],
  );

  /** Makes the channel if there is none, and only once. */
  const channelFor = useCallback(
    async (name: string, address?: string) => {
      if (id !== null) return id;
      const made = await step(() =>
        actions.addChannel(moduleId, name.trim(), address),
      );
      if (made !== null) {
        setMadeId(made);
        if (isOpen.current) onMade(made);
      }
      return made;
    },
    [id, step, actions, moduleId, onMade],
  );

  const name = channel?.name ?? "";
  return {
    channel,
    check,
    /** What a test says is wrong. It belongs on top. */
    reason: isTest ? problem : null,
    /** What was wrong with the last step. It belongs beside its button. */
    problem: isTest ? null : problem,
    isBusy,
    channelFor,

    /** Ends in whether the keys are good, or the person has to sign in next. */
    connect: async (form: ConnectForm, typed: Typed, newName: string) => {
      setIsTest(false);
      const channelId = await channelFor(newName);
      if (channelId === null) return false;
      const next = await step(() =>
        actions.connectChannel(channelId, keysOf(form, typed)),
      );
      keep(next, name || newName);
      return next !== null && next.problem === null;
    },

    test: useCallback(async () => {
      setIsTest(true);
      if (id !== null) keep(await step(() => actions.testChannel(id)), name);
    }, [id, keep, step, actions, name]),

    /** Opens the service's own page. */
    signIn: async () => {
      setIsTest(false);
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
