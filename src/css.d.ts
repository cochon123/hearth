// A stylesheet is imported for its effect (Vite puts it on the page); it exports nothing.
// TypeScript 6 and later check that every import, side-effect imports included, names something they can find.
declare module "*.css";
