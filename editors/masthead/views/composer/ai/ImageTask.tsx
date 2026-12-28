/** One to four images: the prompt first, then the price, then the images. */
import type { AiChoice } from "../../../lib/newsroom.js";
import { useReady, useRoom } from "../../../lib/use-newsroom.js";
import { atMost } from "../../../lib/money.js";
import { Button, Field as Input, useSure } from "../../../ui/index.js";
import { useAiForm, useQuestions } from "../drafts.js";
import { MadeCard } from "./MadeCard.js";
import {
  KeyLink,
  LookFirst,
  Next,
  PrivacyNote,
  Status,
  useWhyNot,
  type AiProps,
} from "./parts.js";
import { PriceLine } from "./PriceLine.js";
import { shapeName, startsIn } from "./shapes.js";
import { useChoices, usePrice } from "./use-price.js";

const COUNTS = [1, 2, 3, 4];
/** The API takes no more. */
const MOST = 4000;

export function ImageTask(props: AiProps) {
  const { draft, typed, place } = props;
  const { actions } = useReady();
  const room = useRoom();
  const sure = useSure();
  const [{ images: question, prompt: drafted }, questions] = useQuestions(
    draft.postId,
  );
  const form = useAiForm(questions);
  const { imagePrompt: prompt, count, imageShape, imageSize } = form;
  const none = useWhyNot("image");
  const { choices, why: noChoices } = useChoices(none !== null);
  const model = choices?.image ?? null;
  const starts = model?.takesImage ? startsIn(typed.state) : [];
  const from = starts.find(({ ref }) => ref === form.imageFrom);
  const takes = place && room.moduleOf(place.channelId)?.content.image;
  /** The open place says which shape it needs, if it takes images at all. */
  const channelId =
    place && takes && takes.use !== "none" ? place.channelId : undefined;
  const wish = {
    count,
    ...(imageShape === null
      ? channelId !== undefined && { channelId }
      : { shape: imageShape }),
    ...(imageSize !== null && { resolution: imageSize }),
  };
  const isMaking = question?.state === "asking";
  const hasMade =
    question?.state === "there" &&
    question.value?.images.some(({ ref }) => !question.done.has(ref)) === true;
  const isReady = model !== null && model.problem === null && !isMaking;
  const priced = usePrice(
    // Also anew after each try, since what is left of the month is another.
    isReady
      ? JSON.stringify([wish, from?.ref, question?.state ?? "none"])
      : null,
    () => actions.priceImages({ ...wish, withImage: from !== undefined }),
  );
  const { price } = priced;
  const what = count === 1 ? "1 image" : `${count} images`;
  const why =
    none ??
    (prompt.trim() === ""
      ? "Say first what the image should show."
      : price === null
        ? "The price comes first."
        : price.fits
          ? null
          : "The budget doesn’t cover it.");
  const { title, excerpt, body: text } = typed.state;
  const isDrafting = drafted?.state === "asking";
  const whyNoPrompt =
    none ?? (text.trim() === "" ? "Write something in the post first." : null);

  async function order() {
    if (why !== null || price === null) return;
    if (questions.mayStillRun("images")) {
      const isWanted = await sure({
        title: "Order images once more?",
        says: [
          "Nobody knows yet what became of your last order. It may still be on its way, and then you pay for both.",
          "If you order again, you won’t see the images of the last order.",
        ],
        yes: `Make ${what}, for ${atMost(price.maxUsd)} at most`,
      });
      if (!isWanted) return;
    }
    const { postId } = draft;
    questions.ask(
      "images",
      {
        ...{ ...wish, prompt: prompt.trim() },
        acceptedMaxUsd: price.maxUsd,
        ...(from && { from: { ref: from.ref, postId } }),
      },
      draft.view().words,
    );
  }

  return (
    <>
      <Status
        isLong
        kind="images"
        question={question}
        questions={questions}
        doing={`Making ${question?.wish?.count === 1 ? "the image" : "the images"}`}
      />
      <Made {...props} />
      {!isMaking && (
        <Next isFolded={hasMade} label="Make others">
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void order();
            }}
          >
            <div className="grid gap-2">
              <Input
                as="textarea"
                label="What should it show?"
                rows={5}
                maxLength={MOST}
                value={prompt}
                placeholder="A zip on a workbench, seen from above, in soft daylight"
                onChange={({ target }) =>
                  questions.fill({ imagePrompt: target.value })
                }
              />
              <Drafted {...props} />
              {!isDrafting && (
                <Button
                  why={whyNoPrompt}
                  onClick={() =>
                    questions.ask(
                      "prompt",
                      { title, excerpt, text },
                      draft.view().words,
                    )
                  }
                >
                  Write this from the post
                </Button>
              )}
            </div>
            {none === null && (
              <Choices
                model={model}
                channel={channelId ? room.channelName(channelId) : null}
                starts={starts}
                questions={questions}
                form={form}
              />
            )}
            {model?.problem != null && (
              <p className="font-semibold text-mh-red">{model.problem}</p>
            )}
            {noChoices && (
              <p className="font-semibold text-mh-red">{noChoices.message}</p>
            )}
            {isReady && <PriceLine priced={priced} hasNotes />}
            {model && <PrivacyNote {...model} />}
            <Button type="submit" look={question ? "line" : "solid"} why={why}>
              {price?.fits
                ? `Make ${what}, for ${atMost(price.maxUsd)} at most`
                : `Make ${what}`}
            </Button>
            <KeyLink />
          </form>
        </Next>
      )}
    </>
  );
}

