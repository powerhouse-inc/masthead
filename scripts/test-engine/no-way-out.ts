/**
 * Loaded into the test's Switchboard. It refuses each connection that would
 * leave this computer, and notes whom it was for. The engine asks public
 * catalogues for the names of pieces, and nobody there needs to hear of our
 * tests. The pieces run in processes of their own, without this, but those of
 * the test contact only the receiver.
 *
 * One name is played by the test itself, as `NAME:PORT` in
 * `MASTHEAD_TEST_STAND_IN`: it has a public address here, or Masthead wouldn't
 * open it, and the connection goes to that port of this computer.
 */
import dns from "node:dns";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

const isHere = (host: string) =>
  net.isIP(host) === 0
    ? host === "localhost"
    : /^(?:127\.|::1$|::ffff:127\.)/.test(host);

const [standIn, standInPort] = (
  process.env.MASTHEAD_TEST_STAND_IN ?? ":"
).split(":");
const PUBLIC = { address: "93.184.215.14", family: 4 };

function refusal(host: string): Error {
  const file = process.env.MASTHEAD_OUTSIDE_LOG;
  if (file) appendFileSync(file, `${host}\n`);
  const message = `${host} is outside this computer`;
  return Object.assign(new Error(message), { code: "ENETUNREACH" });
}

type LookedUp = (error: Error | null, ...found: unknown[]) => void;

interface Target {
  host?: string;
  path?: string | null;
  /** How whoever connects looks the name up, and what they think of it. */
  lookup?: (name: string, options: object, done: LookedUp) => void;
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
  const target = targetOf(args);
  const { path, host = "localhost", lookup } = target;
  if (path != null || isHere(host)) {
    return (connect as Connect).apply(this, args);
  }
  if (host === standIn && lookup) {
    lookup(host, {}, (error) => {
      if (error) return this.destroy(error);
      const there = { ...target, host: "127.0.0.1", port: Number(standInPort) };
      // With whom to tell once it is connected, wherever that stands.
      const rest = (Array.isArray(args[0]) ? args[0] : args).slice(1);
      const to = { ...there, lookup: undefined };
      return (connect as Connect).call(this, to, ...(rest as unknown[]));
    });
    return this;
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
  const done = rest.at(-1) as LookedUp;
  if (name === standIn) {
    const { all } = Object(rest[0]) as { all?: boolean };
    const { address, family } = PUBLIC;
    process.nextTick(() =>
      all ? done(null, [PUBLIC]) : done(null, address, family),
    );
    return;
  }
  process.nextTick(() => done(refusal(name)));
}) as typeof dns.lookup;

const lookUp = dns.promises.lookup as (...args: unknown[]) => Promise<unknown>;
dns.promises.lookup = ((name: string, ...rest: unknown[]) =>
  isHere(name)
    ? lookUp(name, ...rest)
    : Promise.reject(refusal(name))) as typeof dns.promises.lookup;

syncBuiltinESMExports();
