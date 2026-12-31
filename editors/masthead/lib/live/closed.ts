/** Why somebody can't work in a publication, as the gate of the app shows it. */
import type { Api } from "./api.js";
import { NoAnswer, NotLetIn, Refused, saidBy, SignedOut } from "./errors.js";
import { refusalOf } from "../refusals.js";
import { FEATURES, TIME, WHO } from "./queries.js";

export type Closed = (
  | { status: "signed-out" }
  | { status: "not-ready"; missing: readonly string[] }
  | { status: "no-publication"; reason: string | null; mayCreate: boolean }
  | { status: "not-a-member"; reason: string }
  | { status: "failed"; message: string }
) & {
  /** An answer is missing, so this says nothing of the publication. */
  isLost?: boolean;
};

const failed = (message: string): Closed => ({ status: "failed", message });
const lost = (message: string): Closed => ({
  ...failed(message),
  isLost: true,
});

/** Of a token, which has the device's time in it. */
const MOST_AHEAD = 5 * 60_000;
const MOST_BEHIND = 10 * 60_000;

/** What to do about a clock with which nobody can sign in, or null. */
export function clockTrouble(ahead: number): string | null {
  if (ahead < MOST_AHEAD && -ahead < MOST_BEHIND) return null;
  const minutes = Math.round(Math.abs(ahead) / 60_000);
  const way = ahead > 0 ? "ahead" : "behind";
  return `The clock of this device is ${minutes} minutes ${way}, so your sign-in can’t be checked. Set the clock, and try again.`;
}

/** Looks what is behind the last failure. Never throws. */
export const explainWith =
  (api: Pick<Api, "call">, now: () => number) =>
  async (error: unknown): Promise<Closed> => {
    const isOpen = { isOpen: true };
    if (error instanceof SignedOut) return { status: "signed-out" };
    if (error instanceof NoAnswer) {
      return lost(
        "Masthead can’t reach your workspace. Check your connection. Masthead tries again by itself.",
      );
    }
    if (error instanceof NotLetIn) {
      const time = await api
        .call<string>(TIME, {}, isOpen)
        .catch(() => undefined);
      const trouble = time && clockTrouble(now() - Date.parse(time));
      if (trouble) return failed(trouble);
      return { status: "signed-out", isLost: !time };
    }
    const { code, message } =
      error instanceof Refused ? error : { code: "FAILED", message: "" };
    switch (code) {
      case "FORBIDDEN":
      case "NOT_A_MEMBER":
        return {
          status: "not-a-member",
          reason: refusalOf({
            code: "FORBIDDEN",
            message: saidBy(error as Refused),
          }).message,
        };
      case "NOT_READY": {
        const { missing } = await api
          .call<{ missing: string[] }>(FEATURES, {}, isOpen)
          .catch(() => ({ missing: [] }));
        return {
          status: "not-ready",
          missing: missing.length > 0 ? missing : [message],
        };
      }
      case "NOT_SET_UP": {
        const me = await api
          .call<{ mayCreate: boolean; reason: string | null }>(WHO)
          .catch(() => null);
        if (!me) return lost(message);
        return { status: "no-publication", ...me };
      }
      case "GRAPHQL_VALIDATION_FAILED":
        return failed(
          "This page and your workspace have different versions of Masthead. Reload the page. If that doesn’t help, ask whoever looks after your workspace to update it.",
        );
      case "DRIVE_OPEN":
      case "DRIVE_LINKED":
      case "OTHER_MODE":
      case "NOT_PROTECTED":
        return failed(message);
      default:
        console.error("[masthead] It doesn't open:", error);
        return lost("Something went wrong. Masthead tries again by itself.");
    }
  };
