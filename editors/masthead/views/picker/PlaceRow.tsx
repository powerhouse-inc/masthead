/** One place that follows the main one, or stands on its own. */
import { hrefOf } from "../../lib/place.js";
import {
  DELAYS,
  rolesFor,
  type PlaceChoice,
  type PlaceRole,
} from "../../lib/picking.js";
import { aboutPlace, delayLabel } from "../../lib/picking-words.js";
import { stateFor } from "../../lib/blank-post.js";
import { channelTrouble, whyStuck } from "../../lib/places.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { ChannelMark, Icon, IconButton, Menu } from "../../ui/index.js";

/** As what it goes there. */
const AS: Record<PlaceRole, string> = {
  MAIN: "Main place",
  TEASER: "Teaser",
  COPY: "Copy",
  POST: "On its own",
};
const MEANS: Record<PlaceRole, string> = {
  MAIN: "Gets the full post, and the others point to it",
  TEASER: "A short text that points to the main post",
  COPY: "The full post once more",
  POST: "A post of its own, without a link to the main one",
};

export function PlaceRow({
  place,
  places,
  isFresh,
  onRole,
  onDelay,
  onRemove,
}: {
  place: PlaceChoice;
  places: readonly PlaceChoice[];
  /** Added just now. */
  isFresh: boolean;
  onRole: (role: PlaceRole) => void;
  onDelay: (minutes: number) => void;
  onRemove: () => void;
}) {
  const room = useRoom();
  const { channelId, role, delayMinutes } = place;
  const name = room.channelName(channelId);
  const trouble =
    channelTrouble(channelId, room) &&
    whyStuck(stateFor(places), channelId, room);
  const delays = [...new Set([...DELAYS, delayMinutes])].sort((a, b) => a - b);
  return (
    <li
      className="mh-place"
      data-stuck={trouble !== null || undefined}
      data-fresh={isFresh || undefined}
    >
      <ChannelMark
        moduleId={room.channel(channelId)?.moduleId ?? channelId}
        state={trouble === null ? "off" : "trouble"}
      />
      <div className="min-w-0">
        <h4 className="leading-tight font-semibold wrap-anywhere">{name}</h4>
        <div className="text-mh-sm text-mh-ink-soft">
          <RoleMenu
            name={name}
            role={role}
            roles={rolesFor(channelId, places, room)}
            onChoose={onRole}
          />{" "}
          {trouble === null ? (
            aboutPlace(place, room)
          ) : (
            <a
              className="font-semibold text-mh-red underline underline-offset-3"
              href={hrefOf("integrations", channelId)}
            >
              {trouble}
            </a>
          )}
        </div>
      </div>
      <select
        className="mh-pick"
        aria-label={`When ${name} gets it`}
        data-focus={`delay ${channelId}`}
        value={delayMinutes}
        onChange={(event) => onDelay(Number(event.target.value))}
      >
        {delays.map((minutes) => (
          <option key={minutes} value={minutes}>
            {delayLabel(minutes, role)}
          </option>
        ))}
      </select>
      <IconButton icon="close" label={`Remove ${name}`} onClick={onRemove} />
    </li>
  );
}

function RoleMenu({
  name,
  role,
  roles,
  onChoose,
}: {
  name: string;
  role: PlaceRole;
  roles: readonly PlaceRole[];
  onChoose: (role: PlaceRole) => void;
}) {
  if (roles.length < 2) {
    return <b className="font-semibold text-mh-ink">{AS[role]}</b>;
  }
  return (
    <Menu
      label={`What ${name} gets`}
      items={roles.map((one) => ({
        key: one,
        label: AS[one],
        hint: MEANS[one],
        isChecked: one === role,
        onSelect: () => onChoose(one),
      }))}
    >
      {(trigger) => (
        <button
          {...trigger}
          type="button"
          className="mh-place-role"
          aria-label={`${AS[role]}. Change what ${name} gets`}
        >
          {AS[role]}
          <Icon name="down" />
        </button>
      )}
    </Menu>
  );
}
