/**
 * A publication's own OpenRouter key, as it is stored: encrypted with
 * AES-256-GCM, with a key that comes from the Switchboard's master key. The
 * publication's id is additional data, so that a row copied to another
 * publication opens nothing.
 */
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import type { Environment } from "../ai/deps.js";
import { keyUnreadable, MASTER_KEY, noMasterKey } from "./problems.js";

export { MASTER_KEY };

const TAG_BYTES = 16;

/** In base64, each of them. */
export interface Sealed {
  iv: string;
  tag: string;
  data: string;
}

export const hasMasterKey = (env: Environment) =>
  Boolean(env[MASTER_KEY]?.trim());

function cipherKey(env: Environment): Buffer {
  const master = env[MASTER_KEY]?.trim();
  if (!master) throw noMasterKey();
  return Buffer.from(
    hkdfSync("sha256", master, "", "masthead publication ai key v1", 32),
  );
}

export function seal(
  key: string,
  publicationId: string,
  env: Environment,
): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(env), iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(publicationId));
  const data = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

export function open(
  { iv, tag, data }: Sealed,
  publicationId: string,
  env: Environment,
): string {
  const secret = cipherKey(env);
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      secret,
      Buffer.from(iv, "base64"),
      // Without this, a tag cut short would be taken.
      { authTagLength: TAG_BYTES },
    );
    decipher.setAAD(Buffer.from(publicationId));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(data, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw keyUnreadable();
  }
}
