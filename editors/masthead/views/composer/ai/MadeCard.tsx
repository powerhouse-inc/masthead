/** An image or a video that the AI has made: look at it, describe it, use it. */
import { useEffect, useId, useState, type FormEvent } from "react";
import type { Destination, MadeFile, Refusal } from "../../../lib/newsroom.js";
import { quoted } from "../../../lib/standing.js";
import { useReady, useRoom, wordsOf } from "../../../lib/use-newsroom.js";
import { Button, Field, useToaster } from "../../../ui/index.js";
import { useAskFirst } from "../AskFirst.js";
import type { Draft, DraftView } from "../draft.js";
import { putToUse } from "../uploads.js";

/** Where it goes: as the cover, only to the open place, or nowhere yet. */
type Use = "cover" | "place" | "later";

export function MadeCard({
  draft,
  view,
  place,
  file,
  name,
  onUsed,
  onDiscard,
}: {
  draft: Draft;
  view: DraftView;
  place: Destination | null;
  file: MadeFile;
  /** Such as “Image 1”. */
  name: string;
  /** Marks it as taken, and ends in the way back. */
  onUsed: () => () => void;
  onDiscard: () => void;
}) {
  const { actions } = useReady();
  const room = useRoom();
  const ask = useAskFirst();
  const { say } = useToaster();
  const radio = useId();
  const [isOpen, setOpen] = useState(false);
  const [alt, setAlt] = useState("");
  const [isBusy, setBusy] = useState(false);
  const [why, setWhy] = useState<Refusal | null>(null);
  const { coverId, media } = view.post.state;
  const isOwn = place !== null && place.role !== "MAIN";
  const [use, setUse] = useState<Use>(isOwn && coverId ? "place" : "cover");
  const isVideo = file.mimeType.startsWith("video/");
  const noun = isVideo ? "video" : "image";
  const title = quoted(view.post);
  const placeName = place ? room.channelName(place.channelId) : "";
  const { postId } = draft;

  async function add() {
    setBusy(true);
    setWhy(null);
    const approval = draft.approval();
    const text = alt.trim();
    const added = await draft.upload((seenReviews) =>
      actions.addMade(postId, file, text, seenReviews),
    );
    if (!added.ok) {
      setBusy(false);
      return setWhy(added.error);
    }
    const { mediaId } = added.value;
    const goal = {
      channelId: use === "place" ? (place?.channelId ?? null) : null,
      isCover: use === "cover",
    };
    const unused =
      use === "later"
        ? null
        : await putToUse(draft, actions, mediaId, goal, approval);
    const unsettle = onUsed();
    const takeBack = async () => {
      const gone = await draft.change((on) =>
        actions.removeMedia(postId, mediaId, on),
      );
      if (!gone.ok) return say({ text: wordsOf(gone.error), isRefusal: true });
      const before = media.find(({ id }) => id === coverId);
      if (use === "cover" && before) {
        await draft.change(({ seenReviews }) =>
          actions.setCover(postId, before.id, seenReviews),
        );
      }
      unsettle();
      say({ text: `The ${noun} is out of ${title} again.` });
    };
    say(
      unused
        ? {
            text: `The ${noun} is in ${title}, but not used yet. ${wordsOf(unused)}`,
            isRefusal: true,
          }
        : {
            text: `The ${noun} is in ${title}, marked as made with AI.`,
            undo: () => void takeBack(),
          },
    );
  }
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!isBusy) ask(() => void add());
  }
  const choice = (id: Use, label: string) => (
    <label className="flex items-center gap-2">
      <input
        type="radio"
        name={radio}
        className="size-4.5 accent-(--mh-ink)"
        checked={use === id}
        onChange={() => setUse(id)}
      />
      {label}
    </label>
  );
  return (
    <section className="mh-slip" aria-label={name}>
      <MadeView file={file} name={name} />
      {isOpen ? (
        <form className="grid gap-3" onSubmit={onSubmit}>
          <Field
            label={`What does the ${noun} show?`}
            placeholder="For people who can’t see it"
            value={alt}
            autoFocus
            maxLength={2000}
            onChange={({ target }) => setAlt(target.value)}
          />
          <fieldset className="grid gap-1.5">
            <legend className="mh-label">Where should it go?</legend>
            {choice(
              "cover",
              coverId ? "The cover, instead of the one there is" : "The cover",
            )}
            {isOwn && choice("place", `Only ${placeName}`)}
            {choice("later", "Into the post, for later")}
          </fieldset>
          {why && (
            <p role="alert" className="font-semibold text-mh-red">
              {wordsOf(why)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              look="solid"
              type="submit"
              busy={isBusy}
              busyLabel="Putting it in"
            >
              Put it in the post
            </Button>
            <Button look="quiet" onClick={() => setOpen(false)}>
              Not yet
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            look="blue"
            aria-label={`Apply: ${name}`}
            onClick={() => setOpen(true)}
          >
            Apply
          </Button>
          <Button
            look="quiet"
            aria-label={`Discard: ${name}`}
            onClick={onDiscard}
          >
            Discard
          </Button>
        </div>
      )}
    </section>
  );
}

function MadeView({ file, name }: { file: MadeFile; name: string }) {
  const { actions } = useReady();
  const [found, setFound] = useState<{ address?: string; why?: string }>({});
  useEffect(() => {
    let isWanted = true;
    void actions.loadMade(file).then((answer) => {
      if (!isWanted) return;
      setFound(
        answer.ok ? { address: answer.value } : { why: wordsOf(answer.error) },
      );
    });
    return () => {
      isWanted = false;
    };
  }, [actions, file]);
  const { width, height } = file;
  const shape = { aspectRatio: `${width ?? 16} / ${height ?? 9}` };
  if (found.why !== undefined) {
    return <p className="text-mh-sm text-mh-red">{found.why}</p>;
  }
  if (found.address === undefined) {
    return (
      <div className="mh-media" role="img" aria-label={name} style={shape} />
    );
  }
  return file.mimeType.startsWith("video/") ? (
    <video
      className="mh-media"
      src={found.address}
      aria-label={name}
      controls
      preload="metadata"
      style={shape}
    />
  ) : (
    <img className="mh-media" src={found.address} alt={name} style={shape} />
  );
}
