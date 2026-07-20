import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const HL = 'https://api.hyperliquid.xyz/info';
const LLAMA = 'https://api.llama.fi';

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

async function firstJson(urls) {
  for (const url of urls) {
    try {
      return await getJson(url);
    } catch {}
  }
  return null;
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function nullableNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function changePct(candles, periods = 1) {
  if (!Array.isArray(candles) || candles.length <= periods) return null;
  const current = num(candles.at(-1)?.c);
  const previous = num(candles.at(-(periods + 1))?.c);
  return previous ? (current / previous - 1) * 100 : null;
}

function average(values) {
  const clean = values.filter(Number.isFinite);
  return clean.length ? clean.reduce((a, b) => a + b, 0) / clean.length : null;
}

function volumeMomentum(candles) {
  if (!Array.isArray(candles) || candles.length < 14) return null;
  const volumes = candles.map((c) => num(c.v));
  const recent = average(volumes.slice(-7));
  const previous = average(volumes.slice(-14, -7));
  return previous ? (recent / previous - 1) * 100 : null;
}

function extractTvl(protocol) {
  const chain = nullableNum(protocol?.currentChainTvls?.Hyperliquid);
  if (chain != null) return chain;
  const last = nullableNum(protocol?.tvl?.at?.(-1)?.totalLiquidityUSD);
  return last;
}

function normalizeSeries(raw) {
  if (!raw) return [];
  const candidates = [
    raw.totalDataChart,
    raw.data?.totalDataChart,
    raw.chart,
    raw.data?.chart,
    raw.history,
    raw.data?.history
  ];
  const source = candidates.find(Array.isArray) || [];
  return source
    .map((item) => {
      if (Array.isArray(item)) return { ts: num(item[0]), value: num(item[1]) };
      return {
        ts: num(item.date ?? item.timestamp ?? item.time),
        value: num(item.value ?? item.total ?? item.dailyVolume ?? item.dailyFees ?? item.dailyRevenue)
      };
    })
    .filter((item) => item.ts && Number.isFinite(item.value))
    .sort((a, b) => a.ts - b.ts);
}

function normalizeTvlSeries(protocol) {
  return (protocol?.tvl || [])
    .map((item) => ({ ts: num(item.date), value: num(item.totalLiquidityUSD) }))
    .filter((item) => item.ts && Number.isFinite(item.value))
    .sort((a, b) => a.ts - b.ts);
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function windowStats(series, windowDays) {
  if (!Array.isArray(series) || series.length < windowDays * 2) {
    return { current: null, previous: null, changePct: null };
  }
  const values = series.map((item) => item.value);
  const current = sum(values.slice(-windowDays));
  const previous = sum(values.slice(-windowDays * 2, -windowDays));
  return {
    current,
    previous,
    changePct: previous ? (current / previous - 1) * 100 : null
  };
}

function pointChange(series, days) {
  if (!Array.isArray(series) || series.length < 2) return null;
  const latest = series.at(-1);
  const target = latest.ts - days * 86400;
  let past = series[0];
  for (const item of series) {
    if (item.ts <= target) past = item;
    else break;
  }
  return past.value ? (latest.value / past.value - 1) * 100 : null;
}

function currentFromSummary(payload) {
  return nullableNum(
    payload?.total24h ?? payload?.data?.total24h ?? payload?.totalDataChart?.at?.(-1)?.[1]
  );
}

function metricScore(value, bands) {
  if (value == null) return null;
  for (const band of bands) {
    if (value >= band.min) return band.score;
  }
  return 0;
}

function calculateHealth({
  relativeStrength30d,
  platformVolumeMomentum7d,
  tvlChange30d,
  revenueMomentum30d,
  fundingHourlyPct,
  oiVolumeRatio
}) {
  const metrics = [
    {
      key: 'volume', label: '平台成交量', weight: 25, value: platformVolumeMomentum7d,
      score: metricScore(platformVolumeMomentum7d, [
        { min: 15, score: 100 }, { min: -5, score: 78 }, { min: -20, score: 50 }, { min: -35, score: 25 }, { min: -Infinity, score: 5 }
      ])
    },
    {
      key: 'tvl', label: 'TVL', weight: 20, value: tvlChange30d,
      score: metricScore(tvlChange30d, [
        { min: 8, score: 100 }, { min: -3, score: 80 }, { min: -12, score: 50 }, { min: -25, score: 22 }, { min: -Infinity, score: 5 }
      ])
    },
    {
      key: 'revenue', label: '協議收入', weight: 20, value: revenueMomentum30d,
      score: metricScore(revenueMomentum30d, [
        { min: 15, score: 100 }, { min: -5, score: 78 }, { min: -20, score: 48 }, { min: -35, score: 20 }, { min: -Infinity, score: 5 }
      ])
    },
    {
      key: 'relative', label: '相對 BTC', weight: 15, value: relativeStrength30d,
      score: metricScore(relativeStrength30d, [
        { min: 10, score: 100 }, { min: -5, score: 78 }, { min: -15, score: 48 }, { min: -25, score: 22 }, { min: -Infinity, score: 5 }
      ])
    },
    {
      key: 'funding', label: '資金費率', weight: 10, value: fundingHourlyPct,
      score: fundingHourlyPct == null ? null : Math.abs(fundingHourlyPct) <= 0.005 ? 100 : Math.abs(fundingHourlyPct) <= 0.01 ? 75 : Math.abs(fundingHourlyPct) <= 0.02 ? 40 : 10
    },
    {
      key: 'oi', label: 'OI／成交量', weight: 10, value: oiVolumeRatio,
      score: oiVolumeRatio == null ? null : oiVolumeRatio <= 2 ? 100 : oiVolumeRatio <= 5 ? 75 : oiVolumeRatio <= 9 ? 48 : oiVolumeRatio <= 14 ? 25 : 8
    }
  ];

  const available = metrics.filter((metric) => metric.score != null);
  const totalWeight = sum(available.map((metric) => metric.weight));
  const weighted = totalWeight
    ? sum(available.map((metric) => metric.score * metric.weight)) / totalWeight
    : 0;
  const score = Math.max(0, Math.min(100, Math.round(weighted)));

  const reasons = [];
  if (platformVolumeMomentum7d != null) {
    reasons.push({
      level: platformVolumeMomentum7d < -25 ? 'danger' : platformVolumeMomentum7d < -8 ? 'warn' : 'good',
      title: platformVolumeMomentum7d < -25 ? '平台交易活動明顯降溫' : platformVolumeMomentum7d < -8 ? '平台成交量轉弱' : '平台成交量仍具支撐',
      detail: `近 7 日總量較前 7 日 ${platformVolumeMomentum7d.toFixed(1)}%`
    });
  }
  if (tvlChange30d != null) {
    reasons.push({
      level: tvlChange30d < -15 ? 'danger' : tvlChange30d < -5 ? 'warn' : 'good',
      title: tvlChange30d < -15 ? 'TVL 資金流失偏快' : tvlChange30d < -5 ? 'TVL 小幅流出' : 'TVL 資金規模穩定',
      detail: `近 30 日 ${tvlChange30d.toFixed(1)}%`
    });
  }
  if (revenueMomentum30d != null) {
    reasons.push({
      level: revenueMomentum30d < -25 ? 'danger' : revenueMomentum30d < -8 ? 'warn' : 'good',
      title: revenueMomentum30d < -25 ? '協議收入明顯下滑' : revenueMomentum30d < -8 ? '收入動能降溫' : '收入動能尚可',
      detail: `近 30 日收入較前 30 日 ${revenueMomentum30d.toFixed(1)}%`
    });
  }
  if (relativeStrength30d != null) {
    reasons.push({
      level: relativeStrength30d < -15 ? 'danger' : relativeStrength30d < -5 ? 'warn' : 'good',
      title: relativeStrength30d < -15 ? 'HYPE 明顯落後 BTC' : relativeStrength30d < -5 ? 'HYPE 相對 BTC 偏弱' : 'HYPE 相對 BTC 穩定',
      detail: `近 30 日相差 ${relativeStrength30d.toFixed(1)} 個百分點`
    });
  }
  reasons.push({
    level: Math.abs(fundingHourlyPct) > 0.02 ? 'danger' : Math.abs(fundingHourlyPct) > 0.01 ? 'warn' : 'good',
    title: Math.abs(fundingHourlyPct) > 0.02 ? '槓桿情緒過度擁擠' : Math.abs(fundingHourlyPct) > 0.01 ? '資金費率偏高' : '資金費率正常',
    detail: `每小時 ${fundingHourlyPct.toFixed(4)}%`
  });
  if (oiVolumeRatio > 5) {
    reasons.push({
      level: oiVolumeRatio > 12 ? 'danger' : 'warn',
      title: 'HYPE 未平倉部位相對成交量偏高',
      detail: `OI／24h 成交量 ${oiVolumeRatio.toFixed(2)}；此項只作壓力提示，不單獨判定轉空`
    });
  }

  return { score, reasons, components: metrics };
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const requestedDays = Number(searchParams.get('days') || 90);
  const days = [30, 90, 180, 365].includes(requestedDays) ? requestedDays : 90;
  const endTime = Date.now();
  const startTime = endTime - Math.max(days, 65) * 86_400_000;

  try {
    const [metaAndCtxs, hypeCandles, btcCandles, protocol, derivatives, fees, revenue] = await Promise.all([
      postHL({ type: 'metaAndAssetCtxs' }),
      postHL({ type: 'candleSnapshot', req: { coin: 'HYPE', interval: '1d', startTime, endTime } }),
      postHL({ type: 'candleSnapshot', req: { coin: 'BTC', interval: '1d', startTime, endTime } }),
      getJson(`${LLAMA}/protocol/hyperliquid`).catch(() => null),
      firstJson([
        `${LLAMA}/summary/derivatives/hyperliquid?dataType=dailyVolume`,
        `${LLAMA}/summary/derivatives/hyperliquid`
      ]),
      firstJson([
        `${LLAMA}/summary/fees/hyperliquid?dataType=dailyFees`,
        `${LLAMA}/summary/fees/hyperliquid`
      ]),
      firstJson([
        `${LLAMA}/summary/fees/hyperliquid?dataType=dailyRevenue`,
        `${LLAMA}/summary/fees/hyperliquid?dataType=dailyUserFees`
      ])
    ]);

    const meta = metaAndCtxs[0];
    const contexts = metaAndCtxs[1];
    const markets = meta.universe.map((market, index) => {
      const ctx = contexts[index] || {};
      const markPrice = num(ctx.markPx);
      const openInterestCoins = num(ctx.openInterest);
      const prevDayPrice = num(ctx.prevDayPx);
      return {
        symbol: market.name,
        markPrice,
        volume24h: num(ctx.dayNtlVlm),
        openInterestUsd: openInterestCoins * markPrice,
        fundingHourlyPct: num(ctx.funding) * 100,
        change24hPct: prevDayPrice ? (markPrice / prevDayPrice - 1) * 100 : null
      };
    });

    const hype = markets.find((m) => m.symbol === 'HYPE');
    if (!hype) throw new Error('找不到 HYPE 市場');

    const platformVolume24h = markets.reduce((total, market) => total + market.volume24h, 0);
    const platformOpenInterest = markets.reduce((total, market) => total + market.openInterestUsd, 0);
    const relativeStrength30d = (changePct(hypeCandles, Math.min(30, hypeCandles.length - 1)) ?? 0) -
      (changePct(btcCandles, Math.min(30, btcCandles.length - 1)) ?? 0);
    const hypeVolumeMomentum7d = volumeMomentum(hypeCandles);
    const oiVolumeRatio = hype.volume24h ? hype.openInterestUsd / hype.volume24h : 0;

    const tvl = extractTvl(protocol);
    const tvlSeries = normalizeTvlSeries(protocol);
    const derivativesSeries = normalizeSeries(derivatives);
    const feesSeries = normalizeSeries(fees);
    const revenueSeries = normalizeSeries(revenue);

    const volume7d = windowStats(derivativesSeries, 7);
    const volume30d = windowStats(derivativesSeries, 30);
    const fees7d = windowStats(feesSeries, 7);
    const fees30d = windowStats(feesSeries, 30);
    const revenue7d = windowStats(revenueSeries, 7);
    const revenue30d = windowStats(revenueSeries, 30);
    const tvlChange7d = pointChange(tvlSeries, 7);
    const tvlChange30d = pointChange(tvlSeries, 30);

    const health = calculateHealth({
      relativeStrength30d,
      platformVolumeMomentum7d: volume7d.changePct,
      tvlChange30d,
      revenueMomentum30d: revenue30d.changePct,
      fundingHourlyPct: hype.fundingHourlyPct,
      oiVolumeRatio
    });

    return NextResponse.json({
      version: '1.3.0',
      updatedAt: new Date().toISOString(),
      days,
      hype: {
        ...hype,
        change24hPct: changePct(hypeCandles, 1),
        change7dPct: changePct(hypeCandles, Math.min(7, hypeCandles.length - 1)),
        change30dPct: changePct(hypeCandles, Math.min(30, hypeCandles.length - 1)),
        volumeMomentum7d: hypeVolumeMomentum7d,
        oiVolumeRatio
      },
      btc: {
        markPrice: markets.find((m) => m.symbol === 'BTC')?.markPrice ?? num(btcCandles.at(-1)?.c),
        change30dPct: changePct(btcCandles, Math.min(30, btcCandles.length - 1))
      },
      platform: {
        volume24h: platformVolume24h,
        openInterestUsd: platformOpenInterest,
        tvl,
        reportedVolume24h: currentFromSummary(derivatives),
        reportedFees24h: currentFromSummary(fees),
        reportedRevenue24h: currentFromSummary(revenue)
      },
      operations: {
        volume: { d7: volume7d, d30: volume30d, available: derivativesSeries.length > 0 },
        fees: { d7: fees7d, d30: fees30d, available: feesSeries.length > 0 },
        revenue: { d7: revenue7d, d30: revenue30d, available: revenueSeries.length > 0 },
        tvl: { change7dPct: tvlChange7d, change30dPct: tvlChange30d, available: tvlSeries.length > 0 }
      },
      relativeStrength30d,
      health,
      charts: {
        hype: hypeCandles.slice(-days).map((c) => ({ time: num(c.t), close: num(c.c), volume: num(c.v) })),
        btc: btcCandles.slice(-days).map((c) => ({ time: num(c.t), close: num(c.c), volume: num(c.v) }))
      },
      topMarkets: [...markets].sort((a, b) => b.volume24h - a.volume24h).slice(0, 12),
      markets: [...markets].sort((a, b) => b.volume24h - a.volume24h),
      sources: {
        hyperliquid: true,
        defillamaTvl: Boolean(protocol),
        defillamaDerivatives: derivativesSeries.length > 0,
        defillamaFees: feesSeries.length > 0,
        defillamaRevenue: revenueSeries.length > 0
      }
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || '資料載入失敗' }, { status: 500 });
  }
}
