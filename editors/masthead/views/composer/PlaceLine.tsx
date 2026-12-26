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
  mainsFor,
  placeSays,
  removingMeans,
  ROLE_HINTS,
  ROLE_NAMES,
  rolesOf,
  whyItStays,
} from "./placement.js";
import { usePlaces } from "./use-places.js";

/** Beside the role, where no delay follows. */
const ROLE_SAYS: Record<Destination["role"], string> = {
  MAIN: "It gets the whole post.",
  POST: "It points to nothing.",
  TEASER: "",
  COPY: "",
};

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
  const { setRole, setMain, setDelay, remove, isBusy } = usePlaces(draft);
  const ask = useAskFirst();
  const { channelId, role, delayMinutes } = place;
  const name = room.channelName(channelId);
  /** Such as a teaser that has become the main place: its words stay. */
  const hasOwnText = role === "MAIN" && Boolean(place.text?.trim());
  const says = placeSays(post.state, place, room);
  if (!mayEdit) return <p className="text-mh-sm text-mh-ink-soft">{says}</p>;

  const delays = [...new Set([...DELAYS, delayMinutes])].sort((a, b) => a - b);
  const isLater = role === "TEASER" || role === "COPY";
  const main = post.state.destinations.find((one) => one.role === "MAIN");
  const stays = whyItStays(post.state, channelId, room);
  const mains = mainsFor(post.state, room);
  /** What becomes of the others if this one is the main place. */
  const asMain = mains.find((one) => one.channelId === channelId)?.says;
  const roles: MenuItem[] = rolesOf(post.state, channelId, room).map(
    ({ role: other, why }) => ({
      key: other,
      label: ROLE_NAMES[other],
      hint: why ?? ((other === "MAIN" && asMain) || ROLE_HINTS[other]),
      isChecked: other === role,
      isOff: why !== null,
      onSelect: () => {
        if (other === role) return;
        ask(
          () =>
            void (other === "MAIN" && main
              ? setMain(channelId)
              : setRole(channelId, other)),
        );
      },
    }),
  );
  const others =
    role === "MAIN"
      ? mains.map(({ channelId: other, why, says: means }): MenuItem => ({
          key: `main ${other}`,
          label: `${room.channelName(other)} as the main place`,
          hint: why ?? means,
          isOff: why !== null,
          onSelect: () => ask(() => void setMain(other)),
        }))
      : [];
  const items: MenuItem[] = [
    ...roles,
    ...others,
    {
      key: "out",
      label: `Take ${name} out`,
      hint: stays ?? removingMeans(post.state),
      isOff: stays !== null,
      onSelect: () => void remove(channelId),
    },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-mh-sm text-mh-ink-soft">
      <Menu label={`What ${name} is for`} items={items}>
        {(trigger) => (
          <button
            {...trigger}
            type="button"
            className="mh-pick"
            aria-busy={isBusy || undefined}
          >
            {ROLE_NAMES[role]}
          </button>
        )}
      </Menu>
      {!isLater ? (
        <span>
          {hasOwnText ? "It gets a text of its own." : ROLE_SAYS[role]}
          {role === "MAIN" &&
            room.moduleOf(channelId)?.delivery.kind === "handoff" &&
            " Somebody publishes it there by hand."}
        </span>
      ) : (
        <label className="flex flex-wrap items-center gap-2">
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
