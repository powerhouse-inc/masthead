import { expect, it, vi } from "vitest";
import { roomFor } from "../../dev/testing.js";
import type { MayBeOut, PostDoc } from "../newsroom.js";
import { OUT_MEANWHILE } from "../may-be-out.js";
import { Refused } from "./errors.js";
import { reviewActions } from "./reviewing.js";
import type { Work } from "./work.js";

const kettle = roomFor("dario").post("kettle");
const onX: MayBeOut = {
  ...{ channelId: "x", state: "UNCLEAR", at: null, url: null },
};

const rules = {
  ...{ reviewers: ["dario"], requiredApprovals: 1, allowSelfApproval: false },
};

/** What the server says of notices, each time that the page looks again. */
function at(looks: readonly (readonly MayBeOut[])[]) {
  let now: PostDoc = kettle;
  let nth = 0;
  const send = vi.fn(() => Promise.resolve({ status: "APPROVED" }));
  const work = {
    address: "dario",
    copy: () => ({ publication: { rules } }),
    watch: {
      fresh() {
        now = { ...now, mayBeOut: looks[Math.min(nth++, looks.length - 1)] };
        return Promise.resolve();
      },
    },
    post: () => now,
    send,
    run: (task: (until: number) => Promise<unknown>) =>
      task(0).then(
        (value) => ({ ok: true, value }),
        (error: Refused) => ({ ok: false, error: { message: error.message } }),
      ),
  };
  return { send, actions: reviewActions(work as unknown as Work) };
}
const refused = { ok: false, error: { message: OUT_MEANWHILE } };

it("signs nothing if a notice came in since it was read", async () => {
  const { send, actions } = at([[onX]]);
  expect(await actions.approve(kettle)).toMatchObject(refused);
  expect(send).not.toHaveBeenCalled();
});

it("looks for a notice again before each new try", async () => {
  const { send, actions } = at([[], [onX]]);
  // Somebody else has approved it at the same moment.
  send.mockRejectedValueOnce(new Refused("Newer.", "CONFLICT"));
  expect(await actions.approve(kettle)).toMatchObject(refused);
  expect(send).toHaveBeenCalledTimes(1);
});

it("looks for the notices of a place, and only for those", async () => {
  const its = at([[onX]]);
  expect(await its.actions.approveDestination(kettle, "x")).toMatchObject(
    refused,
  );
  expect(its.send).not.toHaveBeenCalled();
  const other = at([[{ ...onX, channelId: "elsewhere" }]]);
  await other.actions.approveDestination(kettle, "x");
  expect(other.send).toHaveBeenCalledTimes(1);
});
