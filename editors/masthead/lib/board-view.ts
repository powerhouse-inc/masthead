/**
 * What somebody has chosen to see on the board. It is kept in the address, so a
 * reload, Back and a link sent to a colleague show the same.
 */
import { hrefOf } from "./place.js";

export interface BoardView {
  /** Words of a title, as they were typed. */
  find: string;
  /** The ids of a channel and of a writer. Null for all. */
  channel: string | null;
  person: string | null;
  /** As `tagKey` writes it. */
  tag: string | null;
  /** What the person who opens it has to deal with, as on their Desk. */
  needsMe: boolean;
  /** Everything that ever went out, not just the last two weeks. */
  showsOlder: boolean;
  showsArchived: boolean;
}

export const PLAIN_VIEW: BoardView = {
  find: "",
  channel: null,
  person: null,
  tag: null,
  needsMe: false,
  showsOlder: false,
  showsArchived: false,
};

const YES = "yes";
const ME = "me";

export function viewIn(search = ""): BoardView {
  const chosen = new URLSearchParams(search);
  const one = (name: string) => chosen.get(name) || null;
  return {
    find: chosen.get("find") ?? "",
    channel: one("channel"),
    person: one("by"),
    tag: one("tag"),
    needsMe: chosen.get("needs") === ME,
    showsOlder: chosen.get("older") === YES,
    showsArchived: chosen.get("archived") === YES,
  };
}

export function hrefOfBoard({
  find,
  channel,
  person,
  tag,
  needsMe,
  showsOlder,
  showsArchived,
}: BoardView): string {
  const chosen = Object.entries({
    find,
    channel,
    by: person,
    tag,
    needs: needsMe ? ME : null,
    older: showsOlder ? YES : null,
    archived: showsArchived ? YES : null,
  }).flatMap(([name, value]) => (value ? [[name, value]] : []));
  const search = new URLSearchParams(chosen).toString();
  return search === "" ? hrefOf("board") : `${hrefOf("board")}?${search}`;
}
