/** The website of one's own that shows the blog: set it, test it, take it away. */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  Answer,
  SavedSite,
  Site,
  SiteChoice,
} from "../../lib/newsroom.js";
import { curly } from "../../lib/time.js";
import { useEdits } from "../../lib/use-edits.js";
import { useMounted } from "../../lib/use-mounted.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
  wordsOf,
} from "../../lib/use-newsroom.js";
import {
  callSays,
  choiceOf,
  hostOfSite,
  linksSay,
  testStands,
} from "../../lib/website.js";
import { Button, Field, useSure } from "../../ui/index.js";
import { CopyAddress } from "../integrations/CopyAddress.js";
import { PublishingNotes } from "../PublishingNotes.js";
import { Part, Save } from "./Part.js";
import { useMayChange } from "./use-may.js";

export function WebsitePart() {
  const { actions } = useReady();
  const [site, setSite] = useState<Site | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const isHere = useMounted();
  const load = useCallback(
    () =>
      actions.site().then((answer) => {
        if (!isHere()) return answer;
        if (answer.ok) setSite(answer.value);
        setWhy(answer.ok ? null : wordsOf(answer.error));
        return answer;
      }),
    [actions, isHere],
  );
  useEffect(() => void load(), [load]);
  return (
    <Part
      id="website"
      title="Your own website"
      about="Your own website shows your blog. Links go there."
    >
      {site ? (
        <Website site={site} onSite={setSite} load={load} />
      ) : (
        <div role="status">
          <p>{why ?? "Loading"}</p>
          {why !== null && (
            <Button onClick={() => void load()}>Try again</Button>
          )}
        </div>
      )}
    </Part>
  );
}

const serverTime = (offset: number) => Date.now() + offset;

/** So long, a test waits for what becomes of the first call. */
const TEST_MS = 25_000;

