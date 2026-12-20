import dns from 'node:dns/promises';
import net from 'node:net';

export interface UrlValidationResult {
  valid: boolean;
  reason?: string;
  normalizedUrl?: string;
  hostname?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
]);

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
  if (lower.startsWith('fe80:')) return true; // Link-local
  if (lower.startsWith('::ffff:')) {
    return isPrivateIpv4(lower.slice(7));
  }
  return false;
}

export function isBlockedIp(address: string): boolean {
  const ipType = net.isIP(address);
  if (ipType === 4) return isPrivateIpv4(address);
  if (ipType === 6) return isPrivateIpv6(address);
  return true;
}

export function validateExternalUrlSyntax(rawUrl: string): UrlValidationResult {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 400) {
    return { valid: false, reason: 'URL must be a valid string under 400 characters.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: 'URL could not be parsed.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Only HTTPS (or HTTP in non-private dev tests) URLs are permitted.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Embedded URL credentials are not allowed.' };
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return { valid: false, reason: 'Loopback, local, and internal metadata hostnames are blocked.' };
  }
  if (net.isIP(hostname) !== 0 && isBlockedIp(hostname)) {
    return { valid: false, reason: 'Private, loopback, and link-local IP addresses are blocked.' };
  }
  if (parsed.port && !['80', '443', '8443'].includes(parsed.port)) {
    return { valid: false, reason: 'Only standard web ports (80, 443, 8443) are permitted for outbound connections.' };
  }
  return {
    valid: true,
    normalizedUrl: parsed.toString().replace(/\/+$/, ''),
    hostname,
  };
}

export async function validateExternalUrlWithDns(rawUrl: string): Promise<UrlValidationResult> {
  const syntaxCheck = validateExternalUrlSyntax(rawUrl);
  if (!syntaxCheck.valid || !syntaxCheck.hostname) {
    return syntaxCheck;
  }
  if (net.isIP(syntaxCheck.hostname) !== 0) {
    return syntaxCheck;
  }
  try {
    const records = await dns.lookup(syntaxCheck.hostname, { all: true });
    if (records.length === 0) {
      return { valid: false, reason: 'Hostname did not resolve to any public address.' };
    }
    for (const record of records) {
      if (isBlockedIp(record.address)) {
        return {
          valid: false,
          reason: `Hostname resolved to a blocked private/internal IP address.`,
        };
      }
    }
  } catch {
    return { valid: false, reason: 'DNS resolution failed for the remote host.' };
  }
  return syntaxCheck;
}