function Choices({
  model,
  channel,
  starts,
  questions,
  form: { count, imageShape, imageSize, imageFrom },
}: {
  model: AiChoice | null;
  channel: string | null;
  starts: ReturnType<typeof startsIn>;
  questions: ReturnType<typeof useQuestions>[1];
  form: ReturnType<typeof useAiForm>;
}) {
  return (
    <div className="mh-ai-choices">
      <Input
        as="select"
        label="How many?"
        value={count}
        onChange={({ target }) =>
          questions.fill({ count: Number(target.value) })
        }
      >
        {COUNTS.map((number) => (
          <option key={number}>{number}</option>
        ))}
      </Input>
      {model && model.shapes.length > 0 && (
        <Input
          as="select"
          label="Shape"
          value={imageShape ?? ""}
          onChange={({ target }) =>
            questions.fill({ imageShape: target.value || null })
          }
        >
          <option value="">
            {channel ? `As ${channel} needs it` : "The model’s own"}
          </option>
          {model.shapes.map((shape) => (
            <option key={shape} value={shape}>
              {shapeName(shape)}
            </option>
          ))}
        </Input>
      )}
      {model && model.resolutions.length > 1 && (
        <Input
          as="select"
          label="Size"
          value={imageSize ?? ""}
          onChange={({ target }) =>
            questions.fill({ imageSize: target.value || null })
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
          label="Start from"
          value={starts.some(({ ref }) => ref === imageFrom) ? imageFrom! : ""}
          onChange={({ target }) =>
            questions.fill({ imageFrom: target.value || null })
          }
        >
          <option value="">Nothing</option>
          {starts.map(({ id, ref, alt }) => (
            <option key={id} value={ref}>
              {alt.trim() || "An image without a description"}
            </option>
          ))}
        </Input>
      )}
    </div>
  );
}

/** A prompt from the post. It goes into the field, which isn't the post. */
function Drafted({ draft }: AiProps) {
  const [{ prompt: question }, questions] = useQuestions(draft.postId);
  const { imagePrompt } = useAiForm(questions);
  const { value, state } = question ?? {};
  return (
    <>
      <Status
        kind="prompt"
        question={question}
        questions={questions}
        doing="Writing what the image could show"
      />
      {state === "there" && value && (
        <div className="mh-slip">
          <p className="mh-slip-text">{value.prompt}</p>
          <LookFirst notes={value.notes} />
          <div className="flex flex-wrap gap-2">
            <Button
              look="blue"
              onClick={() => {
                questions.fill({ imagePrompt: value.prompt });
                questions.discard("prompt");
              }}
            >
              {imagePrompt.trim() === "" ? "Take this" : "Take this instead"}
            </Button>
            <Button
              look="quiet"
              onClick={() => void questions.discard("prompt")}
            >
              Discard
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

function Made({ draft, view, place }: AiProps) {
  const [{ images: question }, questions] = useQuestions(draft.postId);
  const { value, done, state } = question ?? {};
  if (!value || !done || state !== "there") return null;
  const left = value.images.filter(({ ref }) => !done.has(ref));
  if (left.length === 0) return null;
  return (
    <div className="grid gap-4">
      {value.problem !== null && (
        <p className="font-semibold">{value.problem}</p>
      )}
      <LookFirst notes={value.notes} />
      {left.map((file) => (
        <MadeCard
          key={file.ref}
          draft={draft}
          view={view}
          place={place}
          file={file}
          name={`Image ${value.images.indexOf(file) + 1}`}
          onUsed={() => questions.settle("images", file.ref)}
          onDiscard={() => void questions.settle("images", file.ref)}
        />
      ))}
    </div>
  );
}
