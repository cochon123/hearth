import packageInfo from "../../package.json";

/** The studio build, straight from package.json so it cannot drift. */
export const HEARTH_VERSION: string = packageInfo.version;
