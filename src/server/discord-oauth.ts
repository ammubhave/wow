import {z} from "zod";

/**
 * Where Discord sends the owner back to: the `redirect_uri` the authorize form sends (see
 * discord-card-contents.tsx, which builds it from the page's origin), which the token exchange
 * must repeat exactly.
 */
export const discordRedirectUri = (requestUrl: string) =>
  `${new URL(requestUrl).origin}/api/oauth/discord`;

/**
 * The server Discord says the bot was just added to, from the authorization code (Discord returns
 * the guild with the token for the `bot` scope), or null when the code doesn't check out.
 */
export async function guildFromCode(code: string, redirectUri: string, clientSecret: string) {
  const resp = await fetch("https://discord.com/api/v10/oauth2/token", {
    method: "POST",
    headers: {"Content-Type": "application/x-www-form-urlencoded"},
    body: new URLSearchParams({
      client_id: process.env.VITE_DISCORD_CLIENT_ID,
      client_secret: clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    }),
  });
  if (!resp.ok) {
    // A wrong secret or a redirect URI the Discord app doesn't list shows up here, not as a guild.
    console.error(
      `Discord didn't exchange the authorization code (${resp.status}): ${await resp.text()}`
    );
    return null;
  }
  const parsed = z.object({guild: z.object({id: z.string()})}).safeParse(await resp.json());
  return parsed.success ? parsed.data.guild.id : null;
}
