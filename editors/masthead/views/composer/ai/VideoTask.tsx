/** A video. It is asked about each time, and goes on while nobody is here. */
import { priceSays, privacySays } from "../../../lib/ai-says.js";
import { videoSays } from "../../../lib/ai-news.js";
import { atMost } from "../../../lib/money.js";
import type { AiVideo } from "../../../lib/newsroom.js";
import { useMinute, useReady, useRoom } from "../../../lib/use-newsroom.js";
import {
  Button,
  Checkbox,
  Field as Input,
  useSure,
} from "../../../ui/index.js";
import { useAiForm, useQuestions, useVideos } from "../drafts.js";
import { MadeCard } from "./MadeCard.js";
import {
  KeyLink,
  Next,
  PrivacyNote,
  Status,
  useWhyNot,
  type AiProps,
} from "./parts.js";
import { PriceLine } from "./PriceLine.js";
import { shapeName, startsIn } from "./shapes.js";
import { useChoices, usePrice } from "./use-price.js";

const MOST = 4000;

export function VideoTask(props: AiProps) {
  const { draft, typed, place } = props;
  const { actions } = useReady();
  const room = useRoom();
  const sure = useSure();
  const [{ video: question }, questions] = useQuestions(draft.postId);
  const [videos, all] = useVideos();
  const own = videos.filter(({ postId }) => postId === draft.postId);
  const form = useAiForm(questions);
  const { videoPrompt: prompt, videoShape, videoSize, hasSound } = form;
  const none = useWhyNot("video");
  const { choices, why: noChoices } = useChoices(none !== null);
  const model = choices?.video ?? null;
  const starts = model?.takesImage ? startsIn(typed.state) : [];
  const frame = starts.find(({ ref }) => ref === form.videoFrom);
  const takes = place && room.moduleOf(place.channelId)?.content.video;
  const channelId =
    place && takes && takes.use !== "none" ? place.channelId : undefined;
  const seconds = form.seconds ?? model?.seconds.at(0) ?? 0;
  const wish = {
    seconds,
    ...(videoShape === null
      ? channelId !== undefined && { channelId }
      : { shape: videoShape }),
    ...(videoSize !== null && { resolution: videoSize }),
    ...(model?.audioChoice && { audio: hasSound }),
  };
  const isRunning = own.some(({ state }) => state === "RUNNING");
  const isStarting = question?.state === "asking";
  const isReady =
    model !== null && model.problem === null && seconds > 0 && !isRunning;
  const priced = usePrice(
    isReady && !isStarting
      ? JSON.stringify([wish, frame?.ref, question?.state, own.length])
      : null,
    () => actions.priceVideo({ ...wish, withImage: frame !== undefined }),
  );
  const { price } = priced;
  const why =
    none ??
    (prompt.trim() === ""
      ? "Say first what should happen in it."
      : price === null
        ? "The price comes first."
        : price.fits
          ? null
          : "The budget doesn’t cover it.");

  async function order() {
    if (why !== null || !price || !model) return;
    const mayRun = questions.mayStillRun("video") || !all.isKnown(draft.postId);
    const isWanted = await sure({
      title: "Make this video?",
      says: [
        mayRun
          ? "Nobody knows yet whether a video that you ordered before is still being made. If it is, you pay for both."
          : "",
        priceSays(price),
        privacySays(model.privacy),
        ...price.notes,
      ].filter((text) => text !== ""),
      yes: `Make it, for ${atMost(price.maxUsd)} at most`,
    });
    if (!isWanted) return;
    questions.ask(
      "video",
      {
        ...{ ...wish, postId: draft.postId, prompt: prompt.trim() },
        acceptedMaxUsd: price.maxUsd,
        ...(frame && { firstFrameRef: frame.ref }),
      },
      draft.view().words,
    );
  }
  return (
    <>
      <Status
        kind="video"
        question={question}
        questions={questions}
        doing="Sending it to be made"
      />
      {own.map((video) => (
        <One key={video.id} {...props} video={video} />
      ))}
      {!isRunning && !isStarting && (
        <Next isFolded={own.length > 0} label="Make another one">
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void order();
            }}
          >
            <Input
              as="textarea"
              label="What should happen in it?"
              rows={4}
              maxLength={MOST}
              value={prompt}
              placeholder="A hand closes the zip slowly, tooth by tooth. The camera stays still."
              onChange={({ target }) =>
                questions.fill({ videoPrompt: target.value })
              }
            />
            {model && model.problem === null && (
              <div className="mh-ai-choices">
                <Input
                  as="select"
                  label="How long?"
                  value={seconds}
                  onChange={({ target }) =>
                    questions.fill({ seconds: Number(target.value) })
                  }
                >
                  {model.seconds.map((length) => (
                    <option key={length} value={length}>
                      {length} seconds
                    </option>
                  ))}
                </Input>
                {model.shapes.length > 0 && (
                  <Input
                    as="select"
                    label="Shape"
                    value={videoShape ?? ""}
                    onChange={({ target }) =>
                      questions.fill({ videoShape: target.value || null })
                    }
                  >
                    <option value="">
                      {channelId
                        ? `As ${room.channelName(channelId)} needs it`
                        : "The model’s own"}
                    </option>
                    {model.shapes.map((shape) => (
                      <option key={shape} value={shape}>
                        {shapeName(shape)}
                      </option>
                    ))}
                  </Input>
                )}
                {model.resolutions.length > 1 && (
                  <Input
                    as="select"
                    label="Size"
                    value={videoSize ?? ""}
                    onChange={({ target }) =>
                      questions.fill({ videoSize: target.value || null })
                    }
                  >
                    <option value="">The usual one</option>
                    {model.resolutions.map((size) => (
                      <option key={size}>{size}</option>
                    ))}
                  </Input>
                )}
                {starts.length > 0 && (
                  <Input
                    as="select"
                    label="First picture"
                    value={frame?.ref ?? ""}
                    onChange={({ target }) =>
                      questions.fill({ videoFrom: target.value || null })
                    }
                  >
                    <option value="">None</option>
                    {starts.map(({ id, ref, alt }) => (
                      <option key={id} value={ref}>
                        {alt.trim() || "An image without a description"}
                      </option>
                    ))}
                  </Input>
                )}
              </div>
            )}
            {model?.audioChoice && (
              <Checkbox
                label="With sound"
                isOn={hasSound}
                onChange={(isOn) => questions.fill({ hasSound: isOn })}
              />
            )}
            {model?.problem != null && (
              <p className="font-semibold text-mh-red">{model.problem}</p>
            )}
            {noChoices && (
              <p className="font-semibold text-mh-red">{noChoices.message}</p>
            )}
            {isReady && <PriceLine priced={priced} />}
            {model && <PrivacyNote {...model} />}
            <Button
              type="submit"
              look={own.length > 0 ? "line" : "solid"}
              why={why}
            >
              Make the video
            </Button>
            <KeyLink />
          </form>
        </Next>
      )}
    </>
  );
}

