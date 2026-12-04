/**
 * The pages of the built studio. The server answers these with the studio's index and says 404 to any other path that is not a file (the browser's own client routing is for the dev
 * studies, which only exist in a development build and are served by Vite).
 */
export const STUDIO_PAGES: readonly string[] = ["/", "/print"];
