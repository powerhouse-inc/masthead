/** Connecting channels, in memory: as the API does it, with pretended services. */
import { generateId } from "document-model";
import { Publication } from "../../../document-models/publication/index.js";
import { newChannel } from "../../../lib/new-channel.js";
import type { Memory } from "./memory-newsroom.js";
import { fail } from "./memory-actions.js";
import { Refused } from "./memory-posts.js";
import type { Channel, ChannelCheck, ConnectForm } from "./newsroom.js";

const { actions } = Publication;

/** Typed as any secret, it makes the pretended service say no. */
const WRONG = "wrong";
const READERS = 1284;

/** The account that each pretended service finds. */
const ACCOUNTS: Partial<Record<string, string>> = {
  linkedin: "Noor Halvorsen",
  mailchimp: "Put Right letter (list1)",
  buttondown: "Put Right letter (putright)",
  wordpress: "noor on putright.example",
  ghost: "Put Right",
  webhook: "hooks.example",
};

export type ChannelStep =
  | "form"
  | "add"
  | "connect"
  | "signIn"
  | "test"
  | "disconnect"
  | "remove";

/** What each step does. The caller has checked the role. */
export function channelSteps(
  memory: Memory,
  forms: Readonly<Partial<Record<string, ConnectForm>>>,
) {
  const change: Memory["changePublication"] = (...steps) =>
    memory.changePublication(...steps);
  /** Who has signed in at a service and hasn't been looked for. */
  const signedIn = new Set<string>();
  const channelOf = (id: string) => {
    const channel = memory.channel(id);
    if (!channel) throw new Refused("ChannelNotFound");
    return channel;
  };
  const assertWorkflows = () => {
    const missing = memory.workflowsMissing();
    if (missing !== null) throw fail("REFUSED", missing);
  };
  const formOf = (moduleId: string): ConnectForm => {
    assertWorkflows();
    const form = forms[moduleId];
    if (!form) throw fail("INVALID", "There is nothing to connect here.");
    return form;
  };
  function assertQuiet(id: string) {
    const isSending = memory
      .posts()
      .some(({ state }) =>
        state.deliveries.some(
          (one) => one.channelId === id && one.status === "SENDING",
        ),
      );
    if (!isSending) return;
    const message =
      "A post to this channel is still on its way. Try again when it is out.";
    throw fail("REFUSED", message);
  }

  function checked(
    { id, moduleId, name }: Channel,
    state: ChannelCheck["state"],
    problem: string | null = null,
  ): ChannelCheck {
    const isNewsletter = memory.module(moduleId)?.category === "newsletter";
    const isFine = state === "CONNECTED";
    const known = memory.channel(id)?.accountLabel;
    const account = isFine
      ? (known ?? ACCOUNTS[moduleId] ?? "@putright")
      : (known ?? null);
    change(actions.setChannelConnection({ id, state, accountLabel: account }));
    const counts = isFine && isNewsletter;
    return {
      state,
      account,
      readers: counts ? READERS : null,
      countedAt: counts ? memory.iso() : null,
      problem:
        isFine || problem !== null
          ? problem
          : `${name} no longer accepts the sign-in. Sign in again.`,
      signIn: false,
    };
  }

  return {
    form: formOf,

    add(moduleId: string, name: string, address?: string): string {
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
      change(
        actions.saveChannel({ id, moduleId, name, settings }),
        ...(isReady
          ? [actions.setChannelConnection({ id, state: "CONNECTED" })]
          : []),
      );
      return id;
    },

    connect(id: string, keys: Readonly<Record<string, string>>): ChannelCheck {
      const channel = channelOf(id);
      const { fields, signIn } = formOf(channel.moduleId);
      const typed = (name: string) => (keys[name] ?? "").trim();
      const missing = fields.filter(
        ({ name, required, defaultValue }) =>
          required && !typed(name) && !defaultValue,
      );
      if (missing.length > 0) {
        const labels = missing.map(({ label }) => label).join(", ");
        throw fail("INVALID", `Fill in what is missing: ${labels}.`);
      }
      signedIn.delete(id);
      if (signIn) {
        const state = "NEEDS_RECONNECT";
        change(
          actions.setChannelConnection({ id, state: "DISCONNECTED" }),
          actions.setChannelConnection({ id, state }),
        );
        const nothing = { account: null, readers: null, countedAt: null };
        return { state, ...nothing, problem: null, signIn: true };
      }
      const secret = fields.find((field) => field.secret);
      if (secret && typed(secret.name) === WRONG) {
        const problem = `${channel.name} doesn’t know this ${secret.label.toLowerCase()}. Copy it again, whole and without spaces, and connect once more.`;
        return checked(channel, "NEEDS_RECONNECT", problem);
      }
      signedIn.add(id);
      return checked(channel, "CONNECTED");
    },

    signIn(id: string): { address: string } {
      assertWorkflows();
      channelOf(id);
      signedIn.add(id);
      return { address: memory.signInPage(id) };
    },

    test(id: string): ChannelCheck {
      assertWorkflows();
      const channel = channelOf(id);
      const { connectionState } = channel;
      if (connectionState === "DISCONNECTED") {
        throw fail("REFUSED", `${channel.name} isn’t connected. Connect it.`);
      }
      const isFine = connectionState === "CONNECTED" || signedIn.has(id);
      return checked(channel, isFine ? "CONNECTED" : "NEEDS_RECONNECT");
    },

    disconnect(id: string) {
      channelOf(id);
      assertQuiet(id);
      signedIn.delete(id);
      change(actions.setChannelConnection({ id, state: "DISCONNECTED" }));
    },

    remove(id: string) {
      channelOf(id);
      assertQuiet(id);
      change(actions.removeChannel({ id }));
    },
  };
}
