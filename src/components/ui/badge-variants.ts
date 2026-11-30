import { cva } from "class-variance-authority";

/**
 * Las clases de `Badge`, fuera del componente.
 *
 * Un fichero que exporta componentes y constantes rompe el límite de Fast
 * Refresh: al editarlo, Vite recarga la página en vez de conservar el estado.
 * Con el `cva` aquí, `badge.tsx` sólo exporta el componente y la regla
 * `react-refresh/only-export-components` deja de avisar.
 */
export const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/80",
        secondary: "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive: "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/80",
        outline: "text-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);
