/** The image or video of the open place, and all files of the post. */
import { memo, useRef, type DragEvent } from "react";
import type { Destination } from "../../lib/newsroom.js";
import { quoted } from "../../lib/standing.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import type { Field } from "../../lib/words.js";
import { Button, MediaView } from "../../ui/index.js";
import { useAskFirst } from "./AskFirst.js";
import type { Draft, DraftView } from "./draft.js";
import { useUploads } from "./drafts.js";
import { type Coloring } from "./InkField.js";
import { Problems } from "./Problems.js";
import { ACCEPT, needsMedia, takesNone, takesSays } from "./takes.js";
import { Section, Tile } from "./MediaFrame.js";
import { Shown } from "./MediaShown.js";
import { UploadCard } from "./UploadCard.js";
import type { Advice } from "./use-advice.js";

export interface MediaPartProps {
  draft: Draft;
  view: DraftView;
  advice: Advice;
  place: Destination | null;
  coloring: (field: Field) => Coloring;
  isLocked: boolean;
  onFiles: (files: readonly File[]) => boolean;
}

/** Whether the tab is about the cover, which every place gets by itself. */
const isAboutCover = (place: Destination | null) =>
  place === null ||
  (place.role === "MAIN" && place.mediaId === null && !place.withoutMedia);

export const MediaPart = memo(function MediaPart(props: MediaPartProps) {
  const { draft, view, advice, place, isLocked, onFiles } = props;
  const room = useRoom();
  const { actions } = useReady();
  const { act, isBusy } = useAct(view.post);
  const ask = useAskFirst();
  const [uploads, sending] = useUploads(draft.postId);
  const picker = useRef<HTMLInputElement>(null);
  const { state } = view.post;
  const title = quoted(view.post);
  const module = place ? room.moduleOf(place.channelId) : undefined;
  const name = place ? room.channelName(place.channelId) : "";
  const isCover = isAboutCover(place);
  const cover = state.media.find(({ id }) => id === state.coverId);
  const own = state.media.find(({ id }) => id === place?.mediaId);
  const shown = place?.withoutMedia ? undefined : (own ?? cover);

  if (module && takesNone(module) && !own) {
    return (
      <Section title="Image">
        <p className="text-mh-ink-soft">{takesSays(module)}</p>
      </Section>
    );
  }

  const change = (task: Parameters<typeof draft.change>[0], done: string) =>
    ask(() => void act(() => draft.change(task), { done }));
  const { postId } = draft;
  const choose = (mediaId: string | null) =>
    isCover
      ? change(
          ({ seenReviews }) => actions.setCover(postId, mediaId, seenReviews),
          mediaId === null
            ? `${title} has no cover now.`
            : `${title} has another cover now.`,
        )
      : change(
          (revision) =>
            actions.editDestination(
              postId,
              place?.channelId ?? "",
              { mediaId, withoutMedia: false },
              revision,
            ),
          mediaId === null
            ? `${name} gets the cover of ${title} now.`
            : `${name} gets an image of its own for ${title} now.`,
        );
  const leaveOut = () =>
    change(
      (revision) =>
        actions.editDestination(
          postId,
          place?.channelId ?? "",
          { mediaId: null, withoutMedia: true },
          revision,
        ),
      `${name} gets ${title} without an image.`,
    );
  const need = module && needsMedia(module);
  const here = uploads.filter(
    ({ channelId }) => channelId === (isCover ? null : place?.channelId),
  );

  function onDrop(event: DragEvent) {
    const files = [...event.dataTransfer.files];
    if (files.length === 0 || isLocked) return;
    event.preventDefault();
    onFiles(files);
  }

  return (
    <Section
      title={need ? `Image, needed for ${name}` : isCover ? "Cover" : "Image"}
      onDrop={onDrop}
      action={
        !isLocked && (
          <>
            <input
              ref={picker}
              type="file"
              accept={ACCEPT}
              multiple
              hidden
              onChange={({ target }) => {
                onFiles([...(target.files ?? [])]);
                target.value = "";
              }}
            />
            <Button onClick={() => picker.current?.click()}>Upload</Button>
          </>
        )
      }
    >
      {here.map((upload) => (
        <UploadCard
          key={upload.id}
          upload={upload}
          uploads={sending}
          title={title}
          hasCover={isCover && cover !== undefined}
        />
      ))}
      {shown ? (
        <Shown {...props} media={shown} />
      ) : (
        here.length === 0 && (
          <p className="border-[1.5px] border-dashed border-mh-pencil-line p-4 text-mh-ink-soft">
            {place?.withoutMedia
              ? `${name} goes out without an image, also if the post has a cover.`
              : isLocked
                ? "It has no image."
                : "No image yet. Drop one here, paste it into the text, or upload it."}
          </p>
        )
      )}
      <Problems found={advice.here} spot="media" />
      {!isLocked && (state.media.length > 0 || !isCover) && (
        <div
          role="group"
          aria-label={isCover ? "Choose the cover" : `Choose for ${name}`}
          className="flex flex-wrap items-stretch gap-2"
          aria-busy={isBusy || undefined}
        >
          {!isCover && cover && (
            <Tile
              // Also if the place had chosen this one before it was the cover.
              isOn={shown === cover}
              label="The cover"
              onClick={() => choose(null)}
            >
              <MediaView media={cover} />
            </Tile>
          )}
          {state.media
            .filter(({ id }) => isCover || id !== cover?.id)
            .map((media) => (
              <Tile
                key={media.id}
                isOn={media.id === shown?.id}
                label={media.alt.trim() || "Without a description"}
                onClick={() => choose(media.id)}
              >
                <MediaView media={media} />
              </Tile>
            ))}
          {isCover && cover && (
            <Tile isOn={false} label="No cover" onClick={() => choose(null)} />
          )}
          {!isCover && (
            <Tile
              isOn={place?.withoutMedia ?? false}
              label="No image here"
              onClick={leaveOut}
            />
          )}
        </div>
      )}
      {module && (
        <p className="text-mh-sm text-mh-ink-soft">{takesSays(module)}</p>
      )}
    </Section>
  );
});
