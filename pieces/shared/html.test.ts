import { escapeHtml } from "./html.js";

it("writes text so that it stays text in HTML", () => {
  expect(escapeHtml(`<script a="1">&lt; 'x'`)).toBe(
    "&lt;script a=&quot;1&quot;&gt;&amp;lt; 'x'",
  );
});
