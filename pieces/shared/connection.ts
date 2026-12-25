/** The two checks of a connection, safe to show and to log. */
import { isCertain } from "./errors.js";
import { labelOf, safeMessage, secretsOf } from "./hide.js";

/**
 * Makes `validate` and `getConnectionIdentifier` for a piece's `auth`:
 *
 *     PieceAuth.CustomAuth({
 *       props,
 *       required: true,
 *       ...connectionChecks({ props, check, account }),
 *     })
 *
 * The engine shows what they say to a person and writes it to its log.
 */
export function connectionChecks<Auth>({
  props,
  check,
  account,
  unknown,
}: {
  /** The fields of the `auth`, whose secret ones are kept out of messages. */
  props: Record<string, { type: string }>;
  /** A harmless request that posts nothing. Throws if anything is wrong. */
  check: (auth: Auth) => Promise<unknown>;
  /** The account's name as people know it, such as `@name@example.social`. */
  account: (auth: Auth) => Promise<string>;
  /**
   * The name if `account` fails. Without it the engine keeps the old one, which
   * is wrong for a name that says more than whose account it is.
   */
  unknown?: string;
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
        const advice = isCertain(error)
          ? ""
          : " Check what you entered, or try again later.";
        const hidden = { secrets: secretsOf(props, auth), content: [] };
        return { valid: false, error: safeMessage(error, hidden) + advice };
      }
    },
    getConnectionIdentifier: async ({
      auth,
    }: {
      auth: Auth;
    }): Promise<string | undefined> => {
      try {
        const hidden = { secrets: secretsOf(props, auth), content: [] };
        return labelOf(await account(auth), hidden) || unknown;
      } catch {
        return unknown;
      }
    },
  };
}
