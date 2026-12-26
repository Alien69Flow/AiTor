import { createFileRoute } from '@tanstack/react-router';
const run = async ({request}: {request: Request}) => {
  const {default: handler} = await import('@/lib/migrated-services/verify-dao-holdings.server');
  return handler(request);
};
export const Route = createFileRoute('/api/services/verify-dao-holdings')({server: {handlers: {GET: run, POST: run, OPTIONS: run}}});
