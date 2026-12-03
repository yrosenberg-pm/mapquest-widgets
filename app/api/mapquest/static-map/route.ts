import { NextRequest, NextResponse } from 'next/server';
import { guardStaticMap } from '@/lib/mapquestApiGuard';
import { getServerMapQuestApiKey } from '@/lib/mapquestServerKey';

const STATIC_MAP_URL = 'https://www.mapquestapi.com/staticmap/v5/map';

const ALLOWED_TYPES = new Set(['light', 'dark', 'satellite', 'hybrid', 'map']);

export async function GET(request: NextRequest) {
  const denied = guardStaticMap(request);
  if (denied) return denied;

  const apiKey = getServerMapQuestApiKey();
  if (!apiKey) {
    return NextResponse.json({ error: 'API key not configured' }, { status: 500 });
  }

  const { searchParams } = new URL(request.url);
  const locations = searchParams.get('locations')?.trim();
  if (!locations || locations.length > 4000) {
    return NextResponse.json({ error: 'Invalid locations' }, { status: 400 });
  }

  const locParts = locations.split('|').filter(Boolean);
  if (locParts.length < 1 || locParts.length > 20) {
    return NextResponse.json({ error: 'locations must include 1–20 points' }, { status: 400 });
  }

  const coordRe = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/;
  for (const part of locParts) {
    if (!coordRe.test(part.trim())) {
      return NextResponse.json({ error: 'Invalid location coordinate' }, { status: 400 });
    }
  }

  const size = searchParams.get('size') || '640,360';
  if (!/^\d{1,4},\d{1,4}(@2x)?$/.test(size)) {
    return NextResponse.json({ error: 'Invalid size' }, { status: 400 });
  }

  const type = searchParams.get('type') || 'light';
  if (!ALLOWED_TYPES.has(type)) {
    return NextResponse.json({ error: 'Invalid map type' }, { status: 400 });
  }

  const upstream = new URL(STATIC_MAP_URL);
  upstream.searchParams.set('key', apiKey);
  upstream.searchParams.set('size', size);
  upstream.searchParams.set('type', type);
  upstream.searchParams.set('locations', locations);

  const upstreamRes = await fetch(upstream.toString(), { cache: 'no-store' });
  if (!upstreamRes.ok) {
    const text = await upstreamRes.text();
    return NextResponse.json(
      { error: 'Static map request failed', details: text.slice(0, 500) },
      { status: upstreamRes.status },
    );
  }

  const contentType = upstreamRes.headers.get('content-type') ?? 'image/png';
  const body = await upstreamRes.arrayBuffer();

  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=300, s-maxage=900, stale-while-revalidate=300',
    },
  });
}