function One({ draft, view, place, video }: AiProps & { video: AiVideo }) {
  const [, videos] = useVideos();
  const { times } = useRoom();
  const now = useMinute();
  const { id, state, message, file, createdAt } = video;
  if (state === "READY" && file) {
    return (
      <div className="grid gap-2">
        <p className="font-semibold">{videoSays(video, null)}</p>
        <MadeCard
          draft={draft}
          view={view}
          place={place}
          file={file}
          name="The video"
          onUsed={() => videos.dismiss(id)}
          onDiscard={() => void videos.dismiss(id)}
        />
      </div>
    );
  }
  if (state === "RUNNING") {
    return (
      <div>
        <p className="font-semibold">{videoSays(video, null)}</p>
        <div className="mh-writing" aria-hidden="true">
          <i style={{ width: "92%" }} />
          <i style={{ width: "74%" }} />
        </div>
        <p className="mt-2 text-mh-sm text-mh-ink-soft">
          Begun {times.when(Date.parse(createdAt), now)}. It takes some minutes
          and goes on without you. Once it is ready, it says so here and on the
          desk.
        </p>
        {message !== null && <p className="mt-1.5">{message}</p>}
      </div>
    );
  }
  return (
    <div className="mh-slip">
      <p className="font-semibold text-mh-red">{videoSays(video, null)}</p>
      {message !== null && <p>{message}</p>}
      <div>
        <Button look="quiet" onClick={() => void videos.dismiss(id)}>
          Discard
        </Button>
      </div>
    </div>
  );
}
