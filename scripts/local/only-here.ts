/**
 * Loaded into the Switchboard of `pnpm local`. It has no setting for the address
 * it listens at, and would let the whole network in, where everybody may sign in
 * as anybody.
 */
import net from "node:net";

const listen: unknown = Reflect.get(net.Server.prototype, "listen");
type Listen = (this: net.Server, ...args: unknown[]) => net.Server;
const HOST = "127.0.0.1";
/** What isn't at an address: a socket in a folder, or one that is there. */
const OTHER = ["path", "fd", "_handle", "handle"];

net.Server.prototype.listen = function (this: net.Server, ...args: unknown[]) {
  const [first, second, ...rest] = args;
  let here = args;
  if (first == null || typeof first === "function") {
    // Any port that is free.
    here = [0, HOST, ...args.filter((one) => one != null)];
  } else if (typeof first === "object" && !OTHER.some((key) => key in first)) {
    here = [{ port: 0, ...first, host: HOST }, second, ...rest];
  } else if (
    typeof first === "number" ||
    (typeof first === "string" && /^\d+$/.test(first))
  ) {
    here = [
      first,
      HOST,
      ...(typeof second === "string" ? rest : args.slice(1)),
    ];
  }
  return (listen as Listen).apply(this, here);
} as typeof net.Server.prototype.listen;
