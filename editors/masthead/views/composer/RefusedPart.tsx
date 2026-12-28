/** Changing the one text that a channel has refused, while all else is locked. */
import { useMemo } from "react";
import type { Destination, PostDoc } from "../../lib/newsroom.js";
import { inSentence } from "../../lib/places.js";
import { quoted } from "../../lib/standing.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import { Button, Field, MediaView } from "../../ui/index.js";
import { problemsAt } from "./advice.js";
import { Counter } from "./Counter.js";
import { compose } from "../../../../lib/compose.js";
import type { Draft } from "./draft.js";
import { lengthOf } from "./limits.js";
import { Tile } from "./MediaFrame.js";
import { Problems } from "./Problems.js";
import {
  canRewrite,
  changedParts,
  isSameChange,
  rewriteOf,
  startOf,
  withChange,
  withRewrite,
  type RefusedChange,
} from "./refused.js";
import { useRemembered } from "./remember.js";

/** The change that somebody is making, kept on the device while they do. */
export function useRefusedChange(
  post: PostDoc,
  place: Destination | null,
): [RefusedChange | null, (change: RefusedChange) => void, () => void] {
  const room = useRoom();
  const channelId = place?.channelId ?? "";
  const [kept, keep] = useRemembered(post.id, "refused");
  const change = useMemo(
    () =>
      canRewrite(post.state, channelId, room)
        ? (rewriteOf(kept, channelId) ??
          startOf(post.state, channelId, room.moduleOf(channelId)))
        : null,
    [kept, post, channelId, room],
  );
  // Another place may have refused it, too, and has a text of its own here.
  return [
    change,
    (next) => keep((now) => withRewrite(now, channelId, next)),
    () => keep((now) => withRewrite(now, channelId, null)),
  ];
}

export function RefusedPart({
  draft,
  post,
  place: { channelId },
  change,
  onChange,
  onDone,
}: {
  draft: Draft;
  post: PostDoc;
  place: Destination;
  change: RefusedChange;
  onChange: (change: RefusedChange) => void;
  onDone: () => void;
}) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct(post);
  const { state } = post;
  const name = inSentence(channelId, room);
  const module = room.moduleOf(channelId);
  const settings = room.channel(channelId)?.settings ?? [];
  const next = withChange(post, channelId, change);
  const found = problemsAt(next.state, channelId, room);
  const stop = found.find(({ level }) => level === "stop");
  const start = startOf(state, channelId, module);
  const isSame = isSameChange(start, change);
  const cover = state.media.find(({ id }) => id === state.coverId);
  const chosen = change.withoutMedia ? null : change.mediaId;
  const delivery = state.deliveries.find((one) => one.channelId === channelId);

  async function send() {
    const answer = await act(
      () =>
        actions.changeRefused(
          draft.postId,
          channelId,
          changedParts(start, change),
          delivery?.at ?? "",
        ),
      {
        done: `The text of ${quoted(post)} for ${name} is changed. Once somebody has approved it, it goes there.`,
      },
    );
    if (answer.ok) onDone();
  }
  return (
    <section
      className="grid gap-4 border-[1.5px] border-mh-red p-4"
      aria-label={`Change it for ${name}`}
    >
      <div>
        <h2 className="font-semibold">Change it for {name}</h2>
        <p className="mt-1">
          {delivery?.error} What you change here is only for {name}. It needs an
          approval, and nothing else goes out again.
        </p>
      </div>
      <div>
        <Field
          as="textarea"
          label="Text"
          rows={6}
          // What was typed after it was sent would go with the form.
          readOnly={isBusy}
          value={change.text}
          onChange={({ target }) => onChange({ ...change, text: target.value })}
        />
        {module && (
          <p className="mt-2 flex items-center gap-4 text-mh-sm">
            <Counter
              length={lengthOf(
                compose(next.state, channelId, module),
                module,
                settings,
              )}
            />
          </p>
        )}
      </div>
      <Problems found={found} spot="text" />
      {state.media.length > 0 && (
        <div
          role="group"
          aria-label={`Image for ${name}`}
          className="flex flex-wrap items-stretch gap-2"
          inert={isBusy}
        >
          {cover && (
            <Tile
              isOn={!change.withoutMedia && chosen === null}
              label="The cover"
              onClick={() =>
                onChange({ ...change, mediaId: null, withoutMedia: false })
              }
            >
              <MediaView media={cover} />
            </Tile>
          )}
          {state.media
            .filter(({ id }) => id !== cover?.id)
            .map((media) => (
              <Tile
                key={media.id}
                isOn={chosen === media.id}
                label={media.alt.trim() || "Without a description"}
                onClick={() =>
                  onChange({
                    ...change,
                    mediaId: media.id,
                    withoutMedia: false,
                  })
                }
              >
                <MediaView media={media} />
              </Tile>
            ))}
          <Tile
            isOn={change.withoutMedia}
            label="No image here"
            onClick={() =>
              onChange({ ...change, mediaId: null, withoutMedia: true })
            }
          />
        </div>
      )}
      <Problems found={found} spot="media" />
      <div>
        <Button
          decides
          look="solid"
          busy={isBusy}
          why={
            isSame
              ? "Nothing is changed yet."
              : stop
                ? `It would be refused again. ${stop.message}`
                : null
          }
          onClick={() => void send()}
        >
          Ask for its approval
        </Button>
      </div>
    </section>
  );
}
