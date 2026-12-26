import { createFileRoute } from '@tanstack/react-router';
const run = async ({request}: {request: Request}) => {
  const {default: handler} = await import('@/lib/migrated-services/weather-grid.server');
  return handler(request);
};
export const Route = createFileRoute('/api/services/weather-grid')({server: {handlers: {GET: run, POST: run, OPTIONS: run}}});
