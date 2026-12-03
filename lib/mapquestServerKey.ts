/** Server-only MapQuest key. Never expose to the client bundle. */
export function getServerMapQuestApiKey(): string | undefined {
  const server = process.env.MAPQUEST_API_KEY?.trim();
  return server || undefined;
}