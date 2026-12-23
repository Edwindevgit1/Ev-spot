/**
 * Whether an address means the same to the gateway and to the service behind it. "/bookings/../internal/x", or the same
 * written with %2e or %2f, would match one route here and be read as another address there, so it is refused.
 */
export function isSafePath(path: string): boolean {
  if (!path.startsWith("/") || path.includes("//") || path.includes("\\")) return false;
  return path
    .split("/")
    .slice(1)
    .every((segment) => {
      let decoded: string;
      try {
        decoded = decodeURIComponent(segment);
      } catch {
        return false;
      }
      // Control characters, and separators that were hidden by encoding them.
      // eslint-disable-next-line no-control-regex
      return decoded !== "." && decoded !== ".." && !/[/\\\u0000-\u001f\u007f]/.test(decoded);
    });
}
