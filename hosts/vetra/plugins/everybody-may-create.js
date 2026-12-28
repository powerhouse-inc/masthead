// @ts-check
/**
 * In Vetra everybody who is signed in may create a publication, unless
 * MASTHEAD_FOUNDERS says who. A host file can't read or set the environment,
 * and Masthead reads that variable while the Switchboard starts.
 *
 * @type {import("@powerhousedao/host-core").HostPlugin<{ transformServerOptions: <T>(options: T) => T }>}
 */
export default {
  name: "everybody-may-create",
  appliesTo: "switchboard",
  hooks: {
    transformServerOptions(options) {
      process.env.MASTHEAD_FOUNDERS ??= "*";
      return options;
    },
  },
};
