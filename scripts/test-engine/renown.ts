/**
 * Stands in for Renown, the service people sign in with. Its answers are real
 * credentials, signed by test wallets, so the Switchboard checks them with its
 * own code. Nobody outside this computer is asked.
 */
import {
  buildAndSignCredential,
  MemoryKeyStorage,
  RenownBuilder,
  RenownCryptoBuilder,
  RenownCryptoSigner,
} from "@renown/sdk/node";
import type { Action } from "document-model";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire, findPackageJSON } from "node:module";
import { pathToFileURL } from "node:url";
import { signed } from "../../subgraphs/masthead-api/testing-reactor.js";

interface Wallet {
  address: `0x${string}`;
  signTypedData: Parameters<typeof buildAndSignCredential>[0]["signTypedData"];
}

/** Renown's own library for wallets. The project has none. */
const { privateKeyToAccount } = await (async () => {
  const sdk = findPackageJSON("@renown/sdk", import.meta.url);
  if (!sdk) throw new Error("There is no @renown/sdk");
  const file = createRequire(realpathSync(sdk)).resolve("viem/accounts");
  return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
    privateKeyToAccount: (key: `0x${string}`) => Wallet;
  };
})();

/** Always the same wallet for the same name. */
const walletOf = (name: string): Wallet => {
  const key = createHash("sha256").update(`masthead-test:${name}`);
  return privateKeyToAccount(`0x${key.digest("hex")}`);
};

export const addressOf = (name: string) => walletOf(name).address.toLowerCase();

export interface Person {
  address: string;
  /** For the header `Authorization`. It is valid for a few seconds only. */
  token: () => Promise<string>;
  /** Signs what the person does to a document, as the app does. */
  sign: (documentId: string, actions: Action[]) => Promise<Action[]>;
}

export async function startRenown(port: number) {
  const credentials = new Map<string, object>();
  const keyOf = (address: string | null, appKey: string | null) =>
    `${address?.toLowerCase()} ${appKey}`;

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://renown.test");
    const { searchParams: asked, pathname } = url;
    const credential =
      pathname === "/api/auth/credential"
        ? credentials.get(
            keyOf(
              asked.get("address"),
              asked.get("appId") ?? asked.get("connectId"),
            ),
          )
        : undefined;
    response.setHeader("content-type", "application/json");
    // A socket that is used again just as it closes looks like a failure.
    response.setHeader("connection", "close");
    response
      .writeHead(credential ? 200 : 404)
      .end(JSON.stringify({ credential: credential ?? null }));
  });
  await new Promise<void>((go) => server.listen(port, "127.0.0.1", go));

  /** Lets a key sign for the person's wallet, as a sign-in does. */
  async function issue(name: string, appKey: string) {
    const { address, signTypedData } = walletOf(name);
    const credential = await buildAndSignCredential({
      signTypedData,
      address,
      chainId: 1,
      app: "masthead-test",
      appId: appKey,
      expiresInDays: 1,
    });
    credentials.set(keyOf(address, appKey), credential);
  }

  return {
    url: `http://127.0.0.1:${port}`,

    /** Somebody who is signed in. */
    async person(name: string): Promise<Person> {
      const crypto = await new RenownCryptoBuilder()
        .withKeyPairStorage(new MemoryKeyStorage())
        .build();
      await issue(name, crypto.did);
      const address = addressOf(name);
      const user = { address, networkId: "eip155", chainId: 1 };
      const signer = new RenownCryptoSigner(crypto, "masthead", user);
      return {
        address,
        token: () => crypto.getBearerToken(address),
        sign: (documentId, actions) => signed(signer, documentId, actions),
      };
    },

    /** Signs a Switchboard in, as `ph login` does in its folder. */
    async signIn(name: string, folder: string) {
      const switchboard = await new RenownBuilder("ph-cli", {
        baseUrl: `http://127.0.0.1:${port}`,
        storagePath: `${folder}/.renown.json`,
        keyPath: `${folder}/.keypair.json`,
      }).build();
      await issue(name, switchboard.did);
      await switchboard.login(`did:pkh:eip155:1:${addressOf(name)}`);
    },

    stop: () => new Promise((go) => server.close(go)),
  };
}
