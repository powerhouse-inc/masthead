/** What an order would cost, looked up anew whenever the order changes. */
import { useEffect, useRef, useState } from "react";
import type {
  AiChoices,
  AiPrice,
  Answering,
  Refusal,
} from "../../../lib/newsroom.js";
import { useReady } from "../../../lib/use-newsroom.js";

/** Somebody may still be choosing. */
const PAUSE = 250;

export interface Priced {
  /** Null while it is looked up. */
  price: AiPrice | null;
  why: Refusal | null;
}
const NOTHING: Priced = { price: null, why: null };

/** `name` is another one for each order. Null asks nobody. */
export function usePrice(
  name: string | null,
  ask: () => Answering<AiPrice>,
): Priced {
  const [found, setFound] = useState<Priced & { name: string | null }>({
    ...{ ...NOTHING, name: null },
  });
  /** A new one each time, for what `name` stands for. */
  const latest = useRef(ask);
  useEffect(() => {
    latest.current = ask;
  });
  useEffect(() => {
    if (name === null) return;
    let isWanted = true;
    const timer = setTimeout(() => {
      void latest.current().then((answer) => {
        if (!isWanted) return;
        const price = answer.ok ? answer.value : null;
        setFound({ name, price, why: answer.ok ? null : answer.error });
      });
    }, PAUSE);
    return () => {
      isWanted = false;
      clearTimeout(timer);
    };
  }, [name]);
  // Never the price of another order.
  return found.name === name ? found : NOTHING;
}

/**
 * What the models can be asked for. Whoever opens this part has started to do
 * something with the AI, so the service may be asked for its lists.
 */
export function useChoices(isOff: boolean): {
  choices: AiChoices | null;
  why: Refusal | null;
} {
  const { actions } = useReady();
  const [found, setFound] = useState<{
    choices: AiChoices | null;
    why: Refusal | null;
  }>({ choices: null, why: null });
  useEffect(() => {
    if (isOff) return;
    let isWanted = true;
    void actions.aiChoices().then((answer) => {
      if (!isWanted) return;
      if (answer.ok) setFound({ choices: answer.value, why: null });
      else setFound({ choices: null, why: answer.error });
    });
    return () => {
      isWanted = false;
    };
  }, [actions, isOff]);
  return found;
}
