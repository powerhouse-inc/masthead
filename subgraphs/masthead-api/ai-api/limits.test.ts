import { createSlots } from "./limits.js";

it("lets one request hold three parts of files", () => {
  const slots = createSlots();
  const request = {};
  for (let n = 0; n < 3; n++) slots.part(request);
  expect(() => slots.part(request)).toThrow(/Wait/);
  expect(() => slots.part({})).not.toThrow();
});
