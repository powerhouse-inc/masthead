import { isDocumentCreator } from "document-model";
import { newSigner } from "../testing-reactor.js";
import { publicKeyOf } from "./switchboard.js";

describe("publicKeyOf", () => {
  it("gives the key that a did:key spells", async () => {
    // Half of all keys have the other sign.
    for (let n = 0; n < 8; n++) {
      const { app, publicKey } = await newSigner();
      const { kty, crv, x, y } = await crypto.subtle.exportKey(
        "jwk",
        publicKey,
      );
      expect(publicKeyOf(app.key)).toEqual({ kty, crv, x, y });
      expect(isDocumentCreator(publicKeyOf(app.key), app.key)).toBe(true);
    }
  });

  it.each(["", "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK"])(
    "refuses %s",
    (did) => {
      expect(() => publicKeyOf(did)).toThrow(/isn't a P-256 key/);
    },
  );
});
