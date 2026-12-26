/** About the open place: when it gets the post, as what, and taking it out. */
import type { Destination, PostDoc } from "../../lib/newsroom.js";
import { inSentence } from "../../lib/places.js";
import { delayText } from "../../lib/time.js";
import { useRoom } from "../../lib/use-newsroom.js";
import {
  Button,
  ChannelMark,
  IconButton,
  Menu,
  type MenuItem,
} from "../../ui/index.js";
import { useAskFirst } from "./AskFirst.js";
import type { Draft } from "./draft.js";
import {
  addable,
  addingMeans,
  DELAYS,
  placeSays,
  removingMeans,
  ROLE_HINTS,
  ROLE_NAMES,
  rolesOf,
  whyItStays,
} from "./placement.js";
import { usePlaces } from "./use-places.js";

export function PlaceLine({
  draft,
  post,
  place,
  mayEdit,
}: {
  draft: Draft;
  post: PostDoc;
  place: Destination;
  mayEdit: boolean;
}) {
  const room = useRoom();
  const { setRole, setDelay, remove, isBusy } = usePlaces(draft);
  const ask = useAskFirst();
  const { channelId, role, delayMinutes } = place;
  const name = room.channelName(channelId);
  const says = placeSays(post.state, place, room);
  if (!mayEdit) return <p className="text-mh-sm text-mh-ink-soft">{says}</p>;

  const delays = [...new Set([...DELAYS, delayMinutes])].sort((a, b) => a - b);
  const isLater = role === "TEASER" || role === "COPY";
  const main = post.state.destinations.find((one) => one.role === "MAIN");
  const stays = whyItStays(post.state, channelId, room);
  const roles: MenuItem[] = rolesOf(post.state, channelId, room).map(
    ({ role: other, why }) => ({
      key: other,
      label: ROLE_NAMES[other],
      hint: why ?? ROLE_HINTS[other],
      isChecked: other === role,
      isOff: why !== null,
      onSelect: () => {
        if (other !== role) ask(() => void setRole(channelId, other));
      },
    }),
  );
  const items: MenuItem[] = [
    ...(roles.length > 1 || roles.at(0)?.isChecked === false ? roles : []),
    {
      key: "out",
      label: `Take ${name} out`,
      hint: stays ?? removingMeans(post.state),
      isOff: stays !== null,
      onSelect: () => void remove(channelId),
    },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-mh-sm text-mh-ink-soft">
      {!isLater ? (
        <span>{says}</span>
      ) : (
        <label className="flex flex-wrap items-center gap-2">
          {ROLE_NAMES[role]}
          <select
            aria-label="How long after the main place"
            className="mh-pick"
            value={delayMinutes}
            onChange={({ target }) =>
              void setDelay(channelId, Number(target.value))
            }
          >
            {delays.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes === 0 ? "right after" : `${delayText(minutes)} after`}
              </option>
            ))}
          </select>
          {main ? inSentence(main.channelId, room) : "the main place"}
        </label>
      )}
      <Menu label={`About ${name}`} items={items} align="end">
        {(trigger) => (
          <Button {...trigger} look="quiet" busy={isBusy}>
            Change
          </Button>
        )}
      </Menu>
    </div>
  );
}

/** The plus at the end of the line. */
export function AddPlace({ draft, post }: { draft: Draft; post: PostDoc }) {
  const room = useRoom();
  const { add } = usePlaces(draft);
  const ask = useAskFirst();
  const offered = addable(post.state, room);
  const items = offered.map(
    ({ channelId, moduleId, name, choice, says }): MenuItem => ({
      key: channelId,
      label: name,
      hint: says,
      start: <ChannelMark moduleId={moduleId} size="s" />,
      isOff: choice === null,
      onSelect: () => {
        if (choice) ask(() => void add(choice));
      },
    }),
  );
  const means = addingMeans(post.state);
  const note =
    items.length === 0
      ? "The post goes everywhere already. An admin can connect more places in Integrations."
      : (means ?? "Where else should it go?");
  return (
    <Menu label="Add a place" items={items} note={note} align="end">
      {(trigger) => (
        <span className="ml-2.5 flex-none">
          {post.state.destinations.length === 0 ? (
            <Button {...trigger} icon="plus" look="quiet">
              Add a place
            </Button>
          ) : (
            <IconButton {...trigger} icon="plus" label="Add a place" />
          )}
        </span>
      )}
    </Menu>
  );
}
