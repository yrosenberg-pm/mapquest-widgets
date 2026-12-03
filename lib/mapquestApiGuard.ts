import { NextRequest, NextResponse } from 'next/server';

/**
 * Per-IP fixed-window limits (in-memory, per serverless instance).
 * For fleet-wide limits on Vercel, add Upstash Redis + @upstash/ratelimit later;
 * this still blocks casual abuse on warm instances.
 */
const API_LIMIT_PER_MIN = 90;
const RESOURCE_LIMIT_PER_MIN = 1200;
const STATIC_MAP_LIMIT_PER_MIN = 30;

type Bucket = { count: number; windowStart: number };

const apiBuckets = new Map<string, Bucket>();
const resourceBuckets = new Map<string, Bucket>();
const staticMapBuckets = new Map<string, Bucket>();

function clientIp(request: NextRequest): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0]?.trim() || 'unknown';
  const realIp = request.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  return 'unknown';
}

function rateLimit(
  buckets: Map<string, Bucket>,
  ip: string,
  limit: number,
): { ok: true } | { ok: false; retryAfterSec: number } {
  const now = Date.now();
  const windowMs = 60_000;
  let b = buckets.get(ip);
  if (!b || now - b.windowStart >= windowMs) {
    b = { count: 0, windowStart: now };
    buckets.set(ip, b);
  }
  b.count += 1;
  if (b.count > limit) {
    const retryAfterSec = Math.max(1, Math.ceil((b.windowStart + windowMs - now) / 1000));
    return { ok: false, retryAfterSec };
  }
  return { ok: true };
}

function parseAllowedOrigins(): string[] {
  const raw = process.env.ALLOWED_ORIGINS?.trim();
  if (raw) {
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (process.env.NODE_ENV === 'development') {
    return ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:3001'];
  }
  // Vercel: avoid a dead site when ALLOWED_ORIGINS was added after the last deploy.
  if (process.env.VERCEL === '1') {
    const urls = new Set<string>(['*.vercel.app', 'https://widgets.mapquest.com']);
    const production = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
    if (production) urls.add(`https://${production}`);
    const vercelUrl = process.env.VERCEL_URL?.trim();
    if (vercelUrl) urls.add(`https://${vercelUrl}`);
    return [...urls];
  }
  return [];
}

function hostnameFromUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function hostAllowed(host: string, allowed: string[]): boolean {
  const h = host.toLowerCase();
  for (const entry of allowed) {
    const e = entry.toLowerCase();
    if (e.startsWith('*.')) {
      const suffix = e.slice(1);
      if (h === e.slice(2) || h.endsWith(suffix)) return true;
      continue;
    }
    try {
      const entryHost = new URL(e.includes('://') ? e : `https://${e}`).hostname.toLowerCase();
      if (h === entryHost) return true;
    } catch {
      if (h === e) return true;
    }
  }
  return false;
}

/** Same-site browser calls must match ALLOWED_ORIGINS (or Vercel preview *.vercel.app when listed). */
export function assertMapQuestRequestAllowed(request: NextRequest): NextResponse | null {
  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  const allowed = parseAllowedOrigins();

  if (allowed.length === 0) {
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'ALLOWED_ORIGINS is not configured' }, { status: 503 });
    }
    return null;
  }

  const previewOk =
    process.env.VERCEL === '1' &&
    allowed.some((a) => a.includes('vercel.app')) &&
    (() => {
      const host = origin ? hostnameFromUrl(origin) : referer ? hostnameFromUrl(referer) : null;
      return host?.endsWith('.vercel.app') ?? false;
    })();

  if (previewOk) return null;

  const host = (origin && hostnameFromUrl(origin)) || (referer && hostnameFromUrl(referer));
  if (!host) {
    if (process.env.NODE_ENV === 'development') return null;
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  if (!hostAllowed(host, allowed)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  return null;
}

export function enforceMapQuestApiRateLimit(request: NextRequest): NextResponse | null {
  const ip = clientIp(request);
  const result = rateLimit(apiBuckets, ip, API_LIMIT_PER_MIN);
  if (!result.ok) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': String(result.retryAfterSec) } },
    );
  }
  return null;
}

export function enforceMapQuestResourceRateLimit(request: NextRequest): NextResponse | null {
  const ip = clientIp(request);
  const result = rateLimit(resourceBuckets, ip, RESOURCE_LIMIT_PER_MIN);
  if (!result.ok) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': String(result.retryAfterSec) } },
    );
  }
  return null;
}

export function enforceStaticMapRateLimit(request: NextRequest): NextResponse | null {
  const ip = clientIp(request);
  const result = rateLimit(staticMapBuckets, ip, STATIC_MAP_LIMIT_PER_MIN);
  if (!result.ok) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: { 'Retry-After': String(result.retryAfterSec) } },
    );
  }
  return null;
}

export function guardMapQuestApi(request: NextRequest): NextResponse | null {
  return assertMapQuestRequestAllowed(request) ?? enforceMapQuestApiRateLimit(request);
}

export function guardMapQuestResource(request: NextRequest): NextResponse | null {
  return assertMapQuestRequestAllowed(request) ?? enforceMapQuestResourceRateLimit(request);
}

export function guardStaticMap(request: NextRequest): NextResponse | null {
  return assertMapQuestRequestAllowed(request) ?? enforceStaticMapRateLimit(request);
}