/** The publication's settings and the pretended AI, in memory. */
import { generateId, type Action } from "document-model";
import { Publication } from "../../../document-models/publication/index.js";
import { lacksMainPlace } from "../../../document-models/shared/checks.js";
import { newChannel } from "../../../lib/new-channel.js";
import { can, type Action as Doing } from "../../../lib/roles.js";
import {
  languageTag,
  timezoneName,
  walletAddress,
} from "../../../lib/typed.js";
import { answer, fail } from "./memory-actions.js";
import type { Memory } from "./memory-newsroom.js";
import { Refused } from "./memory-posts.js";
import type { AiActions, ChannelUse, PublicationActions } from "./newsroom.js";

const { actions } = Publication;

/** The id for something to save. It has to exist, or to be a new one. */
function savedId(
  id: string | undefined,
  existing: readonly { id: string }[],
  name: "SlotNotFound" | "PresetNotFound",
): string {
  if (id === undefined) return generateId();
  if (existing.some((one) => one.id === id)) return id;
  throw new Refused(name);
}

export function publicationActions(memory: Memory): PublicationActions {
  /** For those whose role allows it, the task, and what it ends in. */
  const allowed = <T>(doing: Doing, task: () => T) =>
    answer(memory, () => {
      if (!can(memory.me().role, doing, false)) throw fail("FORBIDDEN");
      return task();
    });
  const change = (doing: Doing, step: () => Action) =>
    allowed(doing, () => memory.changePublication(step()));
  const state = () => memory.publication().state;
  const channelOf = (id: string) => {
    const channel = memory.channel(id);
    if (!channel) throw new Refused("ChannelNotFound");
    return channel;
  };
  return {
    updateSettings: (input) =>
      change("manageSettings", () => {
        const { timezone, language } = input;
        if (timezone != null && timezoneName(timezone) === null) {
          const message =
            "This time zone isn’t known. Choose one such as Europe/Berlin.";
          throw fail("INVALID", message);
        }
        const tag = language == null ? language : languageTag(language);
        if (language != null && tag === null) {
          const message =
            "This language isn’t known. Choose one by its code, such as en or de-DE.";
          throw fail("INVALID", message);
        }
        return actions.updateSettings({ ...input, language: tag });
      }),
    setReviewRules: (input) =>
      change("manageSettings", () => actions.setReviewRules(input)),
    setAiSettings: (input) =>
      change("manageSettings", () => actions.setAiSettings(input)),
    saveSlot: ({ id: old, ...slot }) =>
      allowed("manageSlots", () => {
        const id = savedId(old, state().slots, "SlotNotFound");
        memory.changePublication(actions.saveSlot({ id, ...slot }));
        return id;
      }),
    removeSlot: (id) => change("manageSlots", () => actions.removeSlot({ id })),
    savePreset: ({ id: old, ...preset }) =>
      allowed("manageSlots", () => {
        const id = savedId(old, state().presets, "PresetNotFound");
        memory.changePublication(actions.savePreset({ id, ...preset }));
        return id;
      }),
    removePreset: (id) =>
      change("manageSlots", () => actions.removePreset({ id })),
    addChannel: (moduleId, name, address) =>
      allowed("manageChannels", () => {
        const module = memory.module(moduleId);
        if (!module) {
          const message =
            "There is no such integration here. Choose one from the list.";
          throw fail("INVALID", message);
        }
        const start = newChannel(module, address);
        if ("code" in start) throw fail("INVALID", start.message);
        const id = generateId();
        const { settings, isReady } = start;
        memory.changePublication(
          actions.saveChannel({ id, moduleId, name, settings }),
          ...(isReady
            ? [actions.setChannelConnection({ id, state: "CONNECTED" })]
            : []),
        );
        return id;
      }),
    renameChannel: (id, name) =>
      change("manageChannels", () => {
        const { moduleId } = channelOf(id);
        return actions.saveChannel({ id, moduleId, name });
      }),
    setChannelEnabled: (id, enabled) =>
      change("manageChannels", () =>
        actions.setChannelEnabled({ id, enabled }),
      ),
    connectChannel: (id) =>
      allowed("manageChannels", () => {
        const account = channelOf(id).accountLabel ?? "@putright";
        const connected = { id, state: "CONNECTED" } as const;
        memory.changePublication(
          actions.setChannelConnection({ ...connected, accountLabel: account }),
        );
        return { account };
      }),
    signInToChannel: (id) =>
      allowed("manageChannels", () => {
        // Nobody comes back from a pretended page, so it is done at once.
        const connected = { id, state: "CONNECTED" } as const;
        memory.changePublication(actions.setChannelConnection(connected));
        return { address: `https://sign-in.example/${id}` };
      }),
    testChannel: (id) =>
      allowed("manageChannels", () => {
        const { connectionState, name, accountLabel } = channelOf(id);
        if (connectionState !== "CONNECTED") {
          throw fail("REFUSED", `${name} needs a new sign-in.`);
        }
        return { account: accountLabel ?? null };
      }),
    disconnectChannel: (id) =>
      change("manageChannels", () =>
        actions.setChannelConnection({ id, state: "DISCONNECTED" }),
      ),
    channelUse: (id) =>
      allowed("manageChannels", () => useOf(memory, channelOf(id).id)),
    removeChannel: (id) =>
      change("manageChannels", () => actions.removeChannel({ id })),
    addMember: ({ address, name, role }) =>
      change("manageMembers", () => {
        const id = walletAddress(address);
        if (id === null) {
          const message =
            "Enter the person’s wallet address: 0x, then 40 digits and letters from a to f.";
          throw fail("INVALID", message);
        }
        return actions.addMember({ id, name, role, at: memory.iso() });
      }),
    setMemberRole: (id, role) =>
      change("manageMembers", () => actions.setMemberRole({ id, role })),
    renameMember: (id, name) =>
      change("manageMembers", () => actions.renameMember({ id, name })),
    removeMember: (id) =>
      change("manageMembers", () => actions.removeMember({ id })),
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
