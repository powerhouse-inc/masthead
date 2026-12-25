import { asText } from "./markdown.js";

const raw = (text: string) => `{% raw %}${text}{% endraw %}`;

describe("asText", () => {
  it.each([
    ["Vec<String> and <br>", "Vec&lt;String> and &lt;br>"],
    ["a \\<b> and \\\\<c>", "a &lt;b> and \\\\&lt;c>"],
    [
      "# A <h>\n\n> and <q>\n> and <r>",
      "# A &lt;h>\n\n> and &lt;q>\n> and &lt;r>",
    ],
    ["- one <x>\n  two <y>", "- one &lt;x>\n  two &lt;y>"],
    [
      "| a<b | c \\| <d> |\n|---|---|\n| <e> | f |",
      "| a&lt;b | c \\| &lt;d> |\n|---|---|\n| &lt;e> | f |",
    ],
    [
      "**<b>** [<l>](https://a.example/x) ![<i>](https://a.example/i.png)",
      "**&lt;b>** [&lt;l>](https://a.example/x) ![&lt;i>](https://a.example/i.png)",
    ],
    ["one\r\ntwo <x>", "one\ntwo &lt;x>"],
  ])("writes `<` outside code so that it stays text: %j", (markdown, safe) => {
    expect(asText(markdown)).toBe(safe);
  });

  it.each([
    "`Vec<String>` and ``a ` <b>``",
    "```\n<b> {{ x }}\n```",
    "~~~html\n<b>\n~~~",
    "    <indented>",
    "<https://a.example/x> and [a](<https://a.example/y z>)",
  ])("leaves code and addresses as they are: %j", (markdown) => {
    expect(asText(markdown)).toBe(markdown);
  });

  it("knows no templates unless asked", () => {
    expect(asText("{{ x }} {% y %}")).toBe("{{ x }} {% y %}");
  });

  describe("for a platform that runs Liquid", () => {
    const liquid = (markdown: string) => asText(markdown, { liquid: true });

    it.each([
      ["Write {{ user.name }} and", `Write ${raw("{{")} user.name }} and`],
      ["{% endfoo %} {{", `${raw("{%")} endfoo %} ${raw("{{")}`],
      ["{% endraw %}", `${raw("{%")} endraw %}`],
      ["\\{{ x }} {\\% y", `${raw("{{")} x }} ${raw("{%")} y`],
      ["&#123;&#x7b; z", `${raw("{{")} z`],
      ["a {`b`", `a ${raw("{")}\`b\``],
      // The platform puts such a span on a line of its own.
      ["use ```a b``` and ````c ` d```` here", "use `a b` and ``c ` d`` here"],
      ["a ``` lone and \\` one", "a &#96;&#96;&#96; lone and &#96; one"],
      ["say ~~~ here", "say &#126;&#126;&#126; here"],
      [
        "![{{ a }}](https://a.example/i.png)",
        "![{\u200b{ a }}](https://a.example/i.png)",
      ],
      ["[a](https://a.example/{{id}})", "[a](https://a.example/%7B%7Bid}})"],
      ["![<i>](https://a.example/i.png)", "![<i>](https://a.example/i.png)"],
      ["Vec<{{T}}>", `Vec&lt;${raw("{{")}T}}>`],
      // Raw tags would break a plain address apart.
      [
        "See https://a.example/{{id}} and https://a.example/?q={%x%}.",
        "See `https://a.example/{{id}}` and `https://a.example/?q={%x%}`.",
      ],
      [
        "GET https://api.example.com/users/<id> now",
        "GET <https://api.example.com/users/>&lt;id> now",
      ],
      [
        "Auto <https://a.example/{{a}}> link, [b](<https://a.example/{{b}}>)",
        "Auto `https://a.example/{{a}}` link, [b](<https://a.example/%7B%7Bb}}>)",
      ],
      // A brace of its own runs nothing, so it stays as written.
      ["<https://a.example/users/{id}>", "<https://a.example/users/{id}>"],
      // DEV drops these from a link's target.
      [
        "[t](https://a.example/users/<id>) [w](C:\\Users\\x_\\))",
        "[t](https://a.example/users/%3Cid%3E) [w](C:%5CUsers%5Cx_\\))",
      ],
      // DEV escapes an alt text itself, and shows its backticks.
      [
        "![run `npm <i>` now, ``a ` b``](https://a.example/i.png)",
        "![run npm <i> now, a  b](https://a.example/i.png)",
      ],
      // A shorter marker must be longer than every run inside.
      ["```a `` b```", "```a `` b```"],
      // In a table DEV reads `|` within code as the end of a cell.
      [
        "| `string \\| null` | b |\n|---|---|\n| `<a> \\| *{{x}}*` | c |",
        `| <code>string &#124; null</code> | b |\n|---|---|\n| <code>&lt;a&gt; &#124; &#42;${raw("{{")}x}}&#42;</code> | c |`,
      ],
    ])("keeps %j from being run", (markdown, safe) => {
      expect(liquid(markdown)).toBe(safe);
    });

    it.each([
      "`{{ x }}` and `{% y %}`",
      "```liquid\n{% if a %}<b>{% endif %}\n```",
      "> ```\n> {{ x }}\n> ```",
    ])("leaves code to the platform: %j", (markdown) => {
      expect(liquid(markdown)).toBe(markdown);
    });

    it.each([
      // The platform protects only code between fences.
      [
        "Text\n\n    {{ a }}\n    <b>\n\nMore",
        "Text\n\n```\n{{ a }}\n<b>\n```\n\nMore",
      ],
      ["- item\n\n      {{ a }}", "- item\n\n  ```\n  {{ a }}\n  ```"],
      ["```\n{{ a }}", "```\n{{ a }}\n```"],
      ["- ```\n  {{ a }}", "- ```\n  {{ a }}\n  ```"],
      // A fence inside must not end it early.
      ["```\nsay ``` {{ a }}\n```", "````\nsay ``` {{ a }}\n````"],
      // The platform breaks a post with a fence of tildes.
      ["~~~html\n<b>{{ a }}\n~~~", "```html\n<b>{{ a }}\n```"],
      // Only the language's name.
      ["```a{b<c d\nx\n```", "```abc\nx\n```"],
      ["``` js {1,3} title\nx\n```", "```js\nx\n```"],
      ["> ~~~\n> say ``` here\n> ~~~", "> ````\n> say ``` here\n> ````"],
      // The platform would turn such a line into a fence.
      [
        "```\n<code>\n{{ a }}\n</code>\n```",
        "```\n<code> \n{{ a }}\n</code> \n```",
      ],
    ])("fences code so that it stays code: %j", (markdown, safe) => {
      expect(liquid(markdown)).toBe(safe);
    });
  });
});
