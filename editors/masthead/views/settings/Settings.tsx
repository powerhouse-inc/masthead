/** How the publication works: its name and clock, its week, its people, its AI. */
import { useEffect } from "react";
import { hrefOf, type Place } from "../../lib/place.js";
import { adminsOf } from "../../lib/room.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { isCalm } from "../../lib/use-place.js";
import { AiPart } from "./AiPart.js";
import { MembersPart } from "./MembersPart.js";
import { PresetsPart } from "./PresetsPart.js";
import { PublicationPart } from "./PublicationPart.js";
import { RulesPart } from "./RulesPart.js";
import { SlotsPart } from "./SlotsPart.js";
import { useMayChange } from "./use-may.js";

const PARTS = [
  { id: "publication", name: "Publication", Component: PublicationPart },
  { id: "slots", name: "Slots", Component: SlotsPart },
  { id: "presets", name: "Presets", Component: PresetsPart },
  { id: "members", name: "Members", Component: MembersPart },
  { id: "rules", name: "Review rules", Component: RulesPart },
  { id: "ai", name: "AI", Component: AiPart },
] as const;

/**
 * Brings a part up to below the band. `scrollIntoView` would push along whatever
 * else can be scrolled, such as the app itself in its frame.
 */
function show(id: string | null) {
  const part = document.getElementById(`part-${id}`);
  const scroller = part?.closest(".mh-scroll");
  if (!part || !scroller) return;
  const band = scroller.querySelector(".mh-top")?.clientHeight ?? 0;
  const away =
    part.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  scroller.scrollTo({
    top: scroller.scrollTop + away - band,
    behavior: isCalm() ? "auto" : "smooth",
  });
  document.getElementById(`${id}-title`)?.focus({ preventScroll: true });
}

export function Settings({ place: { id } }: { place: Place }) {
  const room = useRoom();
  const mayChange = useMayChange();
  // `#/settings/members` leads to that part, and a link there works, too.
  useEffect(() => {
    if (PARTS.some((part) => part.id === id)) show(id);
  }, [id]);
  return (
    <div className="px-(--mh-gutter) pt-6 pb-20">
      <header className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        <h1 className="font-mh-head text-mh-h-xl leading-none">Settings</h1>
        <nav aria-label="Parts of the settings" className="mh-jump">
          {PARTS.map((part) => (
            <a
              key={part.id}
              className="mh-chip mh-chip-plain"
              href={hrefOf("settings", part.id)}
              onClick={() => show(part.id)}
              aria-current={part.id === id ? "true" : undefined}
            >
              {part.name}
            </a>
          ))}
        </nav>
      </header>
      {!mayChange && (
        <p className="mb-5 max-w-[70ch]">
          Everybody can read this, and only an admin can change it. Ask{" "}
          {adminsOf(room)}.
        </p>
      )}
      {PARTS.map(({ id: part, Component }) => (
        <Component key={part} />
      ))}
    </div>
  );
}
