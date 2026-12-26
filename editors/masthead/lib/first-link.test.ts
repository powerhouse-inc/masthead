import { expect, it } from "vitest";
import { lostLink } from "./first-link.js";

const drive = { id: "rXk6vD3w", slug: "start" };
const HERE = "https://connect.example/base/d/the-daily-rXk6vD3w";

it.each([
  ["by the drive's id", "https://connect.example/base/d/rXk6vD3w#/post/7"],
  ["after signing in", `${HERE}?user=did:pkh:1:0xada#/post/7`],
  [
    "under an earlier name",
    "https://connect.example/base/d/old-rXk6vD3w#/post/7",
  ],
  ["by its slug", "https://connect.example/base/d/start#/post/7"],
])("brings the link back that Connect has dropped: %s", (_, first) => {
  expect(lostLink(first, HERE, drive)).toBe(`${HERE}#/post/7`);
});

it("keeps what stands in the address besides", () => {
  const now = `${HERE}?theme=dark`;
  expect(lostLink(`${HERE}#/board`, now, drive)).toBe(`${now}#/board`);
});

it.each([
  [
    "another drive was opened first",
    "https://connect.example/base/d/x#/post/7",
  ],
  ["it had none", HERE],
  ["it isn't one of Masthead's", `${HERE}#access_token=1`],
  ["nothing is known of it", undefined],
])("leaves the address alone: %s", (_, first) => {
  expect(lostLink(first, HERE, drive)).toBeNull();
});

it("never takes somebody away from where they are", () => {
  expect(lostLink(`${HERE}#/post/7`, `${HERE}#/board`, drive)).toBeNull();
});
