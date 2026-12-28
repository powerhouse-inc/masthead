/** What admins do to the publication. The Switchboard signs it for them. */
import { can } from "../../../../lib/roles.js";
import { walletAddress } from "../../../../lib/typed.js";
import type { PageCopy } from "../../../../lib/page-copy.js";
import type {
  Answering,
  ChannelCheck,
  ChannelUse,
  ConnectForm,
  PublicationActions,
  HeldPost,
  PublicationState,
  SavedSite,
  Site,
} from "../newsroom.js";
import { Refused } from "./errors.js";
import * as queries from "./queries.js";
import type { Calling, Work } from "./work.js";

/**
 * A service can take its time to say whether it takes a key. It is asked once:
 * a second call would come to it while it still thinks about the first.
 */
const SLOW = 60_000;

type List = "slots" | "presets" | "channels" | "members";

export function publicationActions(work: Work): PublicationActions {
  const { call, change, copy, run } = work;
  const stateOf = ({ publication }: PageCopy): PublicationState =>
    publication.state;

  const done = <T>(query: string, variables: object, calling?: Calling<T>) =>
    run(async (until): Promise<void> => {
      await change(until, query, variables, calling);
    });

  /** It is gone, whoever has taken it away. */
  const isGone =
    (list: List, id: string) =>
    (now: PageCopy): true | undefined =>
      stateOf(now)[list].some((one) => one.id === id) ? undefined : true;
  const remove = (query: string, list: List, id: string) =>
    done(query, { id }, { find: isGone(list, id) });

  /**
   * Adds something, which gets its id from the server. Sent twice, there would
   * be two, so if the answer gets lost it looks for something new like it.
   */
  const add = <TList extends "slots" | "presets" | "channels">(
    query: string,
    variables: object,
    list: TList,
    isIt: (one: PublicationState[TList][number]) => boolean,
  ): Answering<string> =>
    run((until) => {
      type One = PublicationState[TList][number];
      const before = new Set(stateOf(copy())[list].map(({ id }) => id));
      const find = (now: PageCopy) =>
        (stateOf(now)[list] as readonly One[]).find(
          (one) => !before.has(one.id) && isIt(one),
        )?.id;
      return change<string>(until, query, variables, { find, isOnce: true });
    });
  const save = (query: string, variables: { id?: string }) =>
    run((until) => change<string>(until, query, variables));

  return {
    replan: (what, seen, { takeOver } = {}) =>
      done(queries.REPLAN, {
        ...("settings" in what
          ? { settings: { ...what.settings, takeOver } }
          : what),
        seen: seen.map(({ postId, at, to }) => ({
          ...{ postId, at: at.toISOString() },
          to: to?.toISOString() ?? null,
        })),
      }),
    updateSettings: (input, { takeOver } = {}) =>
      done(queries.UPDATE_SETTINGS, { ...input, takeOver }),
    site: () => run((until) => call<Site>(until, queries.SITE)),
    setSite: (choice, { newSecret } = {}) =>
      run((until) =>
        // Sent twice, it would make two secrets, and the first is lost.
        change<SavedSite>(
          ...([until, queries.SET_SITE, { ...choice, newSecret }] as const),
          { limit: SLOW, isOnce: true },
        ),
      ),
    publishing: () =>
      run(async (until) => {
        const features = await call<{
          publishing: boolean;
          publishingTroubles: string[];
          publicAddressMissing: string | null;
        }>(until, queries.PUBLISHING);
        const isAdmin = can(copy().me.role, "manageMembers", false);
        const held = isAdmin ? await call<HeldPost[]>(until, queries.HELD) : [];
        const { publishingTroubles: troubles, publicAddressMissing } = features;
        // Right after a start it isn't on yet, and nothing is wrong.
        const isOff = !features.publishing && troubles.length > 0;
        return { isOff, troubles, publicAddressMissing, held };
      }),
    setReviewRules: (rules) => done(queries.SET_REVIEW_RULES, rules),
    setAiSettings: (input) => done(queries.SET_AI_SETTINGS, input),

    saveSlot: (slot) =>
      slot.id === undefined
        ? add(
            ...([queries.SAVE_SLOT, slot, "slots"] as const),
            ({ weekday, time }) =>
              weekday === slot.weekday && time === slot.time,
          )
        : save(queries.SAVE_SLOT, slot),
    removeSlot: (id) => remove(queries.REMOVE_SLOT, "slots", id),
    savePreset({ id, name, destinations }) {
      const preset = {
        ...{ id, name },
        destinations: destinations.map((place) => ({
          channelId: place.channelId,
          role: place.role,
          delayMinutes: place.delayMinutes,
        })),
      };
      return id === undefined
        ? add(
            ...([queries.SAVE_PRESET, preset, "presets"] as const),
            (one) => one.name === name,
          )
        : save(queries.SAVE_PRESET, preset);
    },
    removePreset: (id) => remove(queries.REMOVE_PRESET, "presets", id),

    addChannel: (moduleId, name, address) =>
      add(
        queries.ADD_CHANNEL,
        { moduleId, name, address },
        "channels",
        (one) => one.moduleId === moduleId && one.name === name,
      ),
    renameChannel: (id, name) => done(queries.RENAME_CHANNEL, { id, name }),
    setChannelEnabled: (id, enabled) =>
      done(queries.SET_CHANNEL_ENABLED, { id, enabled }),
    connectForm: (moduleId) =>
      run(async (until): Promise<ConnectForm> => {
        const { redirectUri, ...form } = await call<
          Omit<ConnectForm, "callbackAddress"> & { redirectUri: string | null }
        >(until, queries.CONNECT_FORM, { moduleId });
        return { ...form, callbackAddress: redirectUri };
      }),
    connectChannel: (channelId, keys) =>
      run((until) => {
        const fields = Object.entries(keys).map(([name, value]) => ({
          name,
          value,
        }));
        const variables = { channelId, fields };
        return change<ChannelCheck>(until, queries.CONNECT, variables, {
          ...{ limit: SLOW, isOnce: true },
        });
      }),
    signInToChannel: (channelId) =>
      run(async (until) => ({
        address: await call<string>(until, queries.START_SIGN_IN, {
          channelId,
        }),
      })),
    testChannel: (channelId) =>
      run((until) =>
        change<ChannelCheck>(
          ...([until, queries.CHECK_CHANNEL, { channelId }] as const),
          { limit: SLOW, isOnce: true },
        ),
      ),
    disconnectChannel: (channelId) => done(queries.DISCONNECT, { channelId }),
    channelUse: (channelId) =>
      run((until) =>
        call<ChannelUse>(until, queries.CHANNEL_USE, { channelId }),
      ),
    removeChannel: (id) => remove(queries.REMOVE_CHANNEL, "channels", id),

    addMember: ({ address, name, role }) =>
      run(async (until) => {
        const id = walletAddress(address);
        if (id === null) {
          const message =
            "Enter the person’s wallet address: 0x, then 40 digits and letters from a to f.";
          throw new Refused(message, "INVALID");
        }
        const find = (now: PageCopy) =>
          stateOf(now).members.some(
            (one) => one.id === id && one.name === name && one.role === role,
          ) || undefined;
        await change(until, queries.ADD_MEMBER, { id, name, role }, { find });
      }),
    setMemberRole: (id, role) => done(queries.SET_MEMBER_ROLE, { id, role }),
    renameMember: (id, name) => done(queries.RENAME_MEMBER, { id, name }),
    removeMember: (id) => remove(queries.REMOVE_MEMBER, "members", id),
  };
}