function Website({
  site,
  onSite,
  load,
}: {
  site: Site;
  onSite: (site: Site) => void;
  load: () => Promise<Answer<Site>>;
}) {
  const { actions, offset } = useReady();
  const room = useRoom();
  const now = useMinute();
  const mayChange = useMayChange();
  const { act, isBusy } = useAct();
  const sure = useSure();
  const isHere = useMounted();
  const { value, isChanged, set, reset } = useEdits("website", {
    address: site.address ?? "",
    refreshUrl: site.refreshUrl ?? "",
  });
  const [wrong, setWrong] = useState<{ at: string; says: string } | null>(null);
  const [made, setMade] = useState<Pick<SavedSite, "secret" | "warning">>();
  const [test, setTest] = useState<string | null>(null);
  const [isTesting, setTesting] = useState(false);
  const choice = choiceOf(value.address, value.refreshUrl);
  const links = linksSay(site.address, choice.address);
  const isSet = site.address !== null || Boolean(site.refreshUrl);
  const call = callSays(site, room, now);

  async function save(
    next: SiteChoice,
    done: string,
    options?: { newSecret: boolean },
  ): Promise<Answer<SavedSite>> {
    setWrong(null);
    setTest(null);
    const answer = await act(() => actions.setSite(next, options), {
      done,
      refused: (refusal) =>
        setWrong({ at: refusal.code, says: curly(wordsOf(refusal)) }),
    });
    if (answer.ok && isHere()) {
      const { secret, warning, ...rest } = answer.value;
      onSite(rest);
      // One that nobody has copied yet stays until another one takes its place.
      setMade((before) => ({
        warning,
        secret: secret ?? (rest.refreshUrl ? (before?.secret ?? null) : null),
      }));
    }
    return answer;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!isChanged) return;
    const done = choice.address
      ? `Links go to ${hostOfSite(choice.address)} from now on.`
      : "The addresses are saved.";
    if ((await save(choice, done)).ok) reset();
  }

  /** The same addresses once more: Masthead opens the site, and calls it. */
  async function tryIt() {
    setTest(null);
    setWrong(null);
    setTesting(true);
    // Somebody may have saved others since this page has read them.
    const latest = await load();
    const since = serverTime(offset) - 1000;
    if (latest.ok) {
      const { address, refreshUrl } = latest.value;
      const answer = await actions.setSite({ address, refreshUrl });
      if (answer.ok) await follow(answer.value, since);
      else if (isHere()) setTest(curly(wordsOf(answer.error)));
    } else if (isHere()) setTest(wordsOf(latest.error));
    if (isHere()) setTesting(false);
  }
  async function follow({ warning, refreshUrl }: SavedSite, since: number) {
    if (isHere()) setMade((before) => ({ secret: null, ...before, warning }));
    if (!refreshUrl) {
      setTest(
        warning
          ? null
          : "Masthead calls nothing, since there is no address to call. Open an article on your website to see whether it shows it.",
      );
      return;
    }
    for (const end = performance.now() + TEST_MS; isHere();) {
      const answer = await load();
      const stands = answer.ok ? testStands(answer.value, since) : "nothing";
      if (stands === "over") return;
      if (performance.now() > end) {
        setTest(
          stands === "calling"
            ? "Your website hasn’t answered yet. Look here again in a minute."
            : "Nothing was called. Masthead calls your website from the first article on, so test it again then.",
        );
        return;
      }
      await new Promise((go) => setTimeout(go, 1500));
    }
  }

  async function takeAway() {
    const says = linksSay(site.address, null);
    const isWanted = await sure({
      title: "Take the website away?",
      says: [
        ...(says ? [says] : []),
        "Masthead doesn’t call it any more, and its secret is deleted.",
      ],
      yes: "Take it away",
    });
    if (!isWanted) return;
    const none = { address: null, refreshUrl: null };
    const { ok } = await save(none, "Links go to the built-in blog again.");
    if (ok) reset();
  }
  async function renew() {
    const isWanted = await sure({
      title: "Make a new secret?",
      says: [
        "The old one ends at once. Until your website has the new one, it can’t tell that a call comes from Masthead.",
      ],
      yes: "Make a new secret",
    });
    const { address, refreshUrl } = site;
    if (isWanted) {
      await save({ address, refreshUrl }, "There is a new secret.", {
        newSecret: true,
      });
    }
  }

  return (
    <div className="grid max-w-160 content-start gap-4">
      <p className="wrap-anywhere">
        {site.address === null
          ? "Masthead has a blog built in, and readers find it at "
          : `Links lead to ${hostOfSite(site.address)}. The built-in blog goes on beside it, at `}
        <a
          className="mh-link"
          href={site.blogAddress}
          target="_blank"
          rel="noreferrer"
        >
          {site.blogAddress}
        </a>
        . It opens once the first article is out.
      </p>
      <PublishingNotes onlyAddress />
      {!mayChange && site.address === null && (
        <p>There is no website of your own yet.</p>
      )}
      {mayChange && (
        <form
          className="grid gap-4"
          noValidate
          onSubmit={(event) => void submit(event)}
        >
          <fieldset className="contents" disabled={isBusy}>
            <Field
              label="Where an article is on your website"
              hint="Write {slug} where the article’s own part goes, such as https://blog.example.com/{slug}"
              value={value.address}
              error={wrong?.at === "SITE_ADDRESS" ? wrong.says : null}
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => {
                set({ address: event.target.value });
                setWrong(null);
              }}
            />
            <Field
              label="Address to call after a change"
              hint="Masthead calls it when an article goes out, changes or is taken down, so that your website shows it at once. You can leave it empty."
              value={value.refreshUrl}
              error={wrong?.at === "REFRESH_URL" ? wrong.says : null}
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => {
                set({ refreshUrl: event.target.value });
                setWrong(null);
              }}
            />
            {isChanged && links && <p className="mh-notes">{links}</p>}
            {wrong && !["SITE_ADDRESS", "REFRESH_URL"].includes(wrong.at) && (
              <p role="alert" className="font-semibold text-mh-red">
                {wrong.says}
              </p>
            )}
          </fieldset>
          <Save
            isChanged={isChanged}
            isBusy={isBusy}
            onReset={() => {
              reset();
              setWrong(null);
            }}
          />
        </form>
      )}
      {made?.secret && (
        <CopyAddress
          label="The secret for your website"
          hint="Copy it now: it is never shown again. With it, your website can tell that a call comes from Masthead."
          address={made.secret}
        />
      )}
      {made?.warning && (
        <p className="mh-notes" data-look="red">
          {curly(made.warning)}
        </p>
      )}
      {call && (
        <p className={call.isBad ? "mh-notes" : "text-mh-sm"} data-look="red">
          {call.text}
        </p>
      )}
      <p role="status" className="text-mh-sm empty:hidden">
        {test}
      </p>
      {mayChange && isSet && (
        <div className="flex flex-wrap gap-2">
          <Button
            busy={isTesting || isBusy}
            busyLabel="Testing"
            why={isChanged ? "Save the changes first." : null}
            onClick={() => void tryIt()}
          >
            Test it
          </Button>
          {site.refreshUrl && (
            <Button busy={isBusy || isTesting} onClick={() => void renew()}>
              Make a new secret
            </Button>
          )}
          <Button
            look="quiet"
            busy={isBusy || isTesting}
            onClick={() => void takeAway()}
          >
            Take it away
          </Button>
        </div>
      )}
      <HowToBuild blogAddress={site.blogAddress} />
    </div>
  );
}

function HowToBuild({ blogAddress }: Pick<Site, "blogAddress">) {
  const origin = URL.parse(blogAddress)?.origin;
  return (
    <details className="mh-more">
      <summary>How to build one</summary>
      <div className="mt-2 grid gap-2 text-mh-sm">
        <p>
          Whoever builds your website asks Masthead for the articles, with their
          text, their images and their summaries. No sign-in is needed, and only
          what is out is there. The file docs/blog-api.md in Masthead’s project
          has all of it, with a whole website as an example.
        </p>
        {origin && (
          <CopyAddress
            label="Where to ask"
            address={`${origin}/graphql/masthead-blog`}
          />
        )}
        <p>
          Teasers wait until your website shows the article, for ten minutes at
          most. Then Masthead asks an editor.
        </p>
      </div>
    </details>
  );
}
