/// <reference types="vite/client" />

// Ambient declarations so `npm run typecheck` can run without adding
// dependencies. Vite resolves these imports at build time; TypeScript needs to
// be told what they are.

declare module "*.png" {
  const src: string;
  export default src;
}

declare module "*.jpg" {
  const src: string;
  export default src;
}

declare module "*.svg" {
  const src: string;
  export default src;
}

// `@types/react-dom` is not installed. Only src/main.tsx uses this entry point,
// and it is four lines of boilerplate, so a minimal declaration is cheaper than
// another dependency.
declare module "react-dom/client" {
  import type { ReactNode } from "react";
  export function createRoot(container: Element | DocumentFragment): {
    render(children: ReactNode): void;
    unmount(): void;
  };
}
