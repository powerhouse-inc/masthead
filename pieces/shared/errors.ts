/**
 * What a piece may claim about a failure. The workflow engine passes on only an
 * error's name and message, and Masthead goes by the name.
 *
 * Throw one of these three only while it is certain that nothing was posted: a
 * person will send the post again. Every other error means "unclear", and
 * someone looks at the channel first.
 */

/** The platform said no. The message is its reason, in plain words. */
export class PostRefused extends Error {
  override name = "PostRefused";
}

/** Used when the platform doesn't say how long to wait. */
const SECONDS_TO_WAIT = 300;

/** The platform wants fewer requests. The message ends with the time to wait. */
export class RateLimited extends Error {
  override name = "RateLimited";

  constructor(message: string, seconds: number = SECONDS_TO_WAIT) {
    const wait = Number.isFinite(seconds) ? seconds : SECONDS_TO_WAIT;
    super(`${message} retry after ${Math.max(1, Math.ceil(wait))} s`);
  }
}

/** The connection must be renewed. */
export class SignInExpired extends Error {
  override name = "SignInExpired";
}

const CERTAIN = new Set(["PostRefused", "RateLimited", "SignInExpired"]);

/** Whether an error claims that nothing was posted. */
export const isCertain = (error: unknown): boolean =>
  CERTAIN.has(String((error as Partial<Error> | undefined)?.name));

/**
 * Runs what comes after the request that puts the post online, such as reading
 * its link. A failure in here never claims that nothing was posted.
 */
export async function afterPosting<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!isCertain(error)) throw error;
    throw new Error(
      `The post may be online. What came after it failed: ${(error as Error).message}`,
    );
  }
}
