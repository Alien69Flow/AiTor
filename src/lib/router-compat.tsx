/**
 * Router-compat shim — bridges React Router v6 call sites to
 * @tanstack/react-router without hand-rewriting every component.
 */
import {
  useNavigate as tsNavigate,
  useLocation as tsLocation,
  useParams as tsParams,
  useSearch as tsSearch,
  useRouter,
  useLinkProps,
  Link as TSLink,
  Navigate as TSNavigate,
  Outlet as TSOutlet,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import {
  useMemo,
  useCallback,
  forwardRef,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";

// ---------- shared URL parsing ----------

function parseTo(to: string): { pathname: string; search?: (Record<string, string>) | undefined; hash?: (string) | undefined } {
  const [beforeHash = "", hashStr] = (to ?? "").split("#");
  const [pathname, searchStr] = beforeHash.split("?");
  return {
    // react-router keeps the current path for search-only ("?a=1") and
    // hash-only ("#section") targets; TanStack's "." means current route.
    pathname: pathname || ".",
    ...(searchStr ? { search: Object.fromEntries(new URLSearchParams(searchStr)) } : {}),
    ...(hashStr ? { hash: hashStr } : {}),
  };
}

// ---------- useNavigate ----------

export type NavigateOptions = { replace?: (boolean) | undefined; state?: (unknown) | undefined };

export type NavigateFunction = {
  (to: string | number, options?: (NavigateOptions) | undefined): void;
  (delta: number): void;
};

export function useNavigate(): NavigateFunction {
  const tsNav = tsNavigate();
  const router = useRouter();
  return useCallback((to: string | number, options?: (NavigateOptions) | undefined) => {
    if (typeof to === "number") {
      router.history.go(to);
      return;
    }
    const { pathname, search, hash } = parseTo(to);
    tsNav({
      to: pathname,
      ...(search ? { search: search as never } : {}),
      ...(hash ? { hash } : {}),
      ...(options?.state !== undefined ? { state: options.state as never } : {}),
      ...(options?.replace !== undefined ? { replace: options.replace } : {}),
    });
  }, [tsNav, router]) as NavigateFunction;
}

// ---------- useLocation ----------

export function useLocation() {
  const loc = tsLocation();
  return useMemo(
    () => ({
      pathname: loc.pathname,
      search: loc.searchStr ? `?${loc.searchStr}` : "",
      hash: loc.hash ?? "",
      state: (loc.state ?? null) as unknown,
      key: loc.pathname + (loc.searchStr ?? ""),
    }),
    [loc.pathname, loc.searchStr, loc.hash, loc.state],
  );
}

// ---------- useParams ----------

export function useParams<T extends Record<string, string | undefined> = Record<string, string | undefined>>(): T {
  return tsParams({ strict: false } as never) as T;
}


// ---------- useSearchParams ----------

export function useSearchParams(): [URLSearchParams, (init: URLSearchParams | Record<string, string> | ((prev: URLSearchParams) => URLSearchParams), opts?: ({ replace?: boolean }) | undefined) => void] {
  const loc = tsLocation();
  const nav = tsNavigate();
  const router = useRouter();
  const params = useMemo(() => new URLSearchParams(loc.searchStr ?? ""), [loc.searchStr]);
  const setParams = useCallback(
    (
      init: URLSearchParams | Record<string, string> | ((prev: URLSearchParams) => URLSearchParams),
      opts?: ({ replace?: boolean }) | undefined,
    ) => {
      // Functional updaters read the router's live location, not the render
      // snapshot — react-router passes call-time params, and chained updates
      // within one tick must see each other's writes.
      const live = router.state.location;
      const current = new URLSearchParams(live.searchStr ?? "");
      const next =
        typeof init === "function"
          ? init(current)
          : init instanceof URLSearchParams
            ? init
            : new URLSearchParams(init);
      const searchObj: Record<string, string> = {};
      next.forEach((v, k) => { searchObj[k] = v; });
      nav({
        to: live.pathname,
        search: searchObj as never,
        ...(opts?.replace !== undefined ? { replace: opts.replace } : {}),
      });
    },
    [nav, router],
  );
  return [params, setParams];
}

// ---------- Link ----------

export type LinkProps = Omit<ComponentProps<typeof TSLink>, "to"> & {
  to: string;
  replace?: (boolean) | undefined;
  state?: (unknown) | undefined;
  children?: (ReactNode) | undefined;
};

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { to, replace, state, children, "aria-current": ariaCurrent, ...rest },
  ref,
) {
  const { pathname, search, hash } = parseTo(to);
  // TanStack marks the active link with a class, aria-current and data-status; react-router's Link adds none.
  const {
    "aria-current": _ariaCurrent,
    "data-status": _dataStatus,
    ...anchorProps
  } = useLinkProps(
    {
      to: pathname,
      activeProps: {},
      ...(search ? { search } : {}),
      ...(hash ? { hash } : {}),
      ...(replace !== undefined ? { replace } : {}),
      ...(state !== undefined ? { state } : {}),
      ...rest,
    } as never,
    ref as never,
  ) as ComponentProps<"a"> & { "data-status"?: (string) | undefined };
  return (
    <a {...anchorProps} {...(ariaCurrent !== undefined ? { "aria-current": ariaCurrent } : {})}>
      {children as ReactNode}
    </a>
  );
});

