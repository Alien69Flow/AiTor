import { createFileRoute } from '@tanstack/react-router';
const run = async ({request}: {request: Request}) => {
  const {default: handler} = await import('@/lib/migrated-services/air-traffic.server');
  return handler(request);
};
export const Route = createFileRoute('/api/services/air-traffic')({server: {handlers: {GET: run, POST: run, OPTIONS: run}}});
