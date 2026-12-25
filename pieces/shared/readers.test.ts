import { withReaders } from "./readers.js";

it.each([
  [0, "Tide letter · 0 readers"],
  [1, "Tide letter · 1 reader"],
  [1284, "Tide letter · 1,284 readers"],
])("names a newsletter with its %s readers", (count, name) => {
  expect(withReaders("Tide letter", count)).toBe(name);
});
