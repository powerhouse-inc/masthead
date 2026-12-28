import { postLink } from "./post-link.js";

const read = (text: string) => {
  const found = postLink(text);
  return "url" in found ? found.url.href : found.problem;
};

it.each([
  [
    " https://a.example/p/x?utm_source=a&b=2#top\n",
    "https://a.example/p/x?utm_source=a&b=2#top",
  ],
  ["https:a.example/p/x", "https://a.example/p/x"],
  ["HTTPS://A.example/p/ü", "https://a.example/p/%C3%BC"],
])("reads %j", (text, href) => {
  expect(read(text)).toBe(href);
});

it.each([
  ["https://a.example/p/my post", /a space/],
  ["https://a.example/p/1\nhttps://a.example/p/2", /a space/],
  ["https://a.example/p/\u200b1", /invisible/],
  ["https://a.example/\u0007", /invisible/],
  ["https://a.example/{link}", /\{link\} in it/],
  ["https://a.example/?u=%7blink%7D", /\{link\} in it/],
  ["https://", /isn't a link/],
  ["not a link", /start with https/],
  ["http://a.example/p", /start with https/],
  ["javascript:alert(1)", /start with https/],
  ["https://ada:secret@a.example/p", /password/],
  [`https://a.example/${"a".repeat(2000)}`, /2,000/],
  [`https://a.example/${"ü".repeat(400)}`, /2,000/],
])("refuses %j", (text, why) => {
  expect(read(text)).toMatch(why);
});
