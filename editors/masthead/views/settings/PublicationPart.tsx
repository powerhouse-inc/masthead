/** What the publication is called, whose clock it is on, and how it sounds. */
import { useMemo, useState, type FormEvent } from "react";
import { after, changes } from "../../lib/after.js";
import { meanwhileSays } from "../../lib/edits.js";
import { LANGUAGES, TIMEZONES } from "../../lib/new-publication.js";
import { timesIn } from "../../lib/time.js";
import type { PostDoc, SettingsOptions } from "../../lib/newsroom.js";
import { useEdits } from "../../lib/use-edits.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
  wordsOf,
} from "../../lib/use-newsroom.js";
import { Field, useSure } from "../../ui/index.js";
import { postCount } from "../Affected.js";
import { Part, Save } from "./Part.js";
import {
  movedSays,
  SlotMoves,
  useSlotMoves,
  type Choice,
} from "./SlotMoves.js";
import { useMayChange } from "./use-may.js";
import { BlogFront } from "./BlogFront.js";

/** Made once: there are hundreds, and nobody types into them. */
const ZONES = TIMEZONES.map((zone) => (
  <option key={zone} value={zone}>
    {zone.replaceAll("_", " ")}
  </option>
));

export function PublicationPart() {
  const ready = useReady();
  const { state } = ready.publication;
  const mayChange = useMayChange();
  const { act, isBusy } = useAct();
  const sure = useSure();
  const hasReaders = onBlog(ready.posts) > 0;
  const [choice, setChoice] = useState<Choice>("stay");
  const [error, setError] = useState<string | null>(null);
  const { value, changed, isChanged, theirs, set, reset } = useEdits(
    "publication",
    {
      name: state.name ?? "",
      tagline: state.tagline ?? "",
      slug: state.slug ?? "",
      language: state.language ?? "en",
      timezone: state.timezone ?? "UTC",
      styleGuide: state.styleGuide ?? "",
    },
  );
  const { timezone } = changed;
  const end = useMemo(
    () =>
      timezone === undefined
        ? null
        : after(ready, changes.updateSettings({ timezone })),
    [ready, timezone],
  );
  const found = useSlotMoves(end);
  const change = (part: Partial<typeof value>) => {
    set(part);
    setError(null);
  };
  const meanwhile = (key: keyof typeof value) => meanwhileSays(theirs[key]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!isChanged) return;
    const isAlong = choice === "along" && found.canMove > 0;
    const send = (options?: SettingsOptions) => {
      let isUsed = false;
      const sent = act(
        () =>
          isAlong
            ? ready.actions.replan({ settings: changed }, found.seen, options)
            : ready.actions.updateSettings(changed, options),
        {
          done: `The settings are saved.${movedSays(found, choice)}`,
          refused(refusal) {
            isUsed = refusal.code === "USED_BEFORE";
            if (!isUsed) setError(wordsOf(refusal));
          },
        },
      );
      return sent.then((answer) => ({ answer, isUsed }));
    };
    let { answer, isUsed } = await send();
    if (isUsed) {
      // Never by itself: links of others would lead here.
      const isWanted = await sure({
        title: "Take this address over?",
        says: [
          `Another publication’s blog was at “${changed.slug ?? ""}” before, and links to its articles are still out there.`,
          hasReaders
            ? "Those links lead to your blog from now on, and whoever follows one doesn’t find the article they wanted."
            : "Those links go on leading to that blog until your first article is out. From then on they lead to yours, and whoever follows one doesn’t find the article they wanted.",
        ],
        yes: "Take it over",
      });
      if (!isWanted) {
        return setError(
          "Nothing was saved. Choose another address for the blog.",
        );
      }
      ({ answer, isUsed } = await send({ takeOver: true }));
    }
    if (answer.ok) {
      reset();
      setChoice("stay");
    }
  }

  const languages = LANGUAGES.some(([code]) => code === value.language)
    ? LANGUAGES
    : ([[value.language, value.language], ...LANGUAGES] as const);
  return (
    <Part
      id="publication"
      title="Publication"
      about="Its name, its clock and its voice."
    >
      <div className="mh-with-front">
        <form
          className="grid max-w-160 content-start gap-4"
          noValidate
          onSubmit={(event) => void save(event)}
        >
          <fieldset className="contents" disabled={!mayChange || isBusy}>
            <Field
              label="Name"
              value={value.name}
              hint={meanwhile("name") ?? undefined}
              error={value.name.trim() === "" ? "Give it a name." : null}
              autoComplete="off"
              onChange={(event) => change({ name: event.target.value })}
            />
            <Field
              label="In one sentence"
              hint={
                meanwhile("tagline") ??
                "What it is about. The blog shows it, and the AI knows it."
              }
              value={value.tagline}
              autoComplete="off"
              onChange={(event) => change({ tagline: event.target.value })}
            />
            <Field
              label="Address of the blog"
              hint={
                meanwhile("slug") ??
                "Lowercase letters, digits and hyphens. It is part of the address of every post on the blog."
              }
              value={value.slug}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => change({ slug: event.target.value })}
            />
            {changed.slug !== undefined ? (
              <LinksMove />
            ) : (
              ready.blogAddress !== null && (
                <p className="-mt-2 text-mh-sm wrap-anywhere">
                  Readers find it at{" "}
                  <a
                    className="mh-link"
                    href={ready.blogAddress}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {ready.blogAddress}
                  </a>
                </p>
              )
            )}
            <Field
              as="select"
              label="Language"
              hint={meanwhile("language") ?? "What you publish in."}
              value={value.language}
              onChange={(event) => change({ language: event.target.value })}
            >
              {languages.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </Field>
            <Field
              as="select"
              label="Time zone"
              hint={
                meanwhile("timezone") ??
                "Slots and all times are on this clock, for everybody."
              }
              value={value.timezone}
              onChange={(event) => change({ timezone: event.target.value })}
            >
              {!TIMEZONES.includes(value.timezone) && (
                <option value={value.timezone}>{value.timezone}</option>
              )}
              {ZONES}
            </Field>
            {timezone !== undefined && (
              <div className="mh-notes">
                <OtherClock timezone={timezone} />
                <SlotMoves found={found} choice={choice} onChoose={setChoice} />
              </div>
            )}
            <Field
              as="textarea"
              label="Style guide"
              hint={
                meanwhile("styleGuide") ??
                "How you write: whom you address, which words you avoid, how you spell. The AI keeps to it, and “Check the text” compares with it."
              }
              rows={8}
              value={value.styleGuide}
              onChange={(event) => change({ styleGuide: event.target.value })}
            />
            {theirs.styleGuide !== undefined && theirs.styleGuide !== "" && (
              <details className="mh-more">
                <summary>Read the other version</summary>
                <p className="mt-2 max-h-60 overflow-y-auto rounded-mh-page bg-mh-wash p-3 text-mh-sm wrap-anywhere whitespace-pre-wrap">
                  {theirs.styleGuide}
                </p>
              </details>
            )}
            <p role="alert" className="font-semibold text-mh-red empty:-mt-4">
              {error}
            </p>
          </fieldset>
          {mayChange && (
            <Save
              isChanged={isChanged}
              isBusy={isBusy}
              why={value.name.trim() === "" ? "It needs a name." : null}
              onReset={() => {
                reset();
                setError(null);
              }}
            />
          )}
        </form>
        <BlogFront
          name={value.name}
          tagline={value.tagline}
          language={value.language}
          timezone={value.timezone}
        />
      </div>
    </Part>
  );
}

