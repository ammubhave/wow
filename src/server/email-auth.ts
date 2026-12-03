/**
 * Whether an email sent to a workspace's contact address really comes from the address in its
 * From header. Anyone can write any From: Cloudflare Email Routing only rejects mail that fails
 * the sender domain's DMARC policy, so mail from a domain with no policy (or `p=none`), or from a
 * domain that only passes SPF or DKIM for some other domain, still arrives. It checks SPF, DKIM
 * and DMARC before the Worker sees the message and prepends an `Authentication-Results` field
 * with its results:
 *
 *     Authentication-Results: mx.cloudflare.net; dkim=pass header.d=example.com ...;
 *       dmarc=pass header.from=example.com policy.dmarc=reject; spf=pass ...
 *
 * As Cloudflare's docs say to, only the first `Authentication-Results` field counts (the sender
 * can put any number of them below it, with any authserv-id), and only when it's Cloudflare's.
 * The sender is verified when DMARC passed for the From address's own domain: a DMARC pass is
 * what ties SPF or DKIM to the domain the team sees.
 */

const CLOUDFLARE_AUTHSERV_ID = "mx.cloudflare.net";

/** A header, as postal-mime gives them: lower-case key, unfolded value, in the message's order. */
type Header = {key: string; value: string};

/** One method's result in an `Authentication-Results` field, e.g. `dmarc=pass header.from=x`. */
type AuthResult = {method: string; result: string; properties: Map<string, string>};

/**
 * `value` without its RFC 5322 comments (`(...)`, which nest and can hold `;`), keeping quoted
 * strings as they are. Null when a comment or quoted string isn't closed.
 */
function stripComments(value: string) {
  let out = "";
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (c === "\\") {
      // An escaped character stands for itself (inside a comment, it's dropped with it).
      if (depth === 0) out += value.slice(i, i + 2);
      i++;
    } else if (quoted) {
      out += c;
      if (c === '"') quoted = false;
    } else if (c === "(") {
      depth++;
    } else if (c === ")") {
      if (depth === 0) return null;
      depth--;
      // A comment separates tokens.
      if (depth === 0) out += " ";
    } else if (depth > 0) {
      // Inside a comment: dropped.
    } else {
      if (c === '"') quoted = true;
      out += c;
    }
  }
  return depth === 0 && !quoted ? out : null;
}

/**
 * Parses an `Authentication-Results` field body (RFC 8601): who added it, and each method's result.
 * Null when it doesn't parse.
 */
export function parseAuthenticationResults(value: string) {
  const stripped = stripComments(value);
  if (stripped === null) return null;
  const [head, ...rest] = stripped.split(";");
  // `authserv-id [version]`.
  const authservId = head?.trim().split(/\s+/)[0]?.toLowerCase();
  if (!authservId) return null;
  const results: AuthResult[] = [];
  for (const segment of rest) {
    const tokens = segment.trim().split(/\s+/).filter(Boolean);
    const first = tokens.shift();
    // `none`: no checks were done (and an empty segment, from a trailing `;`).
    if (!first || first.toLowerCase() === "none") continue;
    const eq = first.indexOf("=");
    if (eq <= 0) return null;
    // `method[/version]=result`.
    const method = first.slice(0, eq).split("/")[0]!.toLowerCase();
    const result = first.slice(eq + 1).toLowerCase();
    const properties = new Map<string, string>();
    for (const token of tokens) {
      const at = token.indexOf("=");
      if (at <= 0) continue;
      properties.set(token.slice(0, at).toLowerCase(), token.slice(at + 1).replace(/^"|"$/g, ""));
    }
    results.push({method, result, properties});
  }
  return {authservId, results};
}

/** The domain of an email address (after its last `@`), lower-cased, or null. */
const domainOf = (address: string) => {
  const at = address.lastIndexOf("@");
  return at < 0 ? null : address.slice(at + 1).toLowerCase() || null;
};

/**
 * Whether Cloudflare verified that the email comes from `fromAddress`'s domain: its own (first)
 * `Authentication-Results` field says DMARC passed, for that domain. Anything else (no field, one
 * that doesn't parse or someone else's, a DMARC failure or none at all, a pass for another
 * domain) is unverified: the email is kept, but the team is told the sender may not be who it
 * says.
 */
export function isSenderVerified(headers: readonly Header[], fromAddress: string) {
  const first = headers.find(header => header.key === "authentication-results");
  if (!first) return false;
  const parsed = parseAuthenticationResults(first.value);
  if (!parsed || parsed.authservId !== CLOUDFLARE_AUTHSERV_ID) return false;
  const fromDomain = domainOf(fromAddress);
  if (!fromDomain) return false;
  return parsed.results.some(
    r =>
      r.method === "dmarc" &&
      r.result === "pass" &&
      r.properties.get("header.from")?.toLowerCase() === fromDomain
  );
}

/** How many emails one sender may notify a team about in an hour; the rest are only in the Inbox. */
export const SENDER_NOTIFY_LIMIT = {verified: 60, unverified: 30};
/** How many emails from unverified senders, all told, may notify a team in an hour. */
export const UNVERIFIED_NOTIFY_LIMIT = 60;
export const NOTIFY_WINDOW_MS = 60 * 60 * 1000;

/**
 * Whether to tell the team about an email (notifications, pushes, Discord), given how many earlier
 * emails in the last hour came from the same sender, and from unverified senders. A hunt's
 * own mail (verified) gets plenty of room; a forged or unverified flood stops notifying quickly.
 */
export function shouldNotify({
  verified,
  earlierFromSender,
  earlierUnverified,
}: {
  verified: boolean;
  earlierFromSender: number;
  earlierUnverified: number;
}) {
  if (earlierFromSender >= SENDER_NOTIFY_LIMIT[verified ? "verified" : "unverified"]) return false;
  return verified || earlierUnverified < UNVERIFIED_NOTIFY_LIMIT;
}
