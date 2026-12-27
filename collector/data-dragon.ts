export async function staticData(path: string): Promise<unknown> {
  const response = await fetch(`https://ddragon.leagueoflegends.com${path}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Data Dragon returned ${response.status}.`);
  return response.json();
}
