/** What connecting a channel takes and gives. Part of `Actions`. */
import type { Channel } from "./newsroom.js";

export interface ConnectField {
  name: string;
  label: string;
  description: string | null;
  required: boolean;
  /** Typed once, stored encrypted and never shown again. */
  secret: boolean;
  type: "TEXT" | "LONG_TEXT" | "YES_NO" | "CHOICE";
  options: readonly { label: string; value: string }[];
  defaultValue: string | null;
}

export interface ConnectForm {
  /** What to do at the service first. Steps are numbered `1. … 2. …`. */
  description: string | null;
  /** Whether the person signs in at the service after the form. */
  signIn: boolean;
  /**
   * What to register there as the callback address. Null if there is nothing to
   * register, or if the Switchboard doesn't know its own address.
   */
  callbackAddress: string | null;
  fields: readonly ConnectField[];
}

export interface ChannelCheck {
  state: Channel["connectionState"];
  /** Whose account it is, as the service says. */
  account: string | null;
  /** How many people get the newsletter. Null for others, or if not known. */
  readers: number | null;
  /** ISO time, if the readers were counted. */
  countedAt: string | null;
  /** What is wrong, and what to do about it. Never quotes a key. */
  problem: string | null;
  /** The keys are kept, and the person has to sign in at the service next. */
  signIn: boolean;
  /**
   * Only connecting again with keys helps, for example because Masthead has lost
   * what it signs its posts with. Then a sign-in at the service changes nothing.
   */
  needsKeys: boolean;
}

export interface ChannelUse {
  /** Presets that lose the channel, or go because they lose their main place. */
  presets: readonly { id: string; name: string; disappears: boolean }[];
  /** Posts that aren't finished and go there. */
  postIds: readonly string[];
}