// ---------- Navigate ----------

export function Navigate({ to, replace, state }: { to: string; replace?: (boolean) | undefined; state?: (unknown) | undefined }) {
  const { pathname, search, hash } = parseTo(to);
  return (
    <TSNavigate
      to={pathname as never}
      {...(search ? { search: search as never } : {})}
      {...(hash ? { hash } : {})}
      {...(state !== undefined ? { state: state as never } : {})}
      {...(replace !== undefined ? { replace } : {})}
    />
  );
}

// ---------- Outlet ----------

export const Outlet = TSOutlet;

// ---------- NavLink ----------

type NavLinkRenderProps = { isActive: boolean; isPending: boolean };

export type NavLinkProps = Omit<LinkProps, "className" | "style" | "children"> & {
  end?: (boolean) | undefined;
  caseSensitive?: (boolean) | undefined;
  className?: string | ((props: NavLinkRenderProps) => string | undefined);
  style?: CSSProperties | ((props: NavLinkRenderProps) => CSSProperties | undefined);
  children?: (ReactNode | ((props: NavLinkRenderProps) => ReactNode)) | undefined;
};

export const NavLink = forwardRef<HTMLAnchorElement, NavLinkProps>(function NavLink(
  { to, end = false, caseSensitive = false, className, style, children, "aria-current": ariaCurrent = "page", ...rest },
  ref,
) {
  const router = useRouter();
  const loc = tsLocation();
  let current = loc.pathname;
  let target = router.buildLocation({ to: parseTo(to).pathname as never }).pathname;
  if (!caseSensitive) {
    current = current.toLowerCase();
    target = target.toLowerCase();
  }
  const endSlash = target !== "/" && target.endsWith("/") ? target.length - 1 : target.length;
  const isActive =
    current === target || (!end && current.startsWith(target) && current.charAt(endSlash) === "/");
  // isPending is always false: react-router sets it only under a data router.
  const renderProps: NavLinkRenderProps = { isActive, isPending: false };
  const resolvedClassName =
    typeof className === "function"
      ? className(renderProps)
      : [className, isActive ? "active" : null].filter(Boolean).join(" ") || undefined;
  const resolvedStyle = typeof style === "function" ? style(renderProps) : style;
  return (
    <Link
      ref={ref}
      to={to}
      {...(resolvedClassName ? { className: resolvedClassName } : {})}
      {...(resolvedStyle ? { style: resolvedStyle } : {})}
      {...(isActive ? { "aria-current": ariaCurrent } : {})}
      {...(rest as Record<string, unknown>)}
    >
      {typeof children === "function" ? children(renderProps) : children}
    </Link>
  );
});

// ---------- MemoryRouter (tests) ----------
// React Router's MemoryRouter equivalent for tests: renders children under a
// TanStack router backed by memory history, so useLocation/useNavigate/Link
// inside the tree resolve against initialEntries instead of the browser URL.
export function MemoryRouter({
  initialEntries = ["/"],
  children,
}: {
  initialEntries?: string[];
  children?: ReactNode;
}) {
  const router = useMemo(() => {
    const rootRoute = createRootRoute({ component: () => <>{children}</> });
    const catchAll = createRoute({
      getParentRoute: () => rootRoute,
      path: "$",
      component: () => null,
    });
    const indexRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/",
      component: () => null,
    });
    return createRouter({
      routeTree: rootRoute.addChildren([indexRoute, catchAll]),
      history: createMemoryHistory({ initialEntries }),
    });
    // Children are captured once: test trees are static.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <RouterContextProvider router={router}>{children}</RouterContextProvider>;
}
