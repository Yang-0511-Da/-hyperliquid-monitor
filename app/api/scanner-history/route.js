import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const TIMEFRAMES = [15, 60, 240];
const TOLERANCE_MINUTES = { 15: 12, 60: 20, 240: 35 };

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  return { url, key };
}

function headers(key) {
  const result = {
    apikey: key,
    'Content-Type': 'application/json'
  };

  // Legacy service_role keys are JWTs and may also be sent as Bearer tokens.
  // New sb_secret_ keys must use the apikey header only.
  if (!key.startsWith('sb_secret_')) {
    result.Authorization = `Bearer ${key}`;
  }

  return result;
}

function nearestSnapshot(rows, targetMs, toleranceMinutes) {
  let best = null;
  let bestDistance = Infinity;

  for (const row of rows) {
    const ts = Date.parse(row.captured_at);
    if (!Number.isFinite(ts)) continue;
    const distance = Math.abs(ts - targetMs);
    if (distance < bestDistance) {
      best = row;
      bestDistance = distance;
    }
  }

  if (!best || bestDistance > toleranceMinutes * 60_000) return null;
  const ts = Date.parse(best.captured_at);
  return {
    ts,
    m: Array.isArray(best.markets) ? best.markets : [],
    distanceMinutes: Math.round(bestDistance / 60_000)
  };
}

export async function GET() {
  const config = getSupabaseConfig();
  if (!config) {
    return NextResponse.json({
      configured: false,
      snapshotCount: 0,
      latestAt: null,
      baselines: {}
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  }

  try {
    const now = Date.now();
    const since = new Date(now - 5.5 * 60 * 60 * 1000).toISOString();
    const params = new URLSearchParams({
      select: 'captured_at,markets',
      captured_at: `gte.${since}`,
      order: 'captured_at.asc',
      limit: '40'
    });
    const response = await fetch(`${config.url}/rest/v1/market_snapshots?${params.toString()}`, {
      headers: headers(config.key),
      cache: 'no-store'
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Supabase 讀取失敗 ${response.status}: ${text.slice(0, 240)}`);
    }

    const rows = await response.json();
    const latest = rows.at(-1) || null;
    const baselines = {};

    for (const minutes of TIMEFRAMES) {
      const target = now - minutes * 60_000;
      const match = nearestSnapshot(rows, target, TOLERANCE_MINUTES[minutes]);
      if (match) {
        baselines[String(minutes)] = {
          ...match,
          actualMinutes: Math.round((now - match.ts) / 60_000)
        };
      }
    }

    return NextResponse.json({
      configured: true,
      snapshotCount: rows.length,
      latestAt: latest?.captured_at || null,
      latestAgeMinutes: latest ? Math.round((now - Date.parse(latest.captured_at)) / 60_000) : null,
      baselines
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({
      configured: true,
      snapshotCount: 0,
      latestAt: null,
      baselines: {},
      error: error.message || '雲端歷史讀取失敗'
    }, { status: 500, headers: { 'Cache-Control': 'no-store, max-age=0' } });
  }
}
