/** The place that gets the full post, or that there is none. */
import { hrefOf } from "../../lib/place.js";
import { mainOffers, type PlaceChoice } from "../../lib/picking.js";
import { aboutMain, awaitsLink } from "../../lib/picking-words.js";
import { stateFor } from "../../lib/blank-post.js";
import { channelTrouble, whyStuck } from "../../lib/places.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { Button, ChannelMark, Icon, Menu } from "../../ui/index.js";

const NONE = "none";

export function MainPlace({
  places,
  main,
  onChoose,
}: {
  places: readonly PlaceChoice[];
  main: PlaceChoice | undefined;
  /** Null for no main place. */
  onChoose: (channelId: string | null) => void;
}) {
  const room = useRoom();
  const offered = mainOffers(places, room);
  const trouble =
    main &&
    channelTrouble(main.channelId, room) &&
    whyStuck(stateFor(places), main.channelId, room);
  const items = [
    ...offered.map(({ channelId, but }) => ({
      key: channelId,
      label: room.channelName(channelId),
      hint: but ?? undefined,
      start: (
        <ChannelMark
          moduleId={room.channel(channelId)?.moduleId ?? channelId}
          size="s"
        />
      ),
      isChecked: channelId === main?.channelId,
      onSelect: () => onChoose(channelId),
    })),
    {
      key: NONE,
      label: "No main place",
      hint: "Short posts only, each on its own",
      start: undefined,
      isChecked: !main,
      onSelect: () => onChoose(null),
    },
  ];
  return (
    <div className="mh-main" data-none={!main || undefined}>
      {main ? (
        <ChannelMark
          moduleId={room.channel(main.channelId)?.moduleId ?? main.channelId}
        />
      ) : (
        <span className="mh-mark" aria-hidden="true">
          <Icon name="close" />
        </span>
      )}
      <div className="min-w-0">
        <h3 className="mh-hl">
          {main ? room.channelName(main.channelId) : "No main place"}
        </h3>
        <p className="mh-main-about">
          {trouble && (
            <a
              className="mh-main-trouble underline underline-offset-3"
              href={hrefOf("integrations", main.channelId)}
            >
              {trouble}
            </a>
          )}
          {trouble && " "}
          {main
            ? aboutMain(main.channelId, awaitsLink(places, room), room)
            : offered.length > 0
              ? "Short posts only. With a main place, they can link to it."
              : "Short posts only, each on its own."}
        </p>
      </div>
      {offered.length > 0 && (
        <Menu label="Main place" items={items} align="end">
          {(trigger) => (
            <Button
              {...trigger}
              data-focus="main"
              aria-label={main ? "Change the main place" : undefined}
            >
              {main ? "Change" : "Choose one"}
            </Button>
          )}
        </Menu>
      )}
    </div>
  );
}
