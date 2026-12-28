/**
 * What a run of the workflow engine means for a post. A wrong "not sent" leads
 * to a second post or a second newsletter, so a run counts as unclear unless it
 * is known for certain what became of it.
 *
 * The engine reports a timeout, a crash and a refusal alike, as `FAILED`. What
 * tells them apart is the error's name.
 */

/**
 * With `at`, the engine's journal says when the channel answered, or when the run
 * broke off. It can be days before anybody asks.
 */
export type SendResult =
  | { kind: "sent"; url?: string; at?: string }
  /** It may still go out by itself. */
  | { kind: "running" }
  /** Safe to send again. */
  | { kind: "not-sent"; reason: string }
  /** The channel said no, so nothing was posted. */
  | {
      kind: "refused";
      reason: string;
      retryAfterMs?: number;
      reconnect?: boolean;
      at?: string;
    }
  /** Nobody knows. A person looks at the channel first. */
  | { kind: "unclear"; reason: string; at?: string };

export interface Step {
  status: string;
  error?: string | null;
  errorName?: string | null;
  output?: unknown;
  endedAt?: string | null;
}

/** As both the engine's `fire` and its journal give it. */
export interface Run {
  status: string;
  error?: string | null;
  errorName?: string | null;
  endedAt?: string | null;
  /** A channel's workflow has one step. None means that it isn't known. */
  steps: Step[];
  /** Whether it was started because an earlier try may have gone out. */
  isRepeat?: boolean;
}

const LOOK = "Look at the channel before you send it again.";
const NOTHING = "Nothing was sent.";
const WENT_WRONG = "Something went wrong while sending.";

const unclear = (what: string): SendResult => ({
  kind: "unclear",
  reason: what.includes(LOOK) ? what : `${what} ${LOOK}`,
});
const notSent = (why: string): SendResult => ({
  kind: "not-sent",
  reason: `${NOTHING} ${why}`,
});

// ── what the engine says before it hands the post to a piece ──────────────

const NO_PIECE =
  "This Switchboard lacks the part that posts to this channel. Ask whoever runs it to install Masthead again.";
const NO_SECRET =
  "The Switchboard can't read this channel's sign-in. Connect the channel again under Integrations.";
const NOT_ACCEPTED =
  "The workflow engine didn't accept this post. Ask whoever runs this Switchboard to look at its log.";
const STOPPING = "The Switchboard was stopping. Send it again.";
const BUSY = "The Switchboard was too busy. Send it again.";
const CALLED_OFF =
  "The workflow engine called it off before it began. Send it again.";

/**
 * The engine's own errors that come before the piece gets the post, by name.
 * Each was looked up in the code of 6.3.9. Our pieces throw none of them, and
 * their texts may quote the post, so people get ours.
 */
const BEFORE_THE_PIECE = new Map([
  ["UnknownBlockError", NO_PIECE],
  ["PieceNotInstalledError", NO_PIECE],
  ["PieceNotInstallableError", NO_PIECE],
  ["SecretNotFoundError", NO_SECRET],
  ["SecretDeletedError", NO_SECRET],
  ["SecretOwnerMismatchError", NO_SECRET],
  ["InvalidSecretRefError", NO_SECRET],
  ["MasterKeyRequiredError", NO_SECRET],
  ["MasterKeyMismatchError", NO_SECRET],
  ["ConnectorMismatchError", NO_SECRET],
  ["ConnectionNotBoundError", NO_SECRET],
  ["UnresolvedReferenceError", NOT_ACCEPTED],
  ["PropsValidationError", NOT_ACCEPTED],
  ["PieceWorkerPoolBusyError", BUSY],
  ["PieceWorkerSessionClosedError", STOPPING],
  ["PieceWorkerDisposedError", STOPPING],
  ["WorkflowRuntimeClosedError", STOPPING],
]);

/**
 * How the engine closes a run that waited for its turn when the Switchboard
 * stopped, and can't begin any more. Such a run has no error name.
 */
