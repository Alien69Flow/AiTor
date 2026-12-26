import { createFileRoute } from '@tanstack/react-router';
const run = async ({request}: {request: Request}) => {
  const {default: handler} = await import('@/lib/migrated-services/web3-recipient.server');
  return handler(request);
};
export const Route = createFileRoute('/api/services/web3-recipient')({server: {handlers: {GET: run, POST: run, OPTIONS: run}}});
