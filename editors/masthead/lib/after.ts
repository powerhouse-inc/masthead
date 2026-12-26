/**
 * The publication as a change would leave it, before anybody makes the change.
 * The document's own reducer makes it, on a copy, so that no screen has a second
 * idea of what a change does or whether it is allowed.
 */
import type { Action } from "document-model";
import { Publication } from "../../../document-models/publication/index.js";
import type { PublicationState, Ready } from "./newsroom.js";
import { refusalOf } from "./refusals.js";
import { roomOf, type Room } from "./room.js";
import { rulesOf } from "./standing.js";

/** What can be tried, by the names of the document's operations. */
export const changes = Publication.actions;

export type After =
  | { ok: true; room: Room }
  | { ok: false; /** For people. */ why: string };

interface Logged {
  operations: { global: { error?: string; errorName?: string }[] };
}

export function after(
  ready: Pick<Ready, "publication" | "me" | "modules">,
  ...steps: Action[]
): After {
  const { publication, me, modules } = ready;
  const { reducer, utils } = Publication;
  let document = utils.createDocument({
    global: structuredClone(publication.state),
  });
  for (const step of steps) {
    document = reducer(document, step);
    const { operations } = document as unknown as Logged;
    const { error, errorName } = operations.global.at(-1) ?? {};
    if (error !== undefined && error !== "") {
      return {
        ok: false,
        why: refusalOf({ name: errorName ?? error }).message,
      };
    }
  }
  const state: PublicationState = document.state.global;
  const role = state.members.find(({ id }) => id === me.id)?.role ?? me.role;
  return {
    ok: true,
    room: roomOf({
      publication: { id: publication.id, state },
      me: { ...me, role },
      rules: rulesOf(state),
      modules,
    }),
  };
}
