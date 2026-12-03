import PostalMime from "postal-mime";
import {describe, expect, it} from "vite-plus/test";

import {
  isSenderVerified,
  parseAuthenticationResults,
  SENDER_NOTIFY_LIMIT,
  shouldNotify,
  UNVERIFIED_NOTIFY_LIMIT,
} from "./email-auth";

/** Cloudflare's results as it writes them (see its Email Routing blog post), for example.com. */
const CLOUDFLARE =
  "mx.cloudflare.net; dkim=pass header.d=example.com header.s=s1 header.b=IRdayjbb; dmarc=pass header.from=example.com policy.dmarc=reject; spf=none (mx.cloudflare.net: no SPF records found for postmaster@example.com) smtp.helo=smtp.example.com; arc=none smtp.remote-ip=192.0.2.1";

const ar = (value: string) => ({key: "authentication-results", value});

describe("parseAuthenticationResults", () => {
  it("reads who added the field and each method's result", () => {
    const parsed = parseAuthenticationResults(CLOUDFLARE);
    expect(parsed?.authservId).toBe("mx.cloudflare.net");
    expect(parsed?.results.map(r => `${r.method}=${r.result}`)).toEqual([
      "dkim=pass",
      "dmarc=pass",
      "spf=none",
      "arc=none",
    ]);
    expect(parsed?.results[1]?.properties.get("header.from")).toBe("example.com");
  });

  it("ignores comments, even ones holding semicolons or fake results", () => {
    const parsed = parseAuthenticationResults(
      "mx.cloudflare.net (a; dmarc=pass header.from=evil.test); dmarc=fail (p=none; x) header.from=evil.test"
    );
    expect(parsed?.results.map(r => `${r.method}=${r.result}`)).toEqual(["dmarc=fail"]);
  });

  it("refuses an unclosed comment", () => {
    expect(parseAuthenticationResults("mx.cloudflare.net; dmarc=pass (oops")).toBeNull();
  });
});

describe("isSenderVerified", () => {
  it("is verified when Cloudflare's DMARC passed for the From domain", () => {
    expect(isSenderVerified([ar(CLOUDFLARE)], "hq@example.com")).toBe(true);
    expect(isSenderVerified([ar(CLOUDFLARE)], "HQ@Example.COM")).toBe(true);
  });

  it("is unverified when DMARC passed for some other domain", () => {
    expect(isSenderVerified([ar(CLOUDFLARE)], "hq@mitmh.test")).toBe(false);
  });

  it("is unverified without a DMARC pass (a forged From from a domain without a policy)", () => {
    const value =
      "mx.cloudflare.net; dkim=pass header.d=attacker.test; dmarc=none header.from=mitmh.test; spf=pass smtp.mailfrom=attacker.test";
    expect(isSenderVerified([ar(value)], "hq@mitmh.test")).toBe(false);
  });

  it("is unverified when DMARC passed without saying for which domain", () => {
    expect(isSenderVerified([ar("mx.cloudflare.net; dmarc=pass")], "hq@example.com")).toBe(false);
  });

  it("only reads the first field, and only when it's Cloudflare's", () => {
    const forged = ar("mx.cloudflare.net; dmarc=pass header.from=mitmh.test");
    const real = ar("mx.cloudflare.net; dmarc=none header.from=mitmh.test");
    // The sender's own field below Cloudflare's doesn't count.
    expect(isSenderVerified([real, forged], "hq@mitmh.test")).toBe(false);
    // Nor does a field claiming to be Cloudflare's when it isn't first...
    expect(isSenderVerified([ar("mx.other.test; dmarc=none"), forged], "hq@mitmh.test")).toBe(
      false
    );
    // ...or no field at all.
    expect(isSenderVerified([{key: "from", value: "hq@mitmh.test"}], "hq@mitmh.test")).toBe(false);
  });

  it("reads the headers of a whole message in order", async () => {
    const raw = [
      `Authentication-Results: mx.cloudflare.net;`,
      ` dkim=pass header.d=example.com; dmarc=pass header.from=example.com`,
      ` policy.dmarc=reject; spf=pass smtp.mailfrom=example.com`,
      `Authentication-Results: mx.cloudflare.net; dmarc=fail header.from=example.com`,
      `From: Hunt HQ <hq@example.com>`,
      `To: waffles@wafflehaus.io`,
      `Subject: Hi`,
      ``,
      `Hello`,
    ].join("\r\n");
    const parsed = await PostalMime.parse(raw);
    expect(isSenderVerified(parsed.headers, parsed.from!.address!)).toBe(true);
    // The same message with the order swapped: the forged pass below doesn't count.
    const swapped = raw.replace(
      /^(Authentication-Results:[^]*?)(Authentication-Results: [^\r]*\r\n)/,
      "$2$1"
    );
    const reparsed = await PostalMime.parse(swapped);
    expect(reparsed.headers[0]?.value).toContain("dmarc=fail");
    expect(isSenderVerified(reparsed.headers, reparsed.from!.address!)).toBe(false);
  });
});

describe("shouldNotify", () => {
  it("lets a verified sender notify plenty, then stops", () => {
    const base = {verified: true, earlierUnverified: 100};
    expect(shouldNotify({...base, earlierFromSender: SENDER_NOTIFY_LIMIT.verified - 1})).toBe(true);
    expect(shouldNotify({...base, earlierFromSender: SENDER_NOTIFY_LIMIT.verified})).toBe(false);
  });

  it("stops an unverified sender sooner, and unverified senders together", () => {
    const base = {verified: false, earlierUnverified: 0};
    expect(shouldNotify({...base, earlierFromSender: SENDER_NOTIFY_LIMIT.unverified - 1})).toBe(
      true
    );
    expect(shouldNotify({...base, earlierFromSender: SENDER_NOTIFY_LIMIT.unverified})).toBe(false);
    expect(
      shouldNotify({
        verified: false,
        earlierFromSender: 0,
        earlierUnverified: UNVERIFIED_NOTIFY_LIMIT,
      })
    ).toBe(false);
  });
});
