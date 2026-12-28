/**
 * Loaded into the test's Switchboard. Puts its clock ahead, so that a test can
 * begin after an outage that nobody wants to wait for. The pieces run in
 * processes of their own, which start with an empty environment. They get the
 * same clock, or they would refuse Masthead's seal as one from another time.
 */
import childProcess, { type ForkOptions } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const minutes = Number(process.env.MASTHEAD_TEST_MINUTES_AHEAD ?? 0);

if (minutes > 0) {
  const Real = Date;
  const now = () => Real.now() + minutes * 60_000;
  globalThis.Date = new Proxy(Real, {
    construct: (target, args: unknown[], self) =>
      Reflect.construct(target, args.length > 0 ? args : [now()], self) as Date,
    apply: () => new Real(now()).toString(),
    get: (target, name) =>
      name === "now" ? now : (Reflect.get(target, name) as unknown),
  });

  const { fork } = childProcess;
  childProcess.fork = ((
    path: string,
    args: readonly string[] = [],
    options: ForkOptions = {},
  ) =>
    fork(path, args, {
      ...options,
      env: {
        ...options.env,
        MASTHEAD_TEST_MINUTES_AHEAD: String(minutes),
        NODE_OPTIONS: `--import=${import.meta.url}`,
      },
    })) as typeof fork;
  syncBuiltinESMExports();
}
