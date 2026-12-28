import { useState, type ReactNode } from 'react';
import { createMemoryHistory, createRouter, createRootRoute, createRoute, RouterProvider } from '@tanstack/react-router';
export function MemoryRouter({children, initialEntries = ['/']}: {children: ReactNode; initialEntries?: string[]}) {
  const [router] = useState(() => {
    const root = createRootRoute({component: () => children});
    const index = createRoute({getParentRoute: () => root, path: '/', component: () => null});
    const fallback = createRoute({getParentRoute: () => root, path: '$', component: () => null});
    return createRouter({routeTree: root.addChildren([index, fallback]), history: createMemoryHistory({initialEntries})});
  });
  return <RouterProvider router={router} />;
}