/** What the slots and the times on the screen do. */
function OtherClock({ timezone }: { timezone: string }) {
  const { times, publication } = useRoom();
  const now = useMinute();
  const other = timesIn(timezone);
  const { slots } = publication;
  return (
    <p>
      It is {times.clock(now)} in {times.city} and {other.clock(now)} in{" "}
      {other.city}. Every time in Masthead is shown on the new clock then.
      {slots.length > 0 &&
        ` The ${slots.length === 1 ? "weekly slot keeps its" : `${slots.length} weekly slots keep their`} time of day, on the clock of ${other.city}.`}
    </p>
  );
}

const onBlog = (posts: readonly PostDoc[]) =>
  posts.filter(
    ({ state }) =>
      state.offBlogAt === null &&
      state.deliveries.some(
        ({ channelId, status }) => channelId === "blog" && status === "SENT",
      ),
  ).length;

/** Addresses that are out in the world. */
function LinksMove() {
  const count = onBlog(useReady().posts);
  if (count === 0) return null;
  return (
    <p className="mh-notes">
      {postCount(count)} {count === 1 ? "is" : "are"} on the blog under the old
      address. Links to {count === 1 ? "it" : "them"} go on working: they lead
      on to the new address, unless another publication takes the old one over.
      Feed readers show all articles as new.
    </p>
  );
}
