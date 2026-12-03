import { NextRequest, NextResponse } from 'next/server';
import { guardMapQuestResource } from '@/lib/mapquestApiGuard';
import { assertMapQuestProxyTarget } from '@/lib/mapquestResourceProxy';
import { getServerMapQuestApiKey } from '@/lib/mapquestServerKey';

export const runtime = 'nodejs';

function attachKey(target: URL, apiKey: string): string {
  const u = new URL(target.toString());
  u.searchParams.set('key', apiKey);
  return u.toString();
}

function isMapQuestHostedVectorStyle(target: URL): boolean {
  return (
    /^www\.mapquestapi\.com$/i.test(target.hostname) && /^\/styles\/v1\/(light|dark)\/?$/i.test(target.pathname)
  );
}

function cacheControlForUpstream(target: URL, contentType: string): string {
  if (isMapQuestHostedVectorStyle(target)) {
    return 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=86400';
  }
  const p = target.pathname.toLowerCase();
  const ct = contentType.toLowerCase();
  if (p.includes('sprite') || p.includes('/font') || p.includes('glyph') || ct.includes('font')) {
    return 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=3600';
  }
  if (
    p.includes('/tiles/') ||
    ct.includes('protobuf') ||
    ct.includes('image/png') ||
    ct.includes('image/webp') ||
    ct.includes('application/x-protobuf')
  ) {
    return 'public, max-age=604800, s-maxage=604800, stale-while-revalidate=86400';
  }
  return 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=600';
}

async function proxyGet(request: NextRequest) {
  const denied = guardMapQuestResource(request);
  if (denied) return denied;

  const { searchParams } = new URL(request.url);
  const target = searchParams.get('target');
  if (!target) {
    return NextResponse.json({ error: 'Missing target parameter' }, { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = assertMapQuestProxyTarget(target);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Invalid target' },
      { status: 400 },
    );
  }

  const apiKey = getServerMapQuestApiKey();
  if (!apiKey) {
    return NextResponse.json(
      { error: 'API key not configured on server. Set MAPQUEST_API_KEY in the host environment.' },
      { status: 500 },
    );
  }

  const upstream = attachKey(parsed, apiKey);
  const accept = request.headers.get('accept') ?? '*/*';
  const vectorStyle = isMapQuestHostedVectorStyle(parsed);

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstream, {
      method: 'GET',
      headers: {
        Accept: accept,
        'User-Agent': 'mapquest-widgets-proxy',
      },
      ...(vectorStyle ? { next: { revalidate: 86_400 } } : { cache: 'no-store' as const }),
    });
  } catch (e) {
    console.error('[mapquest/resource] upstream fetch failed:', e);
    return NextResponse.json({ error: 'Failed to reach MapQuest' }, { status: 502 });
  }

  const contentType = upstreamRes.headers.get('content-type') ?? 'application/octet-stream';
  const body = await upstreamRes.arrayBuffer();

  const headers = new Headers();
  headers.set('Content-Type', contentType);
  if (upstreamRes.ok) {
    headers.set('Cache-Control', cacheControlForUpstream(parsed, contentType));
  } else {
    headers.set('Cache-Control', 'private, no-store');
  }

  return new NextResponse(body, {
    status: upstreamRes.status,
    headers,
  });
}

export async function GET(request: NextRequest) {
  return proxyGet(request);
}

export async function HEAD(request: NextRequest) {
  const res = await proxyGet(request);
  return new NextResponse(null, {
    status: res.status,
    headers: res.headers,
  });
}