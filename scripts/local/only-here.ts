/**
 * Loaded into the Switchboard of `pnpm local`. It has no setting for the address
 * it listens at, and would let the whole network in, where everybody may sign in
 * as anybody.
 */
import net from "node:net";

const listen: unknown = Reflect.get(net.Server.prototype, "listen");
type Listen = (this: net.Server, ...args: unknown[]) => net.Server;
const HOST = "127.0.0.1";

net.Server.prototype.listen = function (this: net.Server, ...args: unknown[]) {
  const [first, second, ...rest] = args;
  let here = args;
  if (typeof first === "object" && first !== null && "port" in first) {
    here = [{ ...first, host: HOST }, second, ...rest];
  } else if (typeof first === "number" || /^\d+$/.test(String(first))) {
    here = [
      first,
      HOST,
      ...(typeof second === "string" ? rest : args.slice(1)),
    ];
  }
  return (listen as Listen).apply(this, here);
} as typeof net.Server.prototype.listen;
