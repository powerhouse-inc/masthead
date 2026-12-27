/**
 * Whether the file at an address is there. An address by itself shows nothing
 * yet, and what nobody could see can't be approved: see `data-seen`.
 */
import { useMemo, useState } from "react";

export type Loaded = "loading" | "there" | "broken";

export function useLoaded(address: string | null | undefined): {
  state: Loaded;
  onLoad: () => void;
  onError: () => void;
} {
  const [known, setKnown] = useState<{ address: string; state: Loaded }>();
  const isKnown = known !== undefined && known.address === address;
  const state = address === null ? "broken" : isKnown ? known.state : "loading";
  return useMemo(() => {
    const now = (next: Loaded) => () => {
      if (address) setKnown({ address, state: next });
    };
    return { state, onLoad: now("there"), onError: now("broken") };
  }, [address, state]);
}
