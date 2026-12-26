/**
 * What a piece may claim about a failure. The workflow engine passes on only an
 * error's name and message, and Masthead goes by the name.
 *
 * Throw `PostRefused`, `RateLimited` or `SignInExpired` only while it is
 * certain that nothing was posted: a person will send the post again. Every
 * other error means "unclear", and someone looks at the channel first.
 */

/**
 * An error in our own words, which never quote anyone. What the platform said
 * goes into `said`: it may quote the post or a credential, so people see it
 * only if it is harmless.
 */
export class PieceError extends Error {
  readonly said: string;

  constructor(message: string, said = "") {
    super(message);
    this.said = said;
  }
}

/** The platform said no, or the post can't be sent as it is. */
export class PostRefused extends PieceError {
  override name = "PostRefused";
}

/**
 * Masthead's seal doesn't fit, so nobody was contacted. The platform refused
 * nothing, and the post may go out later with a new seal.
 */
export class NotApproved extends PieceError {
  override name = "NotApproved";
}

/** The connection must be renewed. */
export class SignInExpired extends PieceError {
  override name = "SignInExpired";
}

/** Used when the platform doesn't say how long to wait. */
const SECONDS_TO_WAIT = 300;
const A_DAY = 24 * 60 * 60;

/** The platform wants fewer requests. The message ends with the time to wait. */
export class RateLimited extends PieceError {
  override name = "RateLimited";

  constructor(message: string, seconds: number = SECONDS_TO_WAIT) {
    const wait = Number.isNaN(seconds) ? SECONDS_TO_WAIT : Math.ceil(seconds);
    super(`${message} retry after ${Math.min(Math.max(wait, 1), A_DAY)} s`);
  }
}

/** Nobody knows whether the post is online. */
export class Unclear extends PieceError {
  override name = "Unclear";
}

const CERTAIN = new Set(["PostRefused", "RateLimited", "SignInExpired"]);

/** Whether an error claims that nothing was posted. */
export const isCertain = (error: unknown): boolean =>
  CERTAIN.has(String((error as Partial<Error> | undefined)?.name));

/**
 * Runs what comes after the request that puts the post online, such as reading
 * its link. A failure in here never claims that nothing was posted. `why` says
 * what may be online, if it isn't this post.
 */
export async function afterPosting<T>(
  fn: () => T | Promise<T>,
  why = "The post may be online. What came after it failed:",
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!isCertain(error)) throw error;
    const { message, said } = error as PieceError;
    throw new Unclear(`${why} ${message}`, said);
  }
}
