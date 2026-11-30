/**
 * Server-side MapQuest key for /api/mapquest and /api/mapquest/resource.
 * Prefer MAPQUEST_API_KEY; fall back to NEXT_PUBLIC_MAPQUEST_API_KEY when only that is set in the host env (e.g. Vercel).
 */
export function getServerMapQuestApiKey(clientProvided?: string | null): string | undefined {
  const client = clientProvided?.trim();
  if (client && client !== 'YOUR_MAPQUEST_API_KEY') return client;

  const server = process.env.MAPQUEST_API_KEY?.trim();
  if (server) return server;

  const published = process.env.NEXT_PUBLIC_MAPQUEST_API_KEY?.trim();
  if (published) return published;

  return undefined;
}