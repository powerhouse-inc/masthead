import {
  NotApproved,
  Unclear,
  PostRefused,
  RateLimited,
  SignInExpired,
} from "../../../pieces/shared/errors.js";
import {
  outcomeOf,
  resultOf,
  unexplained,
  type Run,
  type SendResult,
} from "./results.js";

const STOPPED =
  "Reactor stopped before the run finished; steps completed before then were journaled";

/** A run whose step failed, with the text as the engine writes it. */
const failed = (errorName: string, message: string): Run => ({
  status: "FAILED",
  error: `Step "publish" failed: ${message}`,
  errorName,
  steps: [{ status: "FAILED", errorName, error: message, output: null }],
});
/** The same for an error that came out of a piece. */
const thrown = ({ name, message }: Error) =>
  failed(name, `${name}: ${message}`);

const succeeded = (output: unknown): Run => ({
  status: "SUCCEEDED",
  error: null,
  errorName: null,
  steps: [{ status: "SUCCEEDED", error: null, errorName: null, output }],
});

describe("a run that went through", () => {
  it("was sent, with its link", () => {
    const url = "https://example.social/@ada/1";
    expect(resultOf(succeeded({ id: "1", url }))).toEqual({
      kind: "sent",
      url,
    });
  });

  it.each([
    [{ id: "1", url: null }],
    [{ id: "1" }],
    [{ id: "1", url: "http://example.social/1" }],
    [{ id: "1", url: "https://example.social/1?token=[redacted:token]" }],
    [{ id: "1", url: 7 }],
    ["done"],
    [null],
  ])("has no link if %o has none that people could open", (output) => {
    expect(resultOf(succeeded(output))).toEqual({ kind: "sent" });
  });

  it("was sent although its step isn't in the journal", () => {
    expect(resultOf({ status: "SUCCEEDED", steps: [] })).toEqual({
      kind: "sent",
    });
  });

  it("was sent although the Switchboard stopped right after it", () => {
    const { steps } = succeeded({ id: "1", url: "https://example.social/1" });
    const run = { status: "FAILED", error: STOPPED, errorName: null, steps };
    expect(resultOf(run)).toEqual({
      kind: "sent",
      url: "https://example.social/1",
    });
  });
});

describe("a run that isn't over", () => {
  it.each(["PENDING", "RUNNING"])("may still go out: %s", (status) => {
    expect(resultOf({ status, steps: [] })).toEqual({ kind: "running" });
  });

  it("has a result as soon as its step has one", () => {
    const { steps } = thrown(new PostRefused("Example refused this."));
    expect(resultOf({ status: "RUNNING", steps }).kind).toBe("refused");
  });
});

describe("a refusal", () => {
  it("is certain if the piece says so by name", () => {
    const run = thrown(new PostRefused("Example refused this (status 422)."));
    expect(resultOf(run)).toEqual({
      kind: "refused",
      reason: "Example refused this (status 422).",
    });
  });

  it("is still one if the Switchboard stopped right after it", () => {
    const { steps } = thrown(new PostRefused("Example refused this."));
    const run = { status: "FAILED", error: STOPPED, errorName: null, steps };
    expect(resultOf(run).kind).toBe("refused");
  });

  it("tells when to try again", () => {
    const run = thrown(new RateLimited("Example wants fewer requests.", 30));
    expect(resultOf(run)).toEqual({
      kind: "refused",
      reason: "Example wants fewer requests. Try again in 30 seconds.",
      retryAfterMs: 30_000,
    });
  });

  it.each([
    [90, "in 2 minutes"],
    [60, "in 1 minute"],
    [7200, "in 2 hours"],
  ])("says %d seconds as people do", (seconds, words) => {
    const { reason } = resultOf(thrown(new RateLimited("No.", seconds))) as {
      reason: string;
    };
    expect(reason).toBe(`No. Try again ${words}.`);
  });

  it("asks to sign in again", () => {
    expect(resultOf(thrown(new SignInExpired("Renew it.")))).toEqual({
      kind: "refused",
      reason: "Renew it.",
      reconnect: true,
    });
  });

  it.each([
    failed(
      "OAuthSignInRefused",
      "Refreshing the OAuth2 token failed; reconnect: Token endpoint refused (invalid_grant): x",
    ),
    failed("OAuthSignInRefused", "Stored OAuth2 token is malformed; reconnect"),
    failed(
      "Error",
      "This OAuth2 connection is not signed in; connect it first",
    ),
  ])("comes before the post if the sign-in can't be used: %o", (run) => {
    expect(resultOf(run)).toEqual({
      kind: "refused",
      reason: expect.stringMatching(/^Nothing was sent\. .*Sign in/) as string,
      reconnect: true,
    });
  });
});

describe("an outage of the service that renews a sign-in", () => {
  it.each([
    "Token endpoint answered 503 with a body that is not JSON",
    "Token endpoint timed out",
    "Token endpoint refused (temporarily_unavailable): later",
    "connect ECONNREFUSED 192.0.2.1:443",
  ])("ends no sign-in, and the post can go out later: %s", (detail) => {
    const run = failed(
      "OAuthError",
      `Refreshing the OAuth2 token failed; reconnect: ${detail}`,
    );
    expect(resultOf(run)).toEqual({
      kind: "not-sent",
      reason: expect.stringMatching(
        /^Nothing was sent\. .*Send it again/,
      ) as string,
    });
  });
});

