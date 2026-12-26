/** Images from a server that is really asked, over https. */
import tls from "node:tls";
import type { RequestListener } from "node:http";
import type * as SafeFetch from "../../../lib/safe-fetch.js";
import { certificateFor, startHttps } from "../../../lib/testing-https.js";
import { fetchImage } from "./files.js";

vi.mock("../../../lib/safe-fetch.js", async (original) => {
  const real = await original<typeof SafeFetch>();
  // The server is on this computer.
  const safeFetch: typeof real.safeFetch = (address, options) =>
    real.safeFetch(address, options, { allowPrivate: true });
  return { ...real, safeFetch };
});

const MEGABYTE = 1024 * 1024;
let answer: RequestListener;
let server: Awaited<ReturnType<typeof startHttps>>;

beforeAll(async () => {
  const certificate = certificateFor(["localhost"]);
  tls.setDefaultCACertificates([
    ...tls.getCACertificates("default"),
    certificate.cert,
  ]);
  server = await startHttps(certificate, (request, response) =>
    answer(request, response),
  );
});
afterAll(() => server.stop());

/** A PNG of so many bytes, as its first ones say. */
function png(bytes: number): Buffer {
  const file = Buffer.alloc(bytes);
  file.write("\x89PNG\r\n\x1a\n", "latin1");
  file.set([0, 0, 0, 4, 0, 0, 0, 5], 16);
  return file;
}
const get = () => fetchImage(`https://localhost:${server.port}/p.png`);

it.each([5.5, 7.9, 8])("takes an image of %d MB", async (size) => {
  const file = png(size * MEGABYTE);
  answer = (_, response) => response.end(file);
  const got = await get();
  expect(got).toMatchObject({ bytes: file.length, width: 4, height: 5 });
  expect(Buffer.from(got.data!, "base64").equals(file)).toBe(true);
});

it.each([true, false])(
  "takes none that is larger, whether it says so (%s)",
  async (says) => {
    const file = png(8 * MEGABYTE + 1);
    answer = (_, response) => {
      if (says) response.setHeader("content-length", file.length);
      response.write(file.subarray(0, 100));
      response.end(file.subarray(100));
    };
    await expect(get()).rejects.toThrow("It is larger than 8 MB.");
  },
);
