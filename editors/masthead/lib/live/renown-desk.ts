/** The desk of whoever is signed in with Renown in this browser. */
import {
  signActionV2,
  type Action,
  type ActionSigner,
  type ISigner,
} from "document-model";
import type { Desk } from "./api.js";

/** What this needs of `IRenown`. */
export interface SignedIn {
  /** Read from the browser each time, which other tabs change as well. */
  readonly user:
    | { address: string; networkId: string; chainId: number }
    | undefined;
  readonly did: string;
  readonly signer: Pick<ISigner, "app" | "sign">;
  getBearerToken: (options: { expiresIn: number }) => Promise<string>;
  /** Signs out if Renown says that the sign-in is over. */
  revalidate: () => Promise<unknown>;
}

/** In seconds. As long as Connect's own, so a slow clock doesn't matter. */
const EXPIRES_IN = 600;

/**
 * One desk for one address. All people at a browser share its key, so it looks
 * before and after each signature whether they are still there. Nothing is
 * kept: neither the token nor the key ever leaves this file.
 */
export function deskAt(
  address: string,
  renown: () => SignedIn | undefined,
): Desk {
  const here = () => {
    const now = renown();
    return now?.user?.address.toLowerCase() === address ? now : undefined;
  };
  return {
    address,

    async recheck() {
      await here()
        ?.revalidate()
        .catch(() => undefined);
    },

    async token() {
      const token = await here()?.getBearerToken({ expiresIn: EXPIRES_IN });
      return here() && token ? token : null;
    },

    async sign(documentId, actions) {
      const now = here();
      if (!now?.user) return null;
      const { networkId, chainId } = now.user;
      // Renown may write the address with capital letters. The documents compare
      // it as it is, so it is signed in the one spelling that they know.
      const signer = {
        user: { address, networkId, chainId },
        app: { name: now.signer.app?.name ?? "", key: now.did },
      };
      const target = { documentId, branch: "main" };
      const signed = await Promise.all(
        actions.map(async (action): Promise<Action> => {
          const signature = await signActionV2({
            ...{ action, target, signer },
            sign: (message: Uint8Array) => now.signer.sign(message),
          });
          const whole: ActionSigner = { ...signer, signatures: [signature] };
          return { ...action, context: { signer: whole } };
        }),
      );
      return here() ? signed : null;
    },
  };
}
