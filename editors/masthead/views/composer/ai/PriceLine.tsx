/** What it costs, what is left of the month, or which limit is in the way. */
import { limitSays, priceSays } from "../../../lib/ai-says.js";
import { useRoom } from "../../../lib/use-newsroom.js";
import type { Priced } from "./use-price.js";

export function PriceLine({
  priced: { price, why },
  hasNotes = false,
}: {
  priced: Priced;
  /** Where nobody is asked once more, with the notes. */
  hasNotes?: boolean;
}) {
  const room = useRoom();
  const limit = price && limitSays(price, room);
  return (
    <div className="grid gap-1" aria-live="polite">
      {why ? (
        <p className="font-semibold text-mh-red">{why.message}</p>
      ) : limit !== null ? (
        <p className="font-semibold text-mh-red">{limit}</p>
      ) : (
        <p>{price ? priceSays(price) : "Looking up the price"}</p>
      )}
      {(hasNotes ? (price?.notes ?? []) : []).map((note) => (
        <p key={note} className="text-mh-sm text-mh-ink-soft">
          {note}
        </p>
      ))}
    </div>
  );
}
