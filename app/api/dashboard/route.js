import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const HL = 'https://api.hyperliquid.xyz/info';

async function postHL(body) {
  const response = await fetch(HL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store'
  });
  if (!response.ok) throw new Error(`Hyperliquid API ${response.status}`);
  return response.json();
}

async function getJson(url) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${url} ${response.status}`);
  return response.json();
}

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function changePct(candles, periods = 1) {
  if (!Array.isArray(candles) || candles.length <= periods) return null;
  const current = number(candles.at(-1)?.c);
  const previous = number(candles.at(-(periods + 1))?.c);
  return previous ? (current / previous - 1) * 100 : null;
}

function average(values) {
  const clean = values.filter(Number.isFinite);
  return clean.length ? clean.reduce((a, b) => a + b, 0) / clean.length : null;
}

function volumeMomentum(candles) {
  if (!Array.isArray(candles) || candles.length < 14) return null;
  const volumes = candles.map((c) => number(c.v));
  const recent = average(volumes.slice(-7));
  const previous = average(volumes.slice(-14, -7));
  return previous ? (recent / previous - 1) * 100 : null;
}

function extractTvl(protocol) {
  const chain = protocol?.currentChainTvls?.Hyperliquid;
  if (Number.isFinite(Number(chain))) return Number(chain);
  const last = protocol?.tvl?.at?.(-1)?.totalLiquidityUSD;
  return Number.isFinite(Number(last)) ? Number(last) : null;
}

function calculateHealth({ relativeStrength30d, volumeMomentum7d, fundingHourlyPct, oiVolumeRatio, tvl }) {
  let score = 100;
  const reasons = [];

  if (relativeStrength30d == null) {
    score -= 5;
  } else if (relativeStrength30d < -15) {
    score -= 25;
    reasons.push({ level: 'danger', title: 'HYPE 明顯弱於 BTC', detail: `30 日相對強弱 ${relativeStrength30d.toFixed(1)}%` });
  } else if (relativeStrength30d < -5) {
    score -= 12;
    reasons.push({ level: 'warn', title: '相對強弱轉差', detail: `30 日相對強弱 ${relativeStrength30d.toFixed(1)}%` });
  } else {
    reasons.push({ level: 'good', title: '相對強弱健康', detail: `30 日相對 BTC ${relativeStrength30d.toFixed(1)}%` });
  }

  if (volumeMomentum7d == null) {
    score -= 5;
  } else if (volumeMomentum7d < -35) {
    score -= 22;
    reasons.push({ level: 'danger', title: 'HYPE 交易熱度快速下降', detail: `近 7 日均量較前 7 日 ${volumeMomentum7d.toFixed(1)}%` });
  } else if (volumeMomentum7d < -15) {
    score -= 10;
    reasons.push({ level: 'warn', title: '成交量降溫', detail: `近 7 日均量較前 7 日 ${volumeMomentum7d.toFixed(1)}%` });
  } else {
    reasons.push({ level: 'good', title: '交易熱度尚可', detail: `近 7 日均量變化 ${volumeMomentum7d.toFixed(1)}%` });
  }

  if (fundingHourlyPct > 0.02) {
    score -= 18;
    reasons.push({ level: 'danger', title: '多頭槓桿過熱', detail: `每小時資金費率 ${fundingHourlyPct.toFixed(4)}%` });
  } else if (fundingHourlyPct > 0.008) {
    score -= 8;
    reasons.push({ level: 'warn', title: '多頭偏擁擠', detail: `每小時資金費率 ${fundingHourlyPct.toFixed(4)}%` });
  } else {
    reasons.push({ level: 'good', title: '資金費率正常', detail: `每小時 ${fundingHourlyPct.toFixed(4)}%` });
  }

  if (oiVolumeRatio > 1.5) {
    score -= 14;
    reasons.push({ level: 'warn', title: '未平倉量偏高', detail: `OI／24h 成交量 ${oiVolumeRatio.toFixed(2)}` });
  }

  if (!tvl) {
    score -= 5;
    reasons.push({ level: 'warn', title: 'TVL 暫時無法取得', detail: '不影響其他即時市場資料' });
  }

  return { score: Math.max(0, Math.round(score)), reasons };
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const requestedDays = Number(searchParams.get('days') || 90);
  const days = [30, 90, 180, 365].includes(requestedDays) ? requestedDays : 90;
  const endTime = Date.now();
  const startTime = endTime - days * 86_400_000;

  try {
    const [metaAndCtxs, hypeCandles, btcCandles, protocol] = await Promise.all([
      postHL({ type: 'metaAndAssetCtxs' }),
      postHL({ type: 'candleSnapshot', req: { coin: 'HYPE', interval: '1d', startTime, endTime } }),
      postHL({ type: 'candleSnapshot', req: { coin: 'BTC', interval: '1d', startTime, endTime } }),
      getJson('https://api.llama.fi/protocol/hyperliquid').catch(() => null)
    ]);

    const meta = metaAndCtxs[0];
    const contexts = metaAndCtxs[1];
    const markets = meta.universe.map((market, index) => {
      const ctx = contexts[index] || {};
      const markPrice = number(ctx.markPx);
      const openInterestCoins = number(ctx.openInterest);
      return {
        symbol: market.name,
        markPrice,
        volume24h: number(ctx.dayNtlVlm),
        openInterestUsd: openInterestCoins * markPrice,
        fundingHourlyPct: number(ctx.funding) * 100
      };
    });

    const hype = markets.find((m) => m.symbol === 'HYPE');
    if (!hype) throw new Error('找不到 HYPE 市場');

    const platformVolume24h = markets.reduce((sum, m) => sum + m.volume24h, 0);
    const platformOpenInterest = markets.reduce((sum, m) => sum + m.openInterestUsd, 0);
    const relativeStrength30d = (changePct(hypeCandles, Math.min(30, hypeCandles.length - 1)) ?? 0) -
      (changePct(btcCandles, Math.min(30, btcCandles.length - 1)) ?? 0);
    const volumeMomentum7d = volumeMomentum(hypeCandles);
    const oiVolumeRatio = hype.volume24h ? hype.openInterestUsd / hype.volume24h : 0;
    const tvl = extractTvl(protocol);
    const health = calculateHealth({
      relativeStrength30d,
      volumeMomentum7d,
      fundingHourlyPct: hype.fundingHourlyPct,
      oiVolumeRatio,
      tvl
    });

    return NextResponse.json({
      updatedAt: new Date().toISOString(),
      days,
      hype: {
        ...hype,
        change24hPct: changePct(hypeCandles, 1),
        change7dPct: changePct(hypeCandles, Math.min(7, hypeCandles.length - 1)),
        change30dPct: changePct(hypeCandles, Math.min(30, hypeCandles.length - 1)),
        volumeMomentum7d,
        oiVolumeRatio
      },
      btc: {
        markPrice: markets.find((m) => m.symbol === 'BTC')?.markPrice ?? number(btcCandles.at(-1)?.c),
        change30dPct: changePct(btcCandles, Math.min(30, btcCandles.length - 1))
      },
      platform: {
        volume24h: platformVolume24h,
        openInterestUsd: platformOpenInterest,
        tvl
      },
      relativeStrength30d,
      health,
      charts: {
        hype: hypeCandles.map((c) => ({ time: number(c.t), close: number(c.c), volume: number(c.v) })),
        btc: btcCandles.map((c) => ({ time: number(c.t), close: number(c.c), volume: number(c.v) }))
      },
      topMarkets: markets.sort((a, b) => b.volume24h - a.volume24h).slice(0, 12)
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || '資料載入失敗' }, { status: 500 });
  }
}
