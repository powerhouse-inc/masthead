import { testDatabase } from "../testing.js";
import { Passing, Unusable, type Fetched } from "./files.js";
import {
  createCopier,
  missingImages,
  type Copier,
  type CopierParts,
} from "./images.js";
import { relationalLedger } from "./ledger.js";
import { publishingTables } from "./tables.js";

const ledger = relationalLedger(() => publishingTables(testDatabase));
const MINUTE = 60_000;
const START = Date.parse("2027-01-04T09:00:00.000Z");
const log = vi.spyOn(console, "error");

let count = 0;
let postId: string;
let copier: Copier;
let fetchImage: ReturnType<typeof vi.fn<CopierParts["fetchImage"]>>;
const image = (name: string) => ({
  ...{ address: `https://a.example/${name}`, shown: `a.example/${name}` },
});
const fetched = (data: string): Fetched => ({
  ...{ name: `${crypto.randomUUID()}.png`, mime_type: "image/png", bytes: 3 },
  ...{ width: 1, height: 2, data, problem: null },
});
const make = () =>
  createCopier({ ledger, fetchImage, sleep: () => Promise.resolve() });
const rows = async () => {
  const found = await ledger.imagesOf(postId);
  return found.toSorted((a, b) => (a.address < b.address ? -1 : 1));
};
const states = async () => (await rows()).map(({ state }) => state);
/** What people find under the copy's name. */
const shown = async (index = 0) =>
  (await ledger.file((await rows())[index].name!))?.data;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  log.mockReset().mockImplementation(() => {});
  postId = `images-${++count}`;
  fetchImage = vi.fn(() => Promise.resolve(fetched("AAAA")));
  copier = make();
});
afterEach(() => {
  copier.stop();
  vi.useRealTimers();
});

it("copies what a post wants, once", async () => {
  await ledger.wantImages(postId, [image("a"), image("b")]);
  await Promise.all([copier.copy(postId), copier.copy(postId)]);
  expect(await states()).toEqual(["copied", "copied"]);
  expect(await shown()).toBe("AAAA");
  fetchImage.mockImplementation(() => Promise.resolve(fetched("BBBB")));
  await ledger.wantImages(postId, [image("a")]);
  await copier.copy(postId);
  expect(await shown()).toBe("AAAA");
  expect(fetchImage).toHaveBeenCalledTimes(2);
});

it("keeps the first copy if two processes fetch the same image", async () => {
  await ledger.wantImages(postId, [image("a")]);
  const answers = [
    Promise.withResolvers<Fetched>(),
    Promise.withResolvers<Fetched>(),
  ];
  let calls = 0;
  fetchImage.mockImplementation(() => answers[calls++].promise);
  const other = make();
  const both = [copier.copy(postId), other.copy(postId)];
  await vi.waitFor(() => expect(calls).toBe(2));
  answers[1].resolve(fetched("second"));
  await both[1];
  answers[0].resolve(fetched("first"));
  await both[0];
  expect(await shown()).toBe("second");
  // The other one is nobody's.
  expect(await ledger.filesOf(postId)).toHaveLength(1);
});

it("tries again after a failure that passes, for three quarters of an hour", async () => {
  await ledger.wantImages(postId, [image("a")]);
  fetchImage.mockRejectedValue(new Passing("Its server is busy."));
  await copier.copy(postId);
  expect(fetchImage).toHaveBeenCalledTimes(3);
  expect(await rows()).toMatchObject([
    { state: "wanted", problem: "Its server is busy.", tries: 1 },
  ]);
  // Not before its time.
  await copier.copy(postId);
  expect(fetchImage).toHaveBeenCalledTimes(3);
  for (const wait of [0.5, 2, 10, 30]) {
    expect(await states()).toEqual(["wanted"]);
    vi.setSystemTime(Date.now() + wait * MINUTE);
    await copier.copy(postId);
  }
  expect(await states()).toEqual(["failed"]);
  expect(fetchImage).toHaveBeenCalledTimes(15);
  vi.setSystemTime(Date.now() + 600 * MINUTE);
  await copier.copy(postId);
  expect(fetchImage).toHaveBeenCalledTimes(15);
});

it("doesn't try again what can't work, and holds up no other", async () => {
  await ledger.wantImages(postId, [image("a"), image("b")]);
  fetchImage.mockImplementation((address) =>
    address.endsWith("a")
      ? Promise.reject(new Unusable("It is larger than 8 MB."))
      : Promise.resolve(fetched("BBBB")),
  );
  await copier.copy(postId);
  expect(await states()).toEqual(["failed", "copied"]);
  expect(fetchImage).toHaveBeenCalledTimes(2);
  expect(log).not.toHaveBeenCalled();
});

it("finishes after a restart, or once the database is back", async () => {
  await ledger.wantImages(postId, [image("a")]);
  fetchImage.mockImplementation(() => new Promise(() => {}));
  void copier.copy(postId);
  await vi.waitFor(() => expect(fetchImage).toHaveBeenCalled());
  copier.stop();

  fetchImage.mockImplementation(() => Promise.resolve(fetched("AAAA")));
  copier = make();
  const wanting = vi.spyOn(ledger, "postsWantingImages");
  wanting.mockRejectedValueOnce(new Error("The database is down"));
  await copier.sweep();
  expect(await states()).toEqual(["wanted"]);
  await copier.sweep();
  await copier.idle();
  expect(await states()).toEqual(["copied"]);
  wanting.mockRestore();
});

it("goes on by itself at the time that it has set", async () => {
  vi.useRealTimers();
  await ledger.wantImages(postId, [image("a")]);
  const [row] = await rows();
  const soon = new Date(Date.now() + 50).toISOString();
  await ledger.changeImage(row, { next_at: soon });
  await copier.copy(postId);
  expect(fetchImage).not.toHaveBeenCalled();
  await vi.waitFor(async () => expect(await states()).toEqual(["copied"]));
});

it("says what keeps people from approving, image by image", async () => {
  const all = ["a", "b", "c", "d", "e"].map(image);
  await ledger.wantImages(postId, all.slice(0, 4));
  const [a, b, c] = await rows();
  const at = (minutes: number) =>
    new Date(START + minutes * MINUTE).toISOString();
  await ledger.changeImage(a, { state: "copied", name: "a.png", at: at(5) });
  await ledger.changeImage(b, { state: "failed", problem: "It is gone." });
  await ledger.changeImage(c, { problem: "Its server is busy." });
  const missing = await missingImages(ledger, postId, all, at(4));
  expect(missing).toEqual([
    expect.stringMatching(/example\/a was copied only now\. Look at the copy/),
    expect.stringMatching(
      /example\/b can't be copied\. It is gone\. Use anoth/,
    ),
    expect.stringMatching(/example\/c isn't copied yet\. Its server is busy/),
    expect.stringMatching(/example\/d is still being copied/),
    expect.stringMatching(/example\/e is still being copied/),
  ]);
  expect(await missingImages(ledger, postId, all, at(5))).toHaveLength(4);
  expect(await missingImages(ledger, postId, [], at(5))).toEqual([]);
});