const NEVER_BEGAN =
  /^The trigger payload was \w+ by the journal and cannot be run after a restart|^This run was admitted at \d+ boots and the reactor stopped each time before it started/;

/** Our own piece says so, before it contacts anybody. */
const NOT_SEALED =
  "Masthead couldn't confirm this post to its channel. Send it again. If that doesn't help, connect the channel again under Integrations.";
const NOT_SEALED_AGAIN =
  "Masthead couldn't confirm this post to its channel, so this try didn't go out. An earlier try may have.";

const NO_SIGN_IN = /^This OAuth2 connection is not signed in/;
const NOT_SIGNED_IN =
  "Nobody has signed in to this channel yet. Sign in under Integrations.";
const SIGN_IN_ENDED =
  "The sign-in of this channel has ended. Sign in again under Integrations.";
const notRenewed = (what: string) =>
  `The sign-in of this channel couldn't be renewed just now. ${what} in a moment. If that keeps happening, sign in again under Integrations.`;

/** What to do if the engine says, in a check, that it can't use the sign-in. */
export function signInProblem(words: string): string | undefined {
  if (NO_SIGN_IN.test(words)) return NOT_SIGNED_IN;
  if (/^Stored OAuth2 token is malformed/.test(words)) return SIGN_IN_ENDED;
  if (/^Refreshing the OAuth2 token failed/.test(words)) {
    // The one answer that says no to the sign-in itself.
    return words.includes("(invalid_grant)")
      ? SIGN_IN_ENDED
      : notRenewed("Try again");
  }
  return undefined;
}

/** What it says in a check if a secret is gone, or can't be read any more. */
const NO_SUCH_SECRET =
  /^No secret found for ref |^Secret ".*" has been deleted$|^This secret belongs to another |^Invalid secret ref |^The secrets master key |^Connection is not configured$/;
/** What a service says to an app that it doesn't know, or not with this secret. */
const NO_SUCH_APP = /\((?:invalid_client|unauthorized_client)\)/;

/**
 * What to do if only connecting again with keys helps, since what was entered
 * before can't be used any more. A sign-in on the channel's page doesn't then.
 */
export function keysProblem(words: string): string | undefined {
  if (NO_SUCH_SECRET.test(words)) return NO_SECRET;
  return NO_SUCH_APP.test(words)
    ? "The service doesn't take the app's client ID and secret any more. Connect the channel again under Integrations, with those that it shows now."
    : undefined;
}

// ── what our pieces say ───────────────────────────────────────────────────

const RETRY_AFTER = /\s*retry after (\d+) s$/;

function inWords(seconds: number): string {
  const [amount, unit] =
    seconds < 60
      ? [seconds, "second"]
      : seconds < 3600
        ? [Math.ceil(seconds / 60), "minute"]
        : [Math.ceil(seconds / 3600), "hour"];
  return `${amount} ${unit}${amount === 1 ? "" : "s"}`;
}

