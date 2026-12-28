/** The newsroom in memory, for the promises. */
import type { Action } from "document-model";
import { Publication } from "../../../../document-models/publication/index.js";
import { modules } from "../../../../integrations/registry.js";
import { PEOPLE } from "../../../../subgraphs/masthead-api/testing.js";
import {
  createMemoryNewsroom,
  type MemoryNewsroom,
} from "../../lib/memory-newsroom.js";
import { applied } from "../../lib/memory-posts.js";
import { IDEAS } from "../sample-publication.js";
import { SAMPLE_AI } from "../sample-ai.js";
import { pageOf, value, type World } from "./world.js";

const { actions, reducer, utils } = Publication;

let room: MemoryNewsroom;
const USED = "the-old-daily";
const NO_KEYS = {
  ...{ description: null, signIn: false, callbackAddress: null },
  fields: [],
};

let skip = (_: number) => {};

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
    room = createMemoryNewsroom({
      ...{ publication, posts: [], me: PEOPLE.admin, modules },
      usedBefore: [USED],
      forms: { webhook: NO_KEYS },
      ...{ ideas: IDEAS, ai: SAMPLE_AI },
    });
    skip = (time) => room.skip(time);
    const page = (address: string) => {
      const newsroom = room.deskOf(address);
      const catchUp = () => Promise.resolve();
      const setOnline = (isOnline: boolean) => newsroom.setOnline(isOnline);
      const loseNextAnswer = () => newsroom.loseNextAnswer();
      return pageOf({
        ...{ address, newsroom, setOnline, catchUp, loseNextAnswer },
      });
    };
    return Promise.resolve({
      ada: page(PEOPLE.admin),
      eli: page(PEOPLE.editor),
      bo: page(PEOPLE.author),
      rae: page(PEOPLE.reader),
    });
  },
  usedBefore: () => Promise.resolve(USED),
  outside: {
    async connect(channelId) {
      const { actions } = room.snapshot();
      await value(actions.connectChannel(channelId, {}));
    },
    says: (what) => room.setFate(what),
    setPublishing: (isOn) => room.setPublishing(isOn),
    settle() {
      // The main post first, and then what waits for its link.
      for (let round = 0; round < 4; round++) {
        room.tick();
        room.skip(2000);
      }
      return Promise.resolve();
    },
    arrived: () => room.arrived(),
  },
  finishVideos: () => Promise.resolve(skip(60_000)),
};
