/** The publication's settings and the pretended AI, in memory. */
import { generateId, type Action } from "document-model";
import { Publication } from "../../../document-models/publication/index.js";
import { lacksMainPlace } from "../../../document-models/shared/checks.js";
import { can, type Action as Doing } from "../../../lib/roles.js";
import {
  languageTag,
  timezoneName,
  walletAddress,
} from "../../../lib/typed.js";
import { answer, fail } from "./memory-actions.js";
import type { ChannelSteps } from "./memory-channels.js";
import type { Memory } from "./memory-newsroom.js";
import { Refused } from "./memory-posts.js";
import { replan } from "./memory-replan.js";
import type {
  ChannelUse,
  PublicationActions,
  SettingsOptions,
} from "./newsroom.js";

const { actions } = Publication;

const TURNED_OFF =
  "Publishing is turned off on this Switchboard with MASTHEAD_PUBLISHING, so nothing goes out or is sent again. Whoever runs it takes the setting away, and restarts it.";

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

export function publicationActions(
  memory: Memory,
  steps: ChannelSteps,
): PublicationActions {
  const onChannels = <T>(task: () => T) => allowed("manageChannels", task);
  /** For those whose role allows it, the task, and what it ends in. */
  const allowed = <T>(doing: Doing, task: () => T) =>
    answer(memory, () => {
      if (!can(memory.me().role, doing, false)) throw fail("FORBIDDEN");
      return task();
    });
  const change = (doing: Doing, step: () => Action) =>
    allowed(doing, () => memory.changePublication(step()));
  const state = () => memory.publication().state;
  /** With what the API checks of it. */
  const settingsStep = (
    input: Parameters<PublicationActions["updateSettings"]>[0],
  ) => {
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
  };
  const slotStep = ({
    id: old,
    ...slot
  }: Parameters<PublicationActions["saveSlot"]>[0]) => {
    const id = savedId(old, state().slots, "SlotNotFound");
    return { id, step: actions.saveSlot({ id, ...slot }) };
  };
  const channelOf = (id: string) => {
    const channel = memory.channel(id);
    if (!channel) throw new Refused("ChannelNotFound");
    return channel;
  };
  const slug = () => state().slug ?? "";
  /** Old links to the blog that was there would lead here. */
  const assertUnused = (
    next: string | null | undefined,
    { takeOver = false }: SettingsOptions = {},
  ) => {
    if (next == null || next === slug() || takeOver) return;
    if (memory.wasUsed(next)) {
      throw fail(
        "USED_BEFORE",
        "Another publication’s blog had this address before, and old links to it would lead to yours. Choose another one, or take it all the same.",
      );
    }
  };
  return {
    publishing: () =>
      answer(memory, () => ({
        isOff: !memory.isPublishing(),
        troubles: memory.isPublishing() ? [] : [TURNED_OFF],
        publicAddressMissing: memory.publicAddressMissing(),
        held: can(memory.me().role, "manageMembers", false)
          ? memory.held()
          : [],
      })),
    site: () =>
      answer(memory, () => {
        const isAdmin = can(memory.me().role, "manageSettings", false);
        return memory.site.of(slug(), isAdmin);
      }),
    setSite: (choice, { newSecret = false } = {}) =>
      allowed("manageSettings", () => {
        const site = memory.site.set(slug(), choice, newSecret);
        // For the address that all pages show.
        memory.changePublication();
        return site;
      }),
    updateSettings: (input, options) =>
      change("manageSettings", () => {
        assertUnused(input.slug, options);
        return settingsStep(input);
      }),
    setReviewRules: (input) =>
      change("manageSettings", () => actions.setReviewRules(input)),
    setAiSettings: (input) =>
      change("manageSettings", () => actions.setAiSettings(input)),
    saveSlot: (slot) =>
      allowed("manageSlots", () => {
        const { id, step } = slotStep(slot);
        memory.changePublication(step);
        return id;
      }),
    replan: (what, seen, options) =>
      allowed("settings" in what ? "manageSettings" : "manageSlots", () => {
        if ("settings" in what) assertUnused(what.settings.slug, options);
        const step =
          "settings" in what
            ? settingsStep(what.settings)
            : slotStep(what.slot).step;
        replan(memory, step, seen);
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
      onChannels(() => steps.add(moduleId, name, address)),
    renameChannel: (id, name) =>
      change("manageChannels", () => {
        const { moduleId } = channelOf(id);
        return actions.saveChannel({ id, moduleId, name });
      }),
    setChannelEnabled: (id, enabled) =>
      change("manageChannels", () =>
        actions.setChannelEnabled({ id, enabled }),
      ),
    connectForm: (moduleId) => onChannels(() => steps.form(moduleId)),
    connectChannel: (id, keys) => onChannels(() => steps.connect(id, keys)),
    signInToChannel: (id) => onChannels(() => steps.signIn(id)),
    testChannel: (id) => onChannels(() => steps.test(id)),
    disconnectChannel: (id) => onChannels(() => steps.disconnect(id)),
    channelUse: (id) =>
      allowed("manageChannels", () => useOf(memory, channelOf(id).id)),
    removeChannel: (id) => onChannels(() => steps.remove(id)),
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
