import net from "node:net";
import { modules } from "../../integrations/registry.js";
import { PLATFORMS, sendTo } from "./platforms-testing.js";
import { MP4, WHOLE_INPUT } from "./testing.js";

const sending = modules
  .filter(({ delivery }) => delivery.kind === "piece")
  .map(({ id }) => id);

/** Where the pieces have connected to. */
const hosts = new Set<string>();

beforeAll(() => {
  const { prototype } = net.Socket;
  const connect = Reflect.get(prototype, "connect") as () => net.Socket;
  vi.spyOn(prototype, "connect").mockImplementation(function (
    this: net.Socket,
    ...args: unknown[]
  ) {
    const [given] = [args].flat(2) as { host?: string }[];
    hosts.add(String(given.host));
    return Reflect.apply(connect, this, args) as net.Socket;
  });
});
afterAll(() => {
  expect(hosts.size).toBeGreaterThan(0);
  // Not one request has left this computer, whatever address a piece has.
  expect([...hosts]).toEqual(["127.0.0.1"]);
});

describe("the platforms that are played for the previews", () => {
  it("are those that a piece posts to", () => {
    expect(Object.keys(PLATFORMS).sort()).toEqual(sending.toSorted());
  });

  it.each(sending)("take what the piece of %s sends", async (id) => {
    const [image] = WHOLE_INPUT.media;
    const video = { ...image, kind: "VIDEO" as const, mimeType: "video/mp4" };
    const media = [[image], []];
    const content = modules.find((one) => one.id === id)!.content;
    if (content.video.use !== "none") {
      media.push([{ ...video, bytes: MP4.length }]);
    }
    for (const files of media) {
      const input = { ...WHOLE_INPUT, media: files };
      const { posts, error } = await sendTo(id, input);
      expect(error).toBeNull();
      const sent = posts.map(({ body }) => body.toString()).join("\n");
      expect(sent).toContain("unpublished");
    }
  });
});
