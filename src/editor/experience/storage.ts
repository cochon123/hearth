export const EXPERIENCE_STORAGE_KEY = "hearth.experience.v1";

/** Inline bootstrap for the root layout. Default is the OS theme; stored light/dark wins. */
export const THEME_BOOTSTRAP_SCRIPT = `(function(){try{var raw=localStorage.getItem("${EXPERIENCE_STORAGE_KEY}");var theme="system";if(raw){var parsed=JSON.parse(raw);if(parsed&&(parsed.theme==="light"||parsed.theme==="dark"||parsed.theme==="system"))theme=parsed.theme;}var dark=theme==="dark"||(theme==="system"&&window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",dark);}catch(e){}})();`;
