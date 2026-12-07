import { NextRequest, NextResponse } from 'next/server';
import { guardMapQuestResource } from '@/lib/mapquestApiGuard';

export const runtime = 'nodejs';

const HERE_DEM_TILE_URL = 'https://maps.hereapi.com/v3/base/mc';

function parseTileCoord(value: string | null, max: number): number | null {
  if (value == null || value === '') return null;
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < 0 || n > max) return null;
  return n;
}

export async function GET(request: NextRequest) {
  const denied = guardMapQuestResource(request);
  if (denied) return denied;

  const hereKey = process.env.HERE_API_KEY;
  if (!hereKey) {
    return NextResponse.json({ error: 'HERE API key not configured on server' }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const style = searchParams.get('style') ?? 'dem';
  if (style !== 'dem') {
    return NextResponse.json({ error: 'Unsupported tile style' }, { status: 400 });
  }

  const z = parseTileCoord(searchParams.get('z'), 22);
  const xRaw = searchParams.get('x');
  const yRaw = searchParams.get('y');
  if (z == null || xRaw == null || yRaw == null) {
    return NextResponse.json({ error: 'Invalid z, x, or y' }, { status: 400 });
  }
  const dim = 2 ** z;
  const x = parseTileCoord(xRaw, dim - 1);
  const y = parseTileCoord(yRaw, dim - 1);
  if (x == null || y == null) {
    return NextResponse.json({ error: 'Invalid z, x, or y' }, { status: 400 });
  }

  const upstream = `${HERE_DEM_TILE_URL}/${z}/${x}/${y}/png?size=256&style=dem&apiKey=${encodeURIComponent(hereKey)}`;

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstream, {
      method: 'GET',
      headers: { Accept: 'image/png', 'User-Agent': 'mapquest-widgets-here-dem-proxy' },
      next: { revalidate: 604800 },
    });
  } catch {
    return NextResponse.json({ error: 'Failed to reach HERE map tiles' }, { status: 502 });
  }

  if (!upstreamRes.ok) {
    const detail = await upstreamRes.text().catch(() => '');
    return NextResponse.json(
      { error: 'HERE tile request failed', status: upstreamRes.status, detail: detail.slice(0, 200) },
      { status: upstreamRes.status === 401 ? 503 : 502 },
    );
  }

  const body = await upstreamRes.arrayBuffer();
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=604800, s-maxage=604800, stale-while-revalidate=86400',
    },
  });
}