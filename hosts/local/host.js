// @ts-check
// The Switchboard of `pnpm local`: Masthead for real on one computer, without
// accounts. scripts/local/start.ts starts it, together with a built Connect and
// a stand-in for Renown.
import switchboard from "../switchboard/host.js";

/** @satisfies {PHHost} */
export default {
  name: "local",
  runner: switchboard.runner,
  config: switchboard.config,
  reactor: {
    protocol: switchboard.reactor.protocol,
    // An empty one, in which somebody creates the first publication.
    drives: [{ slug: "start", name: "Masthead", preferredEditor: "masthead" }],
  },
};
