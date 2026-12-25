import { withReaders } from "./readers.js";

it.each([
  [0, "Tide letter · 0 readers"],
  [1, "Tide letter · 1 reader"],
  [1284, "Tide letter · 1,284 readers"],
  // Never as 0, which would look safe.
  [undefined, "Tide letter · number of readers unknown"],
])("names a newsletter with its %s readers", (count, name) => {
  expect(withReaders("Tide letter", count)).toBe(name);
});
