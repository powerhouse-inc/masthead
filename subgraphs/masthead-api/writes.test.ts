import { Publication } from "../../document-models/publication/index.js";
import {
  breakNextWrite,
  createNewsroom,
  furnished,
  PEOPLE,
  refusal,
} from "./testing.js";

const { admin, stranger } = PEOPLE;

describe("a write that goes wrong", () => {
  it("is told in plain words, and logged", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { api, driveId } = await createNewsroom();
    breakNextWrite(api);
    const before = api.snapshot();
    await expect(
      api.run("mastheadUpdateSettings", { driveId, name: "New" }, admin),
    ).rejects.toMatchObject(
      refusal("INTERNAL_SERVER_ERROR", /^Something went wrong.*Try again/),
    );
    expect(api.snapshot()).toEqual(before);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("shows no stack, which Apollo sends along in development", async () => {
    const { api, driveId } = await createNewsroom();
    for (const [name, person] of [
      ["mastheadRemoveMember", admin],
      ["mastheadRemoveMember", stranger],
    ]) {
      const error = await api
        .run(name, { driveId, id: admin }, person)
        .catch((thrown: unknown) => thrown as Error);
      expect((error as Error).stack).toBe((error as Error).message);
    }
  });

  it("is refused when someone else changed it in between", async () => {
    const { api, driveId, slotId } = await furnished();
    // Someone with write on the drive removes the slot past the API.
    api.beforeNextWrite((id) =>
      api.write(id, Publication.actions.removeSlot({ id: slotId })),
    );
    await expect(
      api.run("mastheadRemoveSlot", { driveId, id: slotId }, admin),
    ).rejects.toMatchObject(refusal("CONFLICT", /Someone else/));
  });
});
