declare const __HUM_VERSION__: string | undefined;

/** Hum's version, set at build time from plugin/package.json. */
export const HUM_VERSION: string = typeof __HUM_VERSION__ === "string" ? __HUM_VERSION__ : "0.0.0-dev";

/** The oldest Node.js major version Hum supports. Keep in sync with `engines` in both package.json files. */
export const MIN_NODE_MAJOR = 22;