/** What a failed step's error says, without the name that the engine adds. */
function wordsOf({ error, errorName }: Step): string {
  const text = error ?? "";
  const prefix = `${errorName}: `;
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

function ofFailedStep(step: Step, isRepeat: boolean): SendResult {
  const name = step.errorName ?? "";
  const words = wordsOf(step);
  switch (name) {
    case "PostRefused":
      return { kind: "refused", reason: words };
    case "NotApproved":
      return isRepeat ? unclear(NOT_SEALED_AGAIN) : notSent(NOT_SEALED);
    case "SignInExpired":
      return { kind: "refused", reason: words, reconnect: true };
    case "RateLimited": {
      const seconds = Number(RETRY_AFTER.exec(words)?.[1] ?? 300);
      return {
        kind: "refused",
        reason: `${words.replace(RETRY_AFTER, "")} Try again in ${inWords(seconds)}.`,
        retryAfterMs: seconds * 1000,
      };
    }
    case "PieceWorkerTimeoutError":
      return unclear("The channel took too long to answer.");
    case "PieceWorkerExitError":
      return unclear("Sending broke off in the middle.");
  }
  // The engine renews a sign-in before it calls the piece.
  const signInAgain = (why: string): SendResult => ({
    kind: "refused",
    reason: `${NOTHING} ${why}`,
    reconnect: true,
  });
  if (name === "OAuthSignInRefused") return signInAgain(SIGN_IN_ENDED);
  if (NO_SIGN_IN.test(words)) return signInAgain(NOT_SIGNED_IN);
  // Also when nobody answered, which says nothing about the sign-in.
  if (name === "OAuthError") return notSent(notRenewed("Send it again"));
  const before = BEFORE_THE_PIECE.get(name);
  if (before) return notSent(before);
  // Our pieces write for people. Whatever else fails doesn't.
  return unclear(name === "Unclear" && words ? words : WENT_WRONG);
}

// ── the whole run ─────────────────────────────────────────────────────────

/**
 * The live link. The engine masks what looks like a secret in it, and then it
 * leads nowhere.
 */
function linkIn(output: unknown): { url?: string } {
  const { url } = Object(output) as { url?: unknown };
  return typeof url === "string" &&
    url.startsWith("https://") &&
    !url.includes("[redacted:")
    ? { url }
    : {};
}

/**
 * What a run says about its post. Its step comes first: that has its result
 * already when the Switchboard stops before the run is closed.
 */
export function resultOf(run: Run): SendResult {
  const result = saidBy(run);
  const at = run.steps.at(0)?.endedAt ?? run.endedAt;
  if (result.kind === "running" || result.kind === "not-sent") return result;
  return at ? { ...result, at } : result;
}

function saidBy(run: Run): SendResult {
  const step = run.steps.at(0);
  if (step?.status === "SUCCEEDED") {
    return { kind: "sent", ...linkIn(step.output) };
  }
  if (step?.status === "FAILED") {
    return ofFailedStep(step, run.isRepeat ?? false);
  }
  if (step) return unclear(WENT_WRONG);

  switch (run.status) {
    case "SUCCEEDED":
      return { kind: "sent" };
    case "PENDING":
    case "RUNNING":
      return { kind: "running" };
    case "CANCELLED":
      return notSent(CALLED_OFF);
    case "FAILED": {
      const before = BEFORE_THE_PIECE.get(run.errorName ?? "");
      if (before) return notSent(before);
      if (NEVER_BEGAN.test(run.error ?? "")) return notSent(STOPPING);
      if (/^Reactor stopped/.test(run.error ?? "")) {
        return unclear("The Switchboard stopped while this was being sent.");
      }
    }
  }
  return unclear(WENT_WRONG);
}

/**
 * What the engine says of a run that people are only told went wrong, for the
 * log. Undefined if they are told more.
 */
export function unexplained(run: Run): string | undefined {
  const result = resultOf(run);
  if (result.kind !== "unclear" || !result.reason.startsWith(WENT_WRONG)) {
    return undefined;
  }
  const step = run.steps.at(0);
  const words = [
    step?.errorName ?? run.errorName,
    step ? wordsOf(step) : run.error,
  ];
  // Enough to know it by. The run itself is in the engine's journal.
  return words.filter(Boolean).join(": ").slice(0, 300) || run.status;
}

/**
 * What became of a delivery, from the results of all its runs, the newest
 * first. Once nobody knew, a later "no" says only that the later try failed.
 */
export function outcomeOf(results: SendResult[]): SendResult | undefined {
  const of = (kind: SendResult["kind"]) =>
    results.find((result) => result.kind === kind);
  const newest = results.at(0);
  const known = of("sent") ?? of("running");
  const unclear = results.find((result) => result.kind === "unclear");
  if (known || !unclear) return known ?? newest;
  if (newest?.kind !== "refused" && newest?.kind !== "not-sent") return newest;
  return {
    ...{ kind: "unclear", ...(unclear.at && { at: unclear.at }) },
    reason: `An earlier try may have gone out. ${LOOK} The last try failed: ${newest.reason}`,
  };
}
