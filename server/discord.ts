/** Swaps the code from the Embedded App SDK for an access token. The client secret stays in this process. */
export interface DiscordCredentials { clientId: string; clientSecret: string }

export async function exchangeCode(cred: DiscordCredentials, code: string, doFetch: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await doFetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: cred.clientId, client_secret: cred.clientSecret, grant_type: 'authorization_code', code }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) { console.warn(`Discord refused a login code (HTTP ${res.status}).`); return null; }
    const body = (await res.json()) as { access_token?: unknown };
    return typeof body.access_token === 'string' ? body.access_token : null;
  } catch {
    console.warn('Could not reach Discord to exchange a login code.');
    return null;
  }
}
