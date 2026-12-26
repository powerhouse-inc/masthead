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

/**
 * What is wrong with a connection: nobody has signed in yet, the sign-in or the
 * key has ended, the key is refused, or Masthead has lost its own.
 */
export type Broken = "unfinished" | "sign-in" | "wrong" | "key";

export type ChannelSteps = ReturnType<typeof channelSteps>;

/** What each step does. The caller has checked the role. */
export function channelSteps(
  memory: Memory,
  forms: Readonly<Partial<Record<string, ConnectForm>>>,
) {
  const change: Memory["changePublication"] = (...steps) =>
    memory.changePublication(...steps);
  /** By channel. One that needs a sign-in and isn't in here: it has ended. */
  const broken = new Map<string, Broken | null>();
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

  /** As the server says it, or null if nothing is wrong. */
  function problemOf({ id, moduleId, name, connectionState }: Channel) {
    const what =
      broken.get(id) ??
      (broken.has(id) || connectionState === "CONNECTED" ? null : "sign-in");
    const form = forms[moduleId];
    const secret = form?.fields.find((field) => field.secret)?.label ?? "key";
    const wrong = `${name} doesn’t know this ${secret.toLowerCase()}. Copy it again, whole and without spaces, and connect once more.`;
    switch (what) {
      case null:
        return null;
      case "key":
        return {
          problem:
            "Masthead has lost its key for this channel, and sends nothing without it. Connect the channel again under Integrations.",
          needsKeys: true,
        };
      case "unfinished":
        return {
          problem:
            "Nobody has signed in to this channel yet. Sign in under Integrations.",
          needsKeys: false,
        };
      case "wrong":
        return { problem: wrong, needsKeys: true };
      case "sign-in":
        return form?.signIn
          ? {
              problem:
                "The sign-in of this channel has ended. Sign in again under Integrations.",
              needsKeys: false,
            }
          : { problem: wrong, needsKeys: true };
    }
  }

  /** Tries the connection, and writes down what came of it. */
  function checked(channel: Channel): ChannelCheck {
    const { id, moduleId } = channel;
    const trouble = problemOf(channel);
    const state = trouble ? "NEEDS_RECONNECT" : "CONNECTED";
    const isLetter = memory.module(moduleId)?.category === "newsletter";
    const known = memory.channel(id)?.accountLabel ?? null;
    const account = trouble
      ? known
      : (known ?? ACCOUNTS[moduleId] ?? "@putright");
    change(actions.setChannelConnection({ id, state, accountLabel: account }));
    const counts = !trouble && isLetter;
    return {
      state,
      account,
      readers: counts ? READERS : null,
      countedAt: counts ? memory.iso() : null,
      problem: trouble?.problem ?? null,
      signIn: false,
      needsKeys: trouble?.needsKeys ?? false,
    };
  }

  /** The keys are the engine's, so without it nobody can delete them. */
  function assertDeletable({ id, moduleId, connectionState }: Channel) {
    assertQuiet(id);
    const isPiece = memory.module(moduleId)?.delivery.kind === "piece";
    if (isPiece && connectionState !== "DISCONNECTED") assertWorkflows();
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
      // The old name goes with the old keys.
      change(actions.setChannelConnection({ id, state: "DISCONNECTED" }));
      if (signIn) {
        broken.set(id, "unfinished");
        const state = "NEEDS_RECONNECT";
        change(actions.setChannelConnection({ id, state }));
        const nothing = { account: null, readers: null, countedAt: null };
        const next = { problem: null, signIn: true, needsKeys: false };
        return { state, ...nothing, ...next };
      }
      const secret = fields.find((field) => field.secret);
      const isWrong = secret && typed(secret.name) === WRONG;
      broken.set(id, isWrong ? "wrong" : null);
      return checked(channel);
    },

    signIn(id: string): { address: string } {
      assertWorkflows();
      channelOf(id);
      return { address: memory.signInPage(id) };
    },

    test(id: string): ChannelCheck {
      assertWorkflows();
      const channel = channelOf(id);
      if (channel.connectionState === "DISCONNECTED") {
        throw fail("REFUSED", `${channel.name} isn’t connected. Connect it.`);
      }
      return checked(channel);
    },

    disconnect(id: string) {
      assertDeletable(channelOf(id));
      broken.delete(id);
      change(actions.setChannelConnection({ id, state: "DISCONNECTED" }));
    },

    remove(id: string) {
      assertDeletable(channelOf(id));
      change(actions.removeChannel({ id }));
    },

    /** The person has signed in on the service's page. */
    finishSignIn(id: string) {
      if (broken.get(id) !== "key") broken.set(id, null);
    },

    /** Something happens to its connection. The next send finds out. */
    break(id: string, what: Broken) {
      broken.set(id, what);
      const state = "NEEDS_RECONNECT";
      change(actions.setChannelConnection({ id, state }));
    },
  };
}
