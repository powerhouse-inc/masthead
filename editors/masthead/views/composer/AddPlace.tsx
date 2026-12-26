/** The plus at the end of the line: New post's own choice of places. */
import { useEffect, useRef, useState } from "react";
import { isNowhere } from "../../lib/focus.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { mainIn, mainOffers, offers } from "../../lib/picking.js";
import { inSentence } from "../../lib/places.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { Button, Chip, Dialog, IconButton } from "../../ui/index.js";
import { NotReady } from "../picker/NotReady.js";
import { useAskFirst } from "./AskFirst.js";
import type { Draft } from "./draft.js";
import { addingMeans, choicesOf } from "./placement.js";
import { usePlaces } from "./use-places.js";

export function AddPlace({ draft, post }: { draft: Draft; post: PostDoc }) {
  const [isOpen, setOpen] = useState(false);
  const isEmpty = post.state.destinations.length === 0;
  const open = () => setOpen(true);
  // With the first place, another button takes the place of this one.
  const part = useRef<HTMLSpanElement>(null);
  const wasEmpty = useRef(isEmpty);
  useEffect(() => {
    if (wasEmpty.current && !isEmpty && isNowhere()) {
      part.current?.querySelector("button")?.focus({ preventScroll: true });
    }
    wasEmpty.current = isEmpty;
  }, [isEmpty]);
  return (
    <span ref={part} className="ml-2.5 flex-none">
      {isEmpty ? (
        <Button icon="plus" look="quiet" aria-haspopup="dialog" onClick={open}>
          Add a place
        </Button>
      ) : (
        <IconButton
          icon="plus"
          label="Add a place"
          aria-haspopup="dialog"
          onClick={open}
        />
      )}
      {isOpen && (
        <Choose draft={draft} post={post} onClose={() => setOpen(false)} />
      )}
    </span>
  );
}

function Choose({
  draft,
  post,
  onClose,
}: {
  draft: Draft;
  post: PostDoc;
  onClose: () => void;
}) {
  const room = useRoom();
  const { add } = usePlaces(draft);
  const ask = useAskFirst();
  const places = choicesOf(post.state);
  const main = mainIn(places);
  const offered = offers(places, room);
  const means = addingMeans(post.state);
  const groups = [
    {
      name: "As the main place, with the whole post",
      ids: main ? [] : mainOffers(places, room).map((one) => one.channelId),
    },
    {
      name: main ? `Follows ${inSentence(main.channelId, room)}` : "",
      ids: offered
        .filter(({ role }) => role !== "POST")
        .map(({ channelId }) => channelId),
    },
    {
      name: main ? "Beside it, on its own" : "On its own",
      ids: offered
        .filter(({ role }) => role === "POST")
        .map(({ channelId }) => channelId),
    },
  ].filter(({ ids }) => ids.length > 0);
  const isCopy = (id: string) =>
    offered.some(({ channelId, role }) => channelId === id && role === "COPY");
  return (
    <Dialog
      title={
        places.length === 0 ? "Where should it go?" : "Where else should it go?"
      }
      onClose={onClose}
    >
      <div className="grid gap-4" data-start>
        {means && (
          <p className="border-l-4 border-mh-pencil-line pl-3">{means}</p>
        )}
        {groups.length === 0 && (
          <p className="text-mh-ink-soft">
            It goes to every place that is ready.
          </p>
        )}
        {groups.map(({ name, ids }) => (
          <div key={name} role="group" aria-label={name}>
            <h3 className="mh-label">{name}</h3>
            <div className="flex flex-wrap gap-2">
              {ids.map((channelId) => (
                <Chip
                  key={channelId}
                  moduleId={room.channel(channelId)?.moduleId}
                  onClick={() => {
                    onClose();
                    ask(() => void add(channelId));
                  }}
                >
                  <span className="sr-only">Add </span>
                  {isCopy(channelId) && "Copy on "}
                  {room.channelName(channelId)}
                </Chip>
              ))}
            </div>
          </div>
        ))}
      </div>
      <NotReady places={places} />
    </Dialog>
  );
}
