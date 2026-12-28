/** Images from a server that is really asked, over https. */
import tls from "node:tls";
import type { RequestListener } from "node:http";
import type * as SafeFetch from "../../../lib/safe-fetch.js";
import { certificateFor, startHttps } from "../../../lib/testing-https.js";
import { testDatabase } from "../testing.js";
import { fetchImage } from "./files.js";
import { createCopier, MOST_AT_ONCE } from "./images.js";
import { relationalLedger } from "./ledger.js";
import { publishingTables } from "./tables.js";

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

describe("a server that sends all but the last bytes", () => {
  const ledger = relationalLedger(() => publishingTables(testDatabase));
  const file = png(MEGABYTE);

  it("takes no more memory for many posts, and holds up nobody else for long", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let open = 0;
    let most = 0;
    answer = (request, response) => {
      if (request.url?.startsWith("/fast")) {
        response.end(file);
        return;
      }
      most = Math.max(most, ++open);
      response.on("close", () => open--);
      response.setHeader("content-length", file.length);
      response.write(file.subarray(0, -1));
    };
    const want = (postId: string, names: string[]) =>
      ledger.wantImages(
        postId,
        names.map((name) => ({
          address: `https://localhost:${server.port}/${name}.png`,
          shown: name,
        })),
      );
    const slow = Array.from({ length: 12 }, (_, n) => `slow-${n}`);
    for (const id of slow) {
      await want(
        id,
        [1, 2, 3, 4].map((n) => `${id}-${n}`),
      );
    }
    const limit = 500;
    const copier = createCopier({
      ...{ ledger, sleep: () => Promise.resolve() },
      fetchImage: (address) => fetchImage(address, limit),
    });
    // As after a start: all of them at once.
    const all = slow.map((id) => copier.copy(id));
    await vi.waitFor(() => expect(open).toBe(MOST_AT_ONCE));
    await want("fast", ["fast"]);
    const start = performance.now();
    await copier.copy("fast");
    // It has waited for longer than a fetch may take, and that doesn't count.
    expect(performance.now() - start).toBeGreaterThan(limit / 2);
    expect(await ledger.imagesOf("fast")).toMatchObject([{ state: "copied" }]);
    // Not even one of the others is through with its first image by then.
    const others = await Promise.all(slow.map((id) => ledger.imagesOf(id)));
    expect(others.flat().filter(({ tries }) => tries > 0).length).toBeLessThan(
      others.flat().length / 2,
    );
    expect(most).toBe(MOST_AT_ONCE);
    copier.stop();
    await Promise.all(all);
    expect(open).toBe(0);
  });
});
