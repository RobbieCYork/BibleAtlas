/**
 * A church website as stored in profiles.church_website: the bare domain, so two members who typed
 * "https://www.GraceChurch.org/?utm_source=x", "gracechurch.org/" and "Gracechurch.org" are the same
 * value and a later verified-churches list can group by it with a plain GROUP BY.
 *
 * Host lowercased, "www." dropped, scheme, path, query string (tracking params and all) and fragment
 * removed. Returns null for something that is not a plausible web address. Rendering uses
 * ensureUrlProtocol (MyProfileView), which links a bare domain correctly.
 */
export function normalizeChurchWebsite(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname;
  } catch {
    return null;
  }
  host = host.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || host.length > 253) return null;
  return host;
}
