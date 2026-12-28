import type { AddressInfo } from "node:net";
import net from "node:net";
import { describe, expect, it } from "vitest";
import "./only-here.js";
import { createOnce, signInPage } from "./sign-in-page.js";

describe("a server of `pnpm local`", () => {
  type Listen = (server: net.Server, go: () => void) => void;
  it.each<[string, Listen]>([
    ["with nothing", (server, go) => server.once("listening", go).listen()],
    ["with a function", (server, go) => server.listen(go)],
    ["with a port", (server, go) => server.listen(0, go)],
    ["with a host", (server, go) => server.listen(0, "0.0.0.0", go)],
    ["with a port and undefined", (s, go) => s.listen(0, undefined, go)],
    ["with options", (s, go) => s.listen({ port: 0, host: "::" }, go)],
    ["with options that name no port", (s, go) => s.listen({}, go)],
  ])("listens on this computer only: %s", async (_, listen) => {
    const server = net.createServer();
    await new Promise<void>((go) => listen(server, go));
    const { address, port } = server.address() as AddressInfo;
    expect(address).toBe("127.0.0.1");
    expect(port).toBeGreaterThan(0);
    await new Promise((go) => server.close(go));
  });
});

describe("the page to sign in on", () => {
  it("has a form whose value counts once, and no link that signs in", () => {
    const once = createOnce();
    const value = once.make();
    const asked = new URLSearchParams({
      ...{ app: 'did:key:"a"', returnUrl: "http://localhost:6790/" },
    });
    const people = [{ name: "Ada", address: "0xada" }];
    const page = signInPage(people, asked, value);
    expect(page).toContain(`name="once" value="${value}"`);
    expect(page).toContain('method="post"');
    expect(page).not.toContain("<a ");
    expect(page).not.toContain('"a"');
    expect(once.take(null)).toBe(false);
    expect(once.take("made up")).toBe(false);
    expect(once.take(value)).toBe(true);
    expect(once.take(value)).toBe(false);
  });
});
