/** Whether a link names the computer of the person, so that no other computer can open it. */
export function opensOnlyHere(link: string): boolean {
  const {hostname} = new URL(link, window.location.origin);
  return hostname === "localhost"
    || hostname.endsWith(".localhost")
    || hostname === "[::1]"
    || /^127(?:\.\d{1,3}){3}$/u.test(hostname);
}
