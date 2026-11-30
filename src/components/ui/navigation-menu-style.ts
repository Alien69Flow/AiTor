import { cva } from "class-variance-authority";

/**
 * Las clases del disparador de `NavigationMenu`, fuera del componente.
 *
 * Mismo motivo que en `badge-variants.ts`: el fichero que exporta componentes y
 * constantes deja de ser un límite de Fast Refresh, así que Vite recarga la
 * página entera al editarlo. Nadie importaba esta constante desde fuera de
 * `navigation-menu.tsx`, así que sacarla no cambia ninguna ruta de import.
 */
export const navigationMenuTriggerStyle = cva(
  "group inline-flex h-10 w-max items-center justify-center rounded-md bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground focus:outline-none disabled:pointer-events-none disabled:opacity-50 data-[active]:bg-accent/50 data-[state=open]:bg-accent/50",
);
