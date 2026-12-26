/** An https server of its own for a test, with a certificate that it trusts. */
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { RequestListener } from "node:http";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";

export interface Certificate {
  key: string;
  cert: string;
}

// ── a certificate, byte by byte, as X.509 wants it ────────────────────────

/** One value: what it is, how long it is, and what is in it. */
function der(tag: number, ...parts: Uint8Array[]): Buffer {
  const body = Buffer.concat(parts);
  const length =
    body.length < 128
      ? [body.length]
      : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}
const list = (...parts: Uint8Array[]) => der(0x30, ...parts);
const hex = (text: string) => Buffer.from(text, "hex");
const COMMON_NAME = hex("0603550403");
const ALTERNATIVE_NAMES = hex("0603551d11");
const CONSTRAINTS = hex("0603551d13");
const ECDSA_WITH_SHA256 = hex("06082a8648ce3d040302");

const HOUR = 3600_000;
const time = (at: number) =>
  der(
    0x17,
    Buffer.from(
      new Date(at).toISOString().replace(/^20|\D|\d{3}Z$/g, "") + "Z",
    ),
  );

/** Made for this run only, so that no key lies in the project. */
export function certificateFor(names: readonly string[]): Certificate {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const name = list(
    der(0x31, list(COMMON_NAME, der(0x0c, Buffer.from(names[0])))),
  );
  const all = names.map((one) => der(0x82, Buffer.from(one)));
  const content = list(
    der(0xa0, der(0x02, hex("02"))),
    der(0x02, Buffer.from([1]), randomBytes(8)),
    list(ECDSA_WITH_SHA256),
    name,
    list(time(Date.now() - 48 * HOUR), time(Date.now() + 48 * HOUR)),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    der(
      0xa3,
      list(
        list(ALTERNATIVE_NAMES, der(0x04, list(...all))),
        list(CONSTRAINTS, der(0x04, list(der(0x01, hex("ff"))))),
      ),
    ),
  );
  const seal = Buffer.concat([hex("00"), sign("sha256", content, privateKey)]);
  const whole = list(content, list(ECDSA_WITH_SHA256), der(0x03, seal));
  const lines = whole.toString("base64").replace(/.{64}/g, "$&\n");
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`,
  };
}

export async function startHttps(
  certificate: Certificate,
  answer: RequestListener,
  { host = "127.0.0.1", port = 0 } = {},
) {
  const server = createServer(certificate, answer);
  await new Promise<void>((go) => {
    server.listen(port, host, go);
  });
  return {
    port: (server.address() as AddressInfo).port,
    stop: () =>
      new Promise<void>((go) => {
        server.closeAllConnections();
        server.close(() => go());
      }),
  };
}
