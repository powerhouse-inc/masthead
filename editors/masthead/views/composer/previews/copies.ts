/** Masthead's copies of the images in a post, for its previews. */
import { createContext, useContext, useEffect, useState } from "react";
import type { PostDoc } from "../../../lib/newsroom.js";
import { useReady } from "../../../lib/use-newsroom.js";
import type { Copies } from "./images.js";

const NONE: Copies = { images: [], addresses: new Map() };
export const CopiesContext = createContext<Copies>(NONE);
export const useCopies = (): Copies => useContext(CopiesContext);

/** Loads each of them once it is there. */
export function useCopiesOf({ id, outside }: PostDoc): Copies {
  const { loadCopy } = useReady();
  const [addresses, setAddresses] = useState<ReadonlyMap<string, string>>(
    NONE.addresses,
  );
  useEffect(() => {
    let isWanted = true;
    for (const { url, state } of outside) {
      if (state !== "COPIED") continue;
      void loadCopy(id, url).then((answer) => {
        if (!isWanted || !answer.ok) return;
        setAddresses((all) => new Map([...all, [url, answer.value]]));
      });
    }
    return () => {
      isWanted = false;
    };
  }, [id, outside, loadCopy]);
  return { images: outside, addresses };
}