describe("nothing was sent", () => {
  it.each([
    "UnknownBlockError",
    "UnresolvedReferenceError",
    "PropsValidationError",
    "SecretNotFoundError",
    "MasterKeyMismatchError",
    "PieceNotInstalledError",
    "PieceWorkerPoolBusyError",
    "PieceWorkerDisposedError",
  ])("if the engine gave up before the piece ran: %s", (name) => {
    const result = resultOf(failed(name, "Invalid input: text: 'My secret…'"));
    expect(result).toEqual({
      kind: "not-sent",
      reason: expect.stringMatching(/^Nothing was sent\. /) as string,
    });
    // The engine quotes what it was given.
    expect(JSON.stringify(result)).not.toContain("My secret");
  });

  it.each<Run>([
    { status: "CANCELLED", steps: [] },
    { status: "CANCELLED", errorName: "RunDeadlineExceeded", steps: [] },
    { status: "FAILED", errorName: "WorkflowRuntimeClosedError", steps: [] },
    {
      status: "FAILED",
      error:
        "The trigger payload was truncated by the journal and cannot be run after a restart; fire the workflow again",
      steps: [],
    },
    {
      status: "FAILED",
      error:
        "This run was admitted at 3 boots and the reactor stopped each time before it started, so it is no longer admitted on boot. Fix the cause, then rerun it to fire the workflow with the same payload.",
      steps: [],
    },
  ])("if the step never began: %o", (run) => {
    expect(resultOf(run).kind).toBe("not-sent");
  });
});

describe("a seal that doesn't fit", () => {
  const run = thrown(new NotApproved("Masthead hasn't approved this post."));

  it("is no refusal by the channel, so the post can go out later", () => {
    expect(resultOf(run)).toEqual({
      kind: "not-sent",
      reason: expect.stringMatching(
        /^Nothing was sent\. .*connect the channel again/,
      ) as string,
    });
  });

  it("says nothing of an earlier try", () => {
    expect(resultOf({ ...run, isRepeat: true })).toEqual({
      kind: "unclear",
      reason: expect.stringMatching(
        /earlier try.*Look at the channel before you send it again\.$/,
      ) as string,
    });
  });
});

describe("everything else is unclear", () => {
  it.each<[Run, RegExp]>([
    [{ status: "FAILED", error: STOPPED, steps: [] }, /stopped while/],
    [
      failed(
        "PieceWorkerTimeoutError",
        "Piece action timed out after 60000ms; worker was replaced",
      ),
      /too long/,
    ],
    [
      failed(
        "PieceWorkerExitError",
        "Piece worker exited unexpectedly (code=null, signal=SIGKILL)",
      ),
      /broke off/,
    ],
    // Words that nobody has written for people stay out.
    [failed("TypeError", "TypeError: fetch failed"), /^Something went wrong/],
    [failed("Error", "connect ECONNREFUSED 10.0.0.3:5432"), /^Something went/],
    [
      thrown(new Unclear("Example answered with status 502.")),
      /^Example answered with status 502\. /,
    ],
    [failed("SomethingNew", "What is this?"), /^Something went wrong/],
    [{ status: "FAILED", steps: [] }, /went wrong/],
    [{ status: "WAITING", steps: [{ status: "WAITING" }] }, /went wrong/],
    [{ status: "SOMETHING_NEW", steps: [] }, /went wrong/],
    [
      {
        status: "FAILED",
        steps: [{ status: "INDETERMINATE", error: "timed out" }],
      },
      /^Something went wrong/,
    ],
    // A name that is certain counts only where the engine itself puts it.
    [
      {
        status: "CANCELLED",
        steps: [{ status: "FAILED", errorName: "Error", error: "Error: no" }],
      },
      /^Something went wrong/,
    ],
  ])("such as %o", (run, words) => {
    expect(resultOf(run)).toEqual({
      kind: "unclear",
      reason: expect.stringMatching(words) as string,
    });
    const { reason } = resultOf(run) as { reason: string };
    expect(reason).toMatch(/Look at the channel before you send it again\.$/);
  });

  it("doesn't give the advice twice", () => {
    const words =
      "It may be online. Look at the channel before you send it again.";
    const { reason } = resultOf(thrown(new Unclear(words))) as {
      reason: string;
    };
    expect(reason).toBe(words);
  });
});

describe("a delivery with several runs, the newest first", () => {
  const sent: SendResult = { kind: "sent", url: "https://example.social/1" };
  const running: SendResult = { kind: "running" };
  const unclear: SendResult = { kind: "unclear", reason: "No answer." };
  const refused: SendResult = { kind: "refused", reason: "Too long." };
  const notSent: SendResult = { kind: "not-sent", reason: "Busy." };

  it("has no outcome without a run", () => {
    expect(outcomeOf([])).toBeUndefined();
  });

  it.each([
    [[refused, unclear, sent, running], sent],
    [[unclear, running, refused], running],
    [[notSent, refused], notSent],
    [[refused, notSent], refused],
    [[unclear], unclear],
  ])("%o", (runs, outcome) => {
    expect(outcomeOf(runs)).toEqual(outcome);
  });

  it.each([refused, notSent])(
    "stays unclear once it was, whatever a later try says: %o",
    (later) => {
      expect(outcomeOf([later, unclear])).toEqual({
        kind: "unclear",
        reason: `An earlier try may have gone out. Look at the channel before you send it again. The last try failed: ${(later as { reason: string }).reason}`,
      });
    },
  );
});

it("keeps for the log what people aren't told", () => {
  const words = "connect ECONNREFUSED 10.0.0.3:5432";
  expect(unexplained(failed("Error", words))).toBe(`Error: ${words}`);
  expect(unexplained({ status: "SOMETHING_NEW", steps: [] })).toBe(
    "SOMETHING_NEW",
  );
  expect(unexplained(thrown(new Unclear("No answer.")))).toBeUndefined();
  expect(unexplained(succeeded({ id: "1" }))).toBeUndefined();
});
