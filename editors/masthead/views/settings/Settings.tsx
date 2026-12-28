/** How the publication works: its name and clock, its week, its people, its AI. */
import { hrefOf, type Place } from "../../lib/place.js";
import { adminsOf } from "../../lib/room.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { AiPart } from "./AiPart.js";
import { MembersPart } from "./MembersPart.js";
import { PresetsPart } from "./PresetsPart.js";
import { PublicationPart } from "./PublicationPart.js";
import { RulesPart } from "./RulesPart.js";
import { SlotsPart } from "./SlotsPart.js";
import { WebsitePart } from "./WebsitePart.js";
import { useMayChange } from "./use-may.js";
import { useParts } from "./use-parts.js";

const PARTS = [
  { id: "publication", name: "Publication", Component: PublicationPart },
  { id: "website", name: "Your own website", Component: WebsitePart },
  { id: "slots", name: "Slots", Component: SlotsPart },
  { id: "presets", name: "Presets", Component: PresetsPart },
  { id: "members", name: "Members", Component: MembersPart },
  { id: "rules", name: "Review rules", Component: RulesPart },
  { id: "ai", name: "AI", Component: AiPart },
] as const;
const IDS = PARTS.map(({ id }) => id);

export function Settings({ place: { id } }: { place: Place }) {
  const room = useRoom();
  const mayChange = useMayChange();
  const { nav, band, current, show } = useParts(IDS, id);
  return (
    <div className="px-(--mh-gutter) pt-6 pb-20">
      <h1 className="font-mh-head text-mh-h-xl leading-none">Settings</h1>
      {!mayChange && (
        <p className="mt-3 max-w-[70ch]">
          Everybody can read this, and only an admin can change it. Ask{" "}
          {adminsOf(room)}.
        </p>
      )}
      <nav
        ref={nav}
        aria-label="Parts of the settings"
        className="mh-partjumps"
        style={{ top: band }}
      >
        {PARTS.map((part) => (
          <a
            key={part.id}
            className="mh-chip mh-chip-plain"
            href={hrefOf("settings", part.id)}
            onClick={() => show(part.id)}
            aria-current={part.id === current ? "true" : undefined}
          >
            {part.name}
          </a>
        ))}
      </nav>
      {PARTS.map(({ id: part, Component }) => (
        <Component key={part} />
      ))}
    </div>
  );
}
