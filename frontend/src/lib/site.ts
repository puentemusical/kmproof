// Whether the app is served from this machine (`just frontend`) rather than
// from a hosted deployment: it changes how a user can switch Lace accounts.

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function isLocalSite(hostname: string): boolean {
  return LOCAL.has(hostname.toLowerCase());
}
