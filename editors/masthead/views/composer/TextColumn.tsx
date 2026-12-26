/** What somebody writes for the open place: its text, its file and the rest. */
import { placesOf } from "../../lib/places.js";
import type { NewPart } from "../../lib/what-is-new.js";
import { OutsideImages } from "../OutsideImages.js";
import { Details } from "./Details.js";
import type { Goal } from "./goal.js";
import { MediaPart } from "./MediaPart.js";
import { PlaceLine } from "./PlaceLine.js";
import { Problems, ProblemsElsewhere } from "./Problems.js";
import { ReadArea, TakenOut } from "./ReadArea.js";
import { RefusedPart, type useRefusedChange } from "./RefusedPart.js";
import { TextPart, type TextPartProps } from "./TextPart.js";
import { Locked } from "./Title.js";
import { fieldOf } from "./typed.js";

export function TextColumn({
  mayEdit,
  refused,
  onGo,
  ...props
}: TextPartProps & {
  /** By their role. A post on its way is locked for everybody. */
  mayEdit: boolean;
  /** The new text for a place that has refused it, for those who may send it. */
  refused: ReturnType<typeof useRefusedChange> | null;
  /** Goes to where something can be changed. */
  onGo: (goal: Goal) => void;
}) {
  const { draft, view, advice, place, coloring, isLocked, onFiles } = props;
  const { post, words } = view;
  const [change, setChange, endChange] = refused ?? [null];
  const openId = place?.channelId ?? null;
  const isFirst =
    place === null || placesOf(post.state).at(0)?.channelId === place.channelId;
  const openField = place ? fieldOf(place, words) : "body";

  /** What of the new things is about the text or the file on this tab. */
  const isOfText = ({ key }: NewPart) =>
    key === (openField ?? `made:${openId}`);
  const isOfFile = ({ key, channelId }: NewPart) =>
    key.startsWith("file:") && channelId === openId;
  return (
    <section className="mh-cx-text min-w-0" aria-label="Text">
      {place && (
        <ReadArea
          name="place"
          label="What this place is for"
          channelId={openId}
          className="mb-4 grid gap-2"
        >
          <PlaceLine
            draft={draft}
            post={post}
            place={place}
            mayEdit={!isLocked}
          />
          <Problems found={advice.here} spot="place" />
          {!isFirst && <ProblemsElsewhere found={advice.here} onGo={onGo} />}
        </ReadArea>
      )}
      {isLocked && <Locked post={post} mayEdit={mayEdit} />}
      {change && place && setChange && (
        <div className="mb-6">
          <RefusedPart
            draft={draft}
            post={post}
            place={place}
            change={change}
            onChange={setChange}
            onDone={endChange}
          />
        </div>
      )}
      <ReadArea name="text" label="Text" channelId={openId} field={openField}>
        <TextPart {...props} />
        <TakenOut of={isOfText} />
        {openField === "body" && <OutsideImages post={post} />}
      </ReadArea>
      <ReadArea name="media" label="Image or video" channelId={openId}>
        <MediaPart
          draft={draft}
          view={view}
          advice={advice}
          place={place}
          coloring={coloring}
          isLocked={isLocked}
          onFiles={onFiles}
        />
        <TakenOut of={isOfFile} />
      </ReadArea>
      {isFirst && (
        <Details
          draft={draft}
          view={view}
          coloring={coloring}
          isLocked={isLocked}
          problems={advice.all}
        />
      )}
    </section>
  );
}
