import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 30;

const HL_INFO_URL = 'https://api.hyperliquid.xyz/info';
const SNAPSHOT_INTERVAL_MS = 15 * 60 * 1000;
const RETENTION_DAYS = 7;

function num(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  return { url, key };
}

function supabaseHeaders(key, extra = {}) {
  const result = {
    apikey: key,
    'Content-Type': 'application/json',
    ...extra
  };

  // Legacy service_role keys are JWTs and may also be sent as Bearer tokens.
  // New sb_secret_ keys must use the apikey header only.
  if (!key.startsWith('sb_secret_')) {
    result.Authorization = `Bearer ${key}`;
  }

  return result;
}

function isAuthorized(request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const auth = request.headers.get('authorization') || '';
  const headerSecret = request.headers.get('x-cron-secret') || '';
  const urlSecret = new URL(request.url).searchParams.get('secret') || '';
  return auth === `Bearer ${expected}` || headerSecret === expected || urlSecret === expected;
}

async function fetchMarkets() {
  const response = await fetch(HL_INFO_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
    cache: 'no-store'
  });
  if (!response.ok) throw new Error(`Hyperliquid API ${response.status}`);

  const payload = await response.json();
  const meta = payload?.[0];
  const contexts = payload?.[1];
  if (!Array.isArray(meta?.universe) || !Array.isArray(contexts)) {
    throw new Error('Hyperliquid 回傳格式不正確');
  }

  return meta.universe.map((market, index) => {
    const ctx = contexts[index] || {};
    const markPrice = num(ctx.markPx);
    const prevDayPrice = num(ctx.prevDayPx);
    const openInterestUsd = num(ctx.openInterest) * markPrice;
    return [
      market.name,
      markPrice,
      openInterestUsd,
      num(ctx.funding) * 100,
      num(ctx.dayNtlVlm),
      prevDayPrice ? (markPrice / prevDayPrice - 1) * 100 : null
    ];
  });
}

async function writeSnapshot(config, capturedAt, markets) {
  const endpoint = `${config.url}/rest/v1/market_snapshots?on_conflict=captured_at`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: supabaseHeaders(config.key, {
      Prefer: 'resolution=merge-duplicates,return=minimal'
    }),
    body: JSON.stringify({ captured_at: capturedAt, markets }),
    cache: 'no-store'
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Supabase 寫入失敗 ${response.status}: ${text.slice(0, 240)}`);
  }
}

async function deleteExpiredSnapshots(config) {
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString();
  const endpoint = `${config.url}/rest/v1/market_snapshots?captured_at=lt.${encodeURIComponent(cutoff)}`;
  const response = await fetch(endpoint, {
    method: 'DELETE',
    headers: supabaseHeaders(config.key, { Prefer: 'return=minimal' }),
    cache: 'no-store'
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Supabase 清理失敗 ${response.status}: ${text.slice(0, 240)}`);
  }
}

async function handleSnapshot(request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const config = getSupabaseConfig();
  if (!config) {
    return NextResponse.json({ error: '尚未設定 SUPABASE_URL 或 SUPABASE_SECRET_KEY' }, { status: 500 });
  }

  try {
    const markets = await fetchMarkets();
    const bucketTime = Math.floor(Date.now() / SNAPSHOT_INTERVAL_MS) * SNAPSHOT_INTERVAL_MS;
    const capturedAt = new Date(bucketTime).toISOString();

    await writeSnapshot(config, capturedAt, markets);
    await deleteExpiredSnapshots(config);

    return NextResponse.json({
      ok: true,
      capturedAt,
      marketCount: markets.length,
      retentionDays: RETENTION_DAYS
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || '快照寫入失敗' }, { status: 500 });
  }
}

export async function GET(request) {
  return handleSnapshot(request);
}

export async function POST(request) {
  return handleSnapshot(request);
}
