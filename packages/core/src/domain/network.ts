/** Pure rules about the local network. */

const PRIVATE = /^(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01])|169\.254)\.\d{1,3}\.\d{1,3}$/;

/**
 * The other addresses of the /24 around each of this machine's addresses. Home
 * networks are /24; a wider one is not swept, so a search stays short. Public
 * addresses give nothing.
 */
export function neighbours(own: string[]): string[] {
  const mine = own.filter(address => PRIVATE.test(address));
  const prefixes = new Set(mine.map(address => address.slice(0, address.lastIndexOf('.') + 1)));
  return [...prefixes]
    .flatMap(prefix => Array.from({ length: 254 }, (_, i) => `${prefix}${i + 1}`))
    .filter(host => !mine.includes(host));
}
