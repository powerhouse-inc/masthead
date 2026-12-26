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

const derive = (from: string, use: string) =>
  Buffer.from(hkdfSync("sha256", from, "", use, 32));

function cipherKey(env: Environment): Buffer {
  const master = env[MASTER_KEY]?.trim();
  if (!master) throw noMasterKey();
  return derive(master, "masthead publication ai key v1");
}

function encrypt(secret: Buffer, text: string, belongsTo: string): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret, iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(belongsTo));
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

function decrypt(
  secret: Buffer,
  { iv, tag, data }: Sealed,
  belongsTo: string,
): string {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    secret,
    Buffer.from(iv, "base64"),
    // Without this, a tag cut short would be taken.
    { authTagLength: TAG_BYTES },
  );
  decipher.setAAD(Buffer.from(belongsTo));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

export function seal(
  key: string,
  publicationId: string,
  env: Environment,
): Sealed {
  return encrypt(cipherKey(env), key, publicationId);
}

export function open(
  sealed: Sealed,
  publicationId: string,
  env: Environment,
): string {
  const secret = cipherKey(env);
  try {
    return decrypt(secret, sealed, publicationId);
  } catch {
    throw keyUnreadable();
  }
}

/**
 * A kept answer is opened by its `request` id only, which isn't stored: who
 * reads the database reads no text.
 */
export function sealAnswer(
  answer: unknown,
  requestId: string,
  belongsTo: string,
): string {
  const secret = derive(requestId, "masthead ai answer v1");
  return JSON.stringify(encrypt(secret, JSON.stringify(answer), belongsTo));
}

export function openAnswer(
  stored: string,
  requestId: string,
  belongsTo: string,
): unknown {
  const secret = derive(requestId, "masthead ai answer v1");
  const sealed = JSON.parse(stored) as Sealed;
  return JSON.parse(decrypt(secret, sealed, belongsTo)) as unknown;
}
