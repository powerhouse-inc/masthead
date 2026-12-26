/**
 * Loaded into the test's Switchboard. It refuses each connection that would
 * leave this computer, and notes whom it was for. The engine asks public
 * catalogues for the names of pieces, and nobody there needs to hear of our
 * tests. The pieces run in processes of their own, without this, but those of
 * the test contact only the receiver.
 */
import dns from "node:dns";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

const isHere = (host: string) =>
  net.isIP(host) === 0
    ? host === "localhost"
    : /^(?:127\.|::1$|::ffff:127\.)/.test(host);

function refusal(host: string): Error {
  const file = process.env.MASTHEAD_OUTSIDE_LOG;
  if (file) appendFileSync(file, `${host}\n`);
  const message = `${host} is outside this computer`;
  return Object.assign(new Error(message), { code: "ENETUNREACH" });
}

interface Target {
  host?: string;
  path?: string;
}

/** Whom `connect` is asked for: it takes options, or a port and a host. */
function targetOf([first, second]: unknown[]): Target {
  if (Array.isArray(first)) return targetOf(first);
  if (typeof first === "object" && first !== null) return first;
  return typeof second === "string" ? { host: second } : {};
}

type Connect = (this: net.Socket, ...args: unknown[]) => net.Socket;
const connect: unknown = Reflect.get(net.Socket.prototype, "connect");
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const { path, host = "localhost" } = targetOf(args);
  if (path !== undefined || isHere(host)) {
    return (connect as Connect).apply(this, args);
  }
  process.nextTick(() => this.destroy(refusal(host)));
  return this;
};

const lookup = dns.lookup as (...args: unknown[]) => void;
dns.lookup = ((name: string, ...rest: unknown[]) => {
  if (isHere(name)) {
    lookup(name, ...rest);
    return;
  }
  const done = rest.at(-1) as (error: Error) => void;
  process.nextTick(() => done(refusal(name)));
}) as typeof dns.lookup;

const lookUp = dns.promises.lookup as (...args: unknown[]) => Promise<unknown>;
dns.promises.lookup = ((name: string, ...rest: unknown[]) =>
  isHere(name)
    ? lookUp(name, ...rest)
    : Promise.reject(refusal(name))) as typeof dns.promises.lookup;

syncBuiltinESMExports();
