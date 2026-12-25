/** The publication's settings and the pretended AI, in memory. */
import { generateId, type Action } from "document-model";
import { Publication } from "../../../document-models/publication/index.js";
import { lacksMainPlace } from "../../../document-models/shared/checks.js";
import { can, type Action as Doing } from "../../../lib/roles.js";
import { answer, fail } from "./memory-actions.js";
import type { Memory } from "./memory-newsroom.js";
import type { AiActions, ChannelUse, PublicationActions } from "./newsroom.js";

const { actions } = Publication;

export function publicationActions(memory: Memory): PublicationActions {
  const change = <T>(doing: Doing, value: T, ...steps: Action[]) =>
    answer(memory, () => {
      if (!can(memory.me().role, doing, false)) {
        throw fail("FORBIDDEN");
      }
      memory.changePublication(...steps);
      return value;
    });
  const done = undefined;
  return {
    updateSettings: (input) =>
      change("manageSettings", done, actions.updateSettings(input)),
    setReviewRules: (input) =>
      change("manageSettings", done, actions.setReviewRules(input)),
    setAiSettings: (input) =>
      change("manageSettings", done, actions.setAiSettings(input)),
    saveSlot: ({ id = generateId(), ...slot }) =>
      change("manageSlots", id, actions.saveSlot({ id, ...slot })),
    removeSlot: (id) => change("manageSlots", done, actions.removeSlot({ id })),
    savePreset: ({ id = generateId(), ...preset }) =>
      change("manageSlots", id, actions.savePreset({ id, ...preset })),
    removePreset: (id) =>
      change("manageSlots", done, actions.removePreset({ id })),
    addChannel(moduleId, name) {
      const id = generateId();
      const action = actions.saveChannel({ id, moduleId, name });
      return change("manageChannels", id, action);
    },
    renameChannel(id, name) {
      const moduleId = memory.channel(id)?.moduleId ?? "";
      const action = actions.saveChannel({ id, moduleId, name });
      return change("manageChannels", done, action);
    },
    setChannelEnabled: (id, enabled) =>
      change(
        "manageChannels",
        done,
        actions.setChannelEnabled({ id, enabled }),
      ),
    connectChannel(id) {
      const accountLabel = memory.channel(id)?.accountLabel ?? "@putright";
      const connected = { id, state: "CONNECTED", accountLabel } as const;
      const action = actions.setChannelConnection(connected);
      return change("manageChannels", { account: accountLabel }, action);
    },
    signInToChannel(id) {
      // Nobody comes back from a pretended page, so it is done at once.
      const action = actions.setChannelConnection({ id, state: "CONNECTED" });
      const address = `https://sign-in.example/${id}`;
      return change("manageChannels", { address }, action);
    },
    testChannel: (id) =>
      answer(memory, () => {
        const channel = memory.channel(id);
        if (channel?.connectionState !== "CONNECTED") {
          const name = channel?.name ?? "This channel";
          throw fail("REFUSED", `${name} needs a new sign-in.`);
        }
        return { account: channel.accountLabel ?? null };
      }),
    disconnectChannel(id) {
      const action = actions.setChannelConnection({
        id,
        state: "DISCONNECTED",
      });
      return change("manageChannels", done, action);
    },
    channelUse: (id) => answer(memory, () => useOf(memory, id)),
    removeChannel: (id) =>
      change("manageChannels", done, actions.removeChannel({ id })),
    addMember({ address, name, role }) {
      const input = { id: address.trim().toLowerCase(), name, role };
      const action = actions.addMember({ ...input, at: memory.iso() });
      return change("manageMembers", done, action);
    },
    setMemberRole: (id, role) =>
      change("manageMembers", done, actions.setMemberRole({ id, role })),
    renameMember: (id, name) =>
      change("manageMembers", done, actions.renameMember({ id, name })),
    removeMember: (id) =>
      change("manageMembers", done, actions.removeMember({ id })),
  };
}

/** A post in one of these has said all it will. */
const FINISHED = new Set(["PUBLISHED", "ARCHIVED"]);

function useOf(memory: Memory, channelId: string): ChannelUse {
  const goesThere = (places: readonly { channelId: string }[]) =>
    places.some((place) => place.channelId === channelId);
  const { presets } = memory.publication().state;
  return {
    presets: presets
      .filter(({ destinations }) => goesThere(destinations))
      .map(({ id, name, destinations }) => {
        const kept = destinations.filter(
          (place) => place.channelId !== channelId,
        );
        // As the reducer does it.
        const disappears = kept.length === 0 || lacksMainPlace(kept);
        return { id, name, disappears };
      }),
    postIds: memory
      .posts()
      .filter(
        ({ state }) =>
          !FINISHED.has(state.status) && goesThere(state.destinations),
      )
      .map(({ id }) => id),
  };
}

export const aiActions = (memory: Memory): AiActions => ({
  findIdeas: () =>
    answer(memory, async () => {
      await memory.wait();
      await memory.wait();
      const had = new Set(memory.posts().map(({ state }) => state.title));
      return memory.ideas().filter((title) => !had.has(title));
    }),
});
