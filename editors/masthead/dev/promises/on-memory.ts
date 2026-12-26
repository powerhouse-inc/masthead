/** The newsroom in memory, for the promises. */
import type { Action } from "document-model";
import { Publication } from "../../../../document-models/publication/index.js";
import { modules } from "../../../../integrations/registry.js";
import { PEOPLE } from "../../../../subgraphs/masthead-api/testing.js";
import { createMemoryNewsroom } from "../../lib/memory-newsroom.js";
import { applied } from "../../lib/memory-posts.js";
import { pageOf, type World } from "./world.js";

const { actions, reducer, utils } = Publication;

export const onMemory: World = {
  open() {
    const at = new Date(Date.now() - 60_000).toISOString();
    const member = (
      id: string,
      name: string,
      role: "EDITOR" | "AUTHOR",
    ): Action => actions.addMember({ id, name, role, at });
    const publication = [
      actions.setUp({
        ...{ driveId: "drive", name: "The Daily", slug: "the-daily", at },
        ...{ timezone: "Europe/Berlin", language: "en" },
        owner: { id: PEOPLE.admin, name: "Ada" },
      }),
      member(PEOPLE.editor, "Eli", "EDITOR"),
      member(PEOPLE.author, "Bo", "AUTHOR"),
      member(PEOPLE.reader, "Rae", "AUTHOR"),
    ].reduce(
      (document, action) => applied(reducer, document, action),
      utils.createDocument(),
    );
    const room = createMemoryNewsroom({
      ...{ publication, posts: [], me: PEOPLE.admin, modules },
    });
    const page = (address: string) => {
      const newsroom = room.deskOf(address);
      const catchUp = () => Promise.resolve();
      const setOnline = (isOnline: boolean) => newsroom.setOnline(isOnline);
      return pageOf({ address, newsroom, setOnline, catchUp });
    };
    return Promise.resolve({
      ada: page(PEOPLE.admin),
      eli: page(PEOPLE.editor),
      bo: page(PEOPLE.author),
      rae: page(PEOPLE.reader),
    });
  },
};
