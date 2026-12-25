/** The two checks of a connection, safe to show and to log. */
import { isCertain } from "./errors.js";
import { hide } from "./hide.js";

/**
 * Makes `validate` and `getConnectionIdentifier` for a piece's `auth`:
 *
 *     PieceAuth.CustomAuth({ props, required: true, ...connectionChecks({ … }) })
 *
 * The engine shows what they say to a person and writes it to its log.
 */
export function connectionChecks<Auth>({
  secrets,
  check,
  account,
}: {
  /** The credentials, to keep them out of messages. */
  secrets: (auth: Auth) => string[];
  /** A harmless request that posts nothing. Throws if anything is wrong. */
  check: (auth: Auth) => Promise<unknown>;
  /** The account's name as people know it, such as `@name@example.social`. */
  account: (auth: Auth) => Promise<string>;
}) {
  return {
    validate: async ({
      auth,
    }: {
      auth: Auth;
    }): Promise<{ valid: true } | { valid: false; error: string }> => {
      try {
        await check(auth);
        return { valid: true };
      } catch (error) {
        const { message = "Something went wrong." } = error as Partial<Error>;
        const advice = isCertain(error)
          ? ""
          : " Check what you entered, or try again later.";
        const said = hide(message, { secrets: secrets(auth), content: [] });
        return { valid: false, error: said + advice };
      }
    },
    getConnectionIdentifier: async ({
      auth,
    }: {
      auth: Auth;
    }): Promise<string | undefined> => {
      try {
        return await account(auth);
      } catch {
        // The engine then keeps the name it has.
        return undefined;
      }
    },
  };
}
