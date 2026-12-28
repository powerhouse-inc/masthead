import {
  MemoryKeyStorage,
  RenownCryptoBuilder,
  RenownCryptoSigner,
} from "@renown/sdk/node";
import { hashActionV2, type Action } from "document-model";
import { expect, it } from "vitest";
import { deskAt } from "./renown-desk.js";

/** As Renown gives it, with capital letters. */
const ADA = `0x${"Ab".repeat(20)}`;
const id = ADA.toLowerCase();
const action = {
  ...{ id: "1", type: "SUBMIT", scope: "global" },
  ...{ timestampUtcMs: "2027-01-12T09:00:00.000Z", input: { by: { id } } },
} as unknown as Action;

async function browser() {
  const crypto = await new RenownCryptoBuilder()
    .withKeyPairStorage(new MemoryKeyStorage())
    .build();
  const user = { address: ADA, networkId: "eip155", chainId: 1 };
  const renown = {
    user: user as typeof user | undefined,
    did: crypto.did,
    signer: new RenownCryptoSigner(crypto, "Connect", user),
    getBearerToken: (options: { expiresIn: number }) =>
      crypto.getBearerToken(renown.user?.address ?? "", options),
    revalidate: () => Promise.resolve(true),
  };
  return { renown, desk: deskAt(id, () => renown), crypto };
}

it("signs in the spelling that the documents know, and gives nothing else away", async () => {
  const { renown, desk } = await browser();
  Object.assign(renown.user!, { credential: "secret", ens: { name: "ada" } });
  const [signed] = (await desk.sign("post", [action]))!;
  const { signer } = signed.context!;
  expect(signer).toEqual({
    user: { address: id, networkId: "eip155", chainId: 1 },
    app: { name: "Connect", key: renown.did },
    signatures: [expect.any(Array)],
  });
  const [, key, hash] = signer!.signatures[0];
  expect(key).toBe(renown.did);
  const target = { documentId: "post", branch: "main" };
  expect(hash).toBe(await hashActionV2(action, target, signer!));
  expect({ ...signed, context: undefined }).toEqual({
    ...{ ...action, context: undefined },
  });
});

it("does nothing for somebody who has gone, though the key is the same", async () => {
  const { renown, desk } = await browser();
  expect(await desk.token()).toMatch(/^ey/);
  // In another tab, somebody else signs in while this one signs.
  const signing = desk.sign("post", [action]);
  const token = desk.token();
  renown.user = { ...renown.user!, address: `0x${"Cd".repeat(20)}` };
  expect(await signing).toBeNull();
  expect(await token).toBeNull();
  renown.user = undefined;
  expect(await desk.token()).toBeNull();
  expect(await desk.sign("post", [action])).toBeNull();
});
