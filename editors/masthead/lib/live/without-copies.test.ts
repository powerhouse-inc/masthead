import { describe, expect, it } from "vitest";
import { serverWithoutCopies } from "./without-copies.js";

const url = "https://switchboard.example.org/d/chat";
const router = { describeRouting: () => ({}) };

describe("the server of a Connect without copies", () => {
  it("is where its first drive is", () => {
    const connect = { reactorClient: router, defaultDrivesUrl: url };
    expect(serverWithoutCopies(connect)).toBe(
      "https://switchboard.example.org",
    );
    const behind = { ...connect, defaultDrivesUrl: "https://a.org/sb/d/chat/" };
    expect(serverWithoutCopies(behind)).toBe("https://a.org/sb");
  });

  it("isn't guessed at anywhere else", () => {
    const connect = { reactorClient: router, defaultDrivesUrl: url };
    for (const other of [
      undefined,
      {},
      { ...connect, reactorClientModule: {} },
      { ...connect, reactorClient: {} },
      { ...connect, defaultDrivesUrl: undefined },
      { ...connect, defaultDrivesUrl: "chat" },
      { ...connect, defaultDrivesUrl: "https://a.org/chat" },
    ]) {
      expect(serverWithoutCopies(other)).toBeUndefined();
    }
  });
});
