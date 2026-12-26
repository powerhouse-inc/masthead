/** The ways through an open post: its tabs, and to whatever something means. */
import { useCallback, useState, type RefObject } from "react";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { placesOf } from "../../lib/places.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { idIn, isPlace, type Field } from "../../lib/words.js";
import { useToaster } from "../../ui/index.js";
import type { Draft } from "./draft.js";
import { focusAt, readGoal, type Goal } from "./goal.js";
import { tabId } from "./Places.js";
import { partOf } from "./reading.js";
import { fieldOf } from "./typed.js";
import type { Reading } from "./use-reading.js";

/** The open tab, which the address follows, so a reload comes back to it. */
export function useTab(post: PostDoc, asked: string | null) {
  const [chosen, setChosen] = useState(asked);
  const [before, setBefore] = useState(asked);
  if (asked !== before) {
    setBefore(asked);
    setChosen(asked);
  }
  const places = placesOf(post.state);
  const open =
    places.find(({ channelId }) => channelId === chosen) ?? places.at(0);
  const choose = useCallback(
    (channelId: string) => {
      setChosen(channelId);
      window.history.replaceState(
        window.history.state,
        "",
        hrefOf("post", post.id, channelId),
      );
    },
    [post.id],
  );
  return [open ?? null, choose] as const;
}

export function useWays({
  draft,
  page,
  reading,
  openId,
  settled,
  choose,
  setWhose,
  onText,
  onReview,
}: {
  draft: Draft;
  page: RefObject<HTMLElement | null>;
  reading: Reading;
  openId: string | null;
  /** The post as it is on the screen, once the typing pauses. */
  settled: PostDoc;
  choose: (channelId: string) => void;
  /** Whose new words are to stand out. */
  setWhose: (person: string | null) => void;
  /** Shows the text, where a phone shows something else. */
  onText: () => void;
  /** The same for the review. */
  onReview: () => void;
}) {
  const room = useRoom();
  const { say } = useToaster();
  const me = room.me.id;
  /** To a text that these people have changed. */
  const show = useCallback(
    (field: Field, by: readonly string[]) => {
      if (isPlace(field)) choose(idIn(field));
      onText();
      setWhose(by.find((id) => id !== me) ?? null);
      if (field !== "body") return;
      const now = draft.view();
      const places = placesOf(now.post.state);
      const showing = places.filter(
        (one) => fieldOf(one, now.words) === "body",
      );
      if (!showing.some((one) => one.channelId === openId)) {
        if (showing.length > 0) choose(showing[0].channelId);
      }
    },
    [draft, choose, setWhose, onText, me, openId],
  );

  /** Marks the new words of one person, and goes to the first of them. */
  const showWriter = useCallback(
    (person: string | null) => {
      setWhose(person);
      if (person === null) return;
      const part = partOf(person, reading, settled);
      if (part) reading.go(part);
      else {
        const who = person === me ? "you" : room.shortName(person);
        say({ text: `None of the new words are by ${who}.` });
      }
    },
    [reading, settled, me, room, say, setWhose],
  );
  /** To what stands in the way, on a phone in another view. */
  const firstId = placesOf(settled.state).at(0)?.channelId ?? null;
  const goTo = useCallback(
    (goal: Goal) => {
      const { channelId, part } = readGoal(goal);
      const isField = channelId === null && part !== "title";
      const tab = isField ? firstId : channelId;
      if (tab !== null) choose(tab);
      onText();
      if (part === null) {
        const button = document.getElementById(tabId(tab ?? ""));
        button?.scrollIntoView({ block: "center" });
        button?.focus();
      } else if (page.current) focusAt(page.current, part, channelId);
    },
    [choose, firstId, onText, page],
  );

  /** To the review, and there to the button that leads on. */
  const goOn = useCallback(() => {
    onReview();
    // On a phone it is in another view.
    requestAnimationFrame(() => {
      const next = page.current?.querySelector<HTMLElement>(
        ".mh-cx-review [data-verdict]",
      );
      const button = next?.querySelector<HTMLElement>(
        "button:not([aria-disabled=true])",
      );
      const isOut = page.current?.querySelector<HTMLElement>(
        ".mh-cx-review h2[tabindex]",
      );
      (button ?? next ?? isOut)?.focus();
    });
  }, [onReview, page]);

  return { show, showWriter, goTo, goOn };
}
