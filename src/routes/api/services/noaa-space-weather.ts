import { createFileRoute } from '@tanstack/react-router';
const run = async ({request}: {request: Request}) => {
  const {default: handler} = await import('@/lib/migrated-services/noaa-space-weather.server');
  return handler(request);
};
export const Route = createFileRoute('/api/services/noaa-space-weather')({server: {handlers: {GET: run, POST: run, OPTIONS: run}}});
