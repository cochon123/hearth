/**
 * A development setting for a reader that is moving to the new architecture: on in development, off in every other build (a production build, and the test runs), and the override
 * (an environment variable where there is one, a browser key where there is one) is read **only after** the build is known to be a development build. Nothing a person types into
 * their browser or a server's environment can turn one of these on in a production build: the check comes first, and it is the only way in.
 *
 * Kept free of imports so that asking costs nothing, and with it off, nothing of the new path is loaded.
 */
export function developmentSetting(envName: string, storageKey: string): boolean {
  // The build first. `process.env.NODE_ENV` is replaced at build time, so a production bundle holds `false` here and none of what follows.
  const build = process.env.NODE_ENV;
  if (build !== "development") return false;
  try {
    const fromEnv = typeof process !== "undefined" ? process.env?.[envName] : undefined;
    if (fromEnv === "1") return true;
    if (fromEnv === "0") return false;
    if (typeof window !== "undefined") {
      const fromKey = window.localStorage.getItem(storageKey);
      if (fromKey === "1") return true;
      if (fromKey === "0") return false;
    }
  } catch {
    /* storage blocked: fall through to the development default */
  }
  return true;
}
