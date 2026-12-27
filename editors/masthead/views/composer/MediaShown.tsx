/** The image or video that goes out, with its description. */
import { joined } from "../../lib/time.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { quoted } from "../../lib/standing.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import type { Field } from "../../lib/words.js";
import { Button, MediaView } from "../../ui/index.js";
import { useAskFirst } from "./AskFirst.js";
import { Clashes } from "./Clashes.js";
import { InkField } from "./InkField.js";
import type { MediaPartProps } from "./MediaPart.js";

type Media = PostDoc["state"]["media"][number];

/** The file that goes out, and what is said about it. */
export function Shown({
  draft,
  view,
  coloring,
  isLocked,
  media,
}: MediaPartProps & { media: Media }) {
  const { actions } = useReady();
  const { act, isBusy } = useAct(view.post);
  const ask = useAskFirst();
  const room = useRoom();
  const field: Field = `alt:${media.id}`;
  const noun = media.kind === "IMAGE" ? "image" : "video";
  const { destinations, coverId } = view.post.state;
  const users = [
    ...(coverId === media.id ? ["the cover"] : []),
    ...destinations
      .filter(({ mediaId }) => mediaId === media.id)
      .map(({ channelId }) => room.channelName(channelId)),
  ];
  return (
    <div className="mh-pic">
      <MediaView media={media} />
      <div className="min-w-0">
        <p className="mh-label">What the {noun} shows</p>
        <Clashes draft={draft} view={view} field={field} />
        <InkField
          key={field}
          draft={draft}
          field={field}
          coloring={coloring(field)}
          label={`What the ${noun} shows`}
          placeholder={isLocked ? "" : "For people who can’t see it"}
          isLocked={isLocked}
          isBoxed
          isLine
          spellCheck
          isWrong={!isLocked && !(view.words[field] ?? "").trim()}
        />
        {media.aiGenerated && (
          <p className="mt-1.5 text-mh-sm text-mh-ink-soft">
            Made with AI, and marked as such where the platform allows it.
          </p>
        )}
        {users.length > 1 && (
          <p className="mt-1.5 text-mh-sm text-mh-ink-soft">
            It is used for {joined(users)}.
          </p>
        )}
        {!isLocked && (
          <div className="mt-2 -ml-2.5">
            <Button
              look="quiet"
              busy={isBusy}
              onClick={() =>
                ask(
                  () =>
                    void act(
                      () =>
                        draft.change(
                          (on) =>
                            actions.removeMedia(draft.postId, media.id, on),
                          // Its description goes with it.
                          { takesAway: field },
                        ),
                      { done: `Took the ${noun} out of ${quoted(view.post)}.` },
                    ),
                )
              }
            >
              Take it out of the post
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
