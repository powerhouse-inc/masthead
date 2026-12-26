/** The image or video of the open place, and all files of the post. */
import { memo, useRef, type DragEvent, type ReactNode } from "react";
import type { Destination, PostDoc } from "../../lib/newsroom.js";
import { joined } from "../../lib/time.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import type { Field } from "../../lib/words.js";
import { Button, MediaView } from "../../ui/index.js";
import { useAskFirst } from "./AskFirst.js";
import { Clashes } from "./Clashes.js";
import type { Draft, DraftView } from "./draft.js";
import { useUploads } from "./drafts.js";
import { InkField, type Coloring } from "./InkField.js";
import { Problems } from "./Problems.js";
import { ACCEPT, needsMedia, takesNone, takesSays } from "./takes.js";
import { UploadCard } from "./UploadCard.js";
import type { Advice } from "./use-advice.js";

type Media = PostDoc["state"]["media"][number];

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
  const { act, isBusy } = useAct();
  const ask = useAskFirst();
  const [uploads, sending] = useUploads(draft.postId);
  const picker = useRef<HTMLInputElement>(null);
  const { state } = view.post;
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
          () => actions.setCover(postId, mediaId),
          mediaId === null
            ? "The post has no cover now."
            : "That is the cover now.",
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
            ? `${name} uses the cover now.`
            : `${name} has an image of its own now.`,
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
      `${name} goes out without an image.`,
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
        <UploadCard key={upload.id} upload={upload} uploads={sending} />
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
              isOn={!own && !place?.withoutMedia}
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

const Section = ({
  title,
  action,
  onDrop,
  children,
}: {
  title: string;
  action?: ReactNode;
  onDrop?: (event: DragEvent) => void;
  children: ReactNode;
}) => (
  <section
    className="mt-8 grid gap-3 border-t-[1.5px] border-mh-rule pt-4"
    aria-label={title}
    onDragOver={onDrop && ((event) => event.preventDefault())}
    onDrop={onDrop}
  >
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">{title}</h2>
      {/* Making one with the AI stands here, too. */}
      <div className="flex flex-wrap gap-1.5">{action}</div>
    </div>
    {children}
  </section>
);

/** One of the files, or going without. */
export const Tile = ({
  isOn,
  label,
  onClick,
  children,
}: {
  isOn: boolean;
  label: string;
  onClick: () => void;
  children?: ReactNode;
}) => (
  <button
    type="button"
    className="mh-tile"
    aria-pressed={isOn}
    title={label}
    onClick={() => {
      if (!isOn) onClick();
    }}
  >
    {children && <span aria-hidden="true">{children}</span>}
    <b>{label}</b>
  </button>
);

/** The file that goes out, and what is said about it. */
function Shown({
  draft,
  view,
  coloring,
  isLocked,
  media,
}: MediaPartProps & { media: Media }) {
  const { actions } = useReady();
  const { act, isBusy } = useAct();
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
                        draft.change(() =>
                          actions.removeMedia(draft.postId, media.id),
                        ),
                      { done: `Took the ${noun} out of the post.` },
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
