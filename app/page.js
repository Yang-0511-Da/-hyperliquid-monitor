'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const DEFAULT_POSITION = {
  gridCapital: 3500,
  gridLower: 40,
  gridUpper: 80,
  leverage: 2,
  liquidation: 22.28,
  spotCoins: 3,
  spotAverage: 60,
  reserve: 1000
};

const MARKET_SNAPSHOT_KEY = 'hl-market-snapshots-v1';
const SNAPSHOT_INTERVAL_MS = 15 * 60 * 1000;
const SNAPSHOT_RETENTION_MS = 48 * 60 * 60 * 1000;

function readMarketSnapshots() {
  try {
    const parsed = JSON.parse(localStorage.getItem(MARKET_SNAPSHOT_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveMarketSnapshot(markets) {
  if (!Array.isArray(markets) || !markets.length) return readMarketSnapshots();
  const now = Date.now();
  let snapshots = readMarketSnapshots().filter((item) => item?.ts >= now - SNAPSHOT_RETENTION_MS);
  const latest = snapshots.at(-1);
  if (!latest || now - latest.ts >= SNAPSHOT_INTERVAL_MS * 0.8) {
    snapshots.push({
      ts: now,
      m: markets.map((market) => [
        market.symbol,
        Number(market.markPrice) || 0,
        Number(market.openInterestUsd) || 0,
        Number(market.fundingHourlyPct) || 0
      ])
    });
  }
  try {
    localStorage.setItem(MARKET_SNAPSHOT_KEY, JSON.stringify(snapshots));
  } catch {
    snapshots = snapshots.slice(-96);
    try { localStorage.setItem(MARKET_SNAPSHOT_KEY, JSON.stringify(snapshots)); } catch {}
  }
  return snapshots;
}

function snapshotMap(snapshot) {
  return new Map((snapshot?.m || []).map(([symbol, price, oi, funding]) => [symbol, { price, oi, funding }]));
}

function findBaselineSnapshot(snapshots, minutes) {
  const latestTs = snapshots.at(-1)?.ts;
  if (!latestTs) return null;
  const target = latestTs - minutes * 60 * 1000;
  for (let index = snapshots.length - 1; index >= 0; index -= 1) {
    if (snapshots[index].ts <= target) return snapshots[index];
  }
  return null;
}

function changeFrom(current, previous) {
  const a = Number(current);
  const b = Number(previous);
  return Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? (a / b - 1) * 100 : null;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function scannerSignal(market, priceChange, oiChange) {
  if (oiChange == null || priceChange == null) {
    const extreme = Math.abs(market.fundingHourlyPct) >= 0.02;
    return {
      score: extreme ? 25 : 0,
      label: extreme ? '資金費率極端' : '等待歷史資料',
      tone: extreme ? 'danger' : 'muted'
    };
  }

  const funding = Math.abs(Number(market.fundingHourlyPct) || 0);
  let score = 0;
  score += clamp(Math.max(oiChange, 0) / 20 * 45, 0, 45);
  score += priceChange >= -2 && priceChange <= 4 ? 25 : priceChange > 4 && priceChange <= 9 ? 12 : 0;
  score += funding <= 0.005 ? 15 : funding <= 0.01 ? 10 : funding <= 0.02 ? 4 : 0;
  score += market.volume24h >= 10_000_000 ? 15 : market.volume24h >= 1_000_000 ? 10 : market.volume24h >= 300_000 ? 5 : 0;
  if (priceChange > 12) score -= 25;
  if (funding > 0.02) score -= 20;
  score = Math.round(clamp(score, 0, 100));

  if (funding >= 0.02) return { score, label: '多空擁擠警戒', tone: 'danger' };
  if (oiChange >= 5 && priceChange >= -2 && priceChange <= 4 && funding <= 0.01) return { score, label: '疑似提前建倉', tone: 'good' };
  if (oiChange >= 5 && priceChange > 4 && priceChange <= 10 && funding <= 0.015) return { score, label: '新部位推升', tone: 'good' };
  if (oiChange >= 5 && priceChange <= -2) return { score, label: '新增空單可能', tone: 'warn' };
  if (oiChange <= -5 && priceChange >= 3) return { score, label: '軋空／空單回補', tone: 'warn' };
  if (oiChange <= -5 && priceChange <= -3) return { score, label: '多單去槓桿', tone: 'danger' };
  if (Math.abs(oiChange) >= 4) return { score, label: 'OI 明顯異動', tone: 'warn' };
  return { score, label: '一般波動', tone: 'muted' };
}


function usd(value, compact = true) {
  if (!Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('zh-TW', {
    style: 'currency', currency: 'USD',
    notation: compact && Math.abs(value) >= 100000 ? 'compact' : 'standard',
    maximumFractionDigits: Math.abs(value) >= 100000 ? 2 : 2
  }).format(value);
}

function number(value) {
  if (!Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('zh-TW', {
    notation: Math.abs(value) >= 100000 ? 'compact' : 'standard',
    maximumFractionDigits: 2
  }).format(value);
}

function pct(value, digits = 2) {
  if (!Number.isFinite(Number(value))) return '—';
  return `${value >= 0 ? '+' : ''}${Number(value).toFixed(digits)}%`;
}

function levelClass(value) {
  if (!Number.isFinite(Number(value))) return '';
  if (value > 0) return 'positive';
  if (value < 0) return 'negative';
  return '';
}

function normalize(series) {
  if (!series?.length || !series[0].close) return [];
  const base = series[0].close;
  return series.map((item) => ({ ...item, value: (item.close / base) * 100 }));
}

function LineChart({ hype, btc }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !hype?.length || !btc?.length) return;

    const drawChart = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);

      const h = normalize(hype);
      const b = normalize(btc);
      const values = [...h, ...b].map((x) => x.value);
      const min = Math.min(...values) * 0.98;
      const max = Math.max(...values) * 1.02;
      const pad = 30;
      const width = rect.width;
      const height = rect.height;
      const x = (index, length) => pad + index * (width - pad * 2) / Math.max(1, length - 1);
      const y = (value) => height - pad - (value - min) * (height - pad * 2) / Math.max(1, max - min);

      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = 'rgba(151, 187, 177, .15)';
      for (let i = 0; i < 4; i++) {
        const yy = pad + i * (height - pad * 2) / 3;
        ctx.beginPath();
        ctx.moveTo(pad, yy);
        ctx.lineTo(width - pad, yy);
        ctx.stroke();
      }

      const draw = (data, color) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        data.forEach((item, index) => {
          if (index) ctx.lineTo(x(index, data.length), y(item.value));
          else ctx.moveTo(x(index, data.length), y(item.value));
        });
        ctx.stroke();
      };

      draw(h, '#54f5bd');
      draw(b, '#7fa9ff');
      ctx.font = '12px system-ui';
      ctx.fillStyle = '#8dafaa';
      ctx.fillText(max.toFixed(1), 4, pad + 3);
      ctx.fillText(min.toFixed(1), 4, height - pad + 3);
      ctx.fillStyle = '#54f5bd';
      ctx.fillRect(width - 150, 18, 15, 3);
      ctx.fillStyle = '#e9fff8';
      ctx.fillText('HYPE', width - 130, 23);
      ctx.fillStyle = '#7fa9ff';
      ctx.fillRect(width - 78, 18, 15, 3);
      ctx.fillStyle = '#e9fff8';
      ctx.fillText('BTC', width - 58, 23);
    };

    drawChart();
    window.addEventListener('resize', drawChart);
    return () => window.removeEventListener('resize', drawChart);
  }, [hype, btc]);

  return <canvas ref={canvasRef} className="chart" />;
}

function TrendCard({ title, current, currentLabel, change7d, change30d, unavailable = false, note }) {
  return (
    <article className="trend-card">
      <div className="trend-title"><span>{title}</span>{unavailable && <b className="source-badge bad">暫無歷史資料</b>}</div>
      <strong>{unavailable ? '—' : current}</strong>
      <small>{currentLabel}</small>
      <div className="trend-changes">
        <div><span>7 日</span><b className={levelClass(change7d)}>{pct(change7d, 1)}</b></div>
        <div><span>30 日</span><b className={levelClass(change30d)}>{pct(change30d, 1)}</b></div>
      </div>
      {note && <p>{note}</p>}
    </article>
  );
}

function OperationsPanel({ data }) {
  const operations = data?.operations;
  return (
    <section className="panel operations-panel">
      <div className="section-head">
        <div><h2>營運趨勢</h2><p>不是只看今天數字，而是比較最近一段時間是否持續成長。</p></div>
        <span className="chip">V1.1 新增</span>
      </div>
      <div className="trend-grid">
        <TrendCard
          title="平台永續成交量"
          current={operations?.volume?.d7?.current != null ? usd(operations.volume.d7.current) : '—'}
          currentLabel="近 7 日累計"
          change7d={operations?.volume?.d7?.changePct}
          change30d={operations?.volume?.d30?.changePct}
          unavailable={!operations?.volume?.available}
          note="比較近 7／30 日與各自前一個同長度期間。"
        />
        <TrendCard
          title="協議 Fees"
          current={operations?.fees?.d7?.current != null ? usd(operations.fees.d7.current) : '—'}
          currentLabel="近 7 日累計"
          change7d={operations?.fees?.d7?.changePct}
          change30d={operations?.fees?.d30?.changePct}
          unavailable={!operations?.fees?.available}
          note="Fees 是使用者支付的費用，不等於全部由協議保留。"
        />
        <TrendCard
          title="協議 Revenue"
          current={operations?.revenue?.d7?.current != null ? usd(operations.revenue.d7.current) : '—'}
          currentLabel="近 7 日累計"
          change7d={operations?.revenue?.d7?.changePct}
          change30d={operations?.revenue?.d30?.changePct}
          unavailable={!operations?.revenue?.available}
          note="Revenue 更接近協議實際取得的收入。"
        />
        <TrendCard
          title="TVL"
          current={usd(data?.platform?.tvl)}
          currentLabel="目前資金規模"
          change7d={operations?.tvl?.change7dPct}
          change30d={operations?.tvl?.change30dPct}
          unavailable={!operations?.tvl?.available}
          note="TVL 下滑不一定等於用戶流失，也可能受幣價波動影響。"
        />
      </div>
    </section>
  );
}

function PositionPanel({ price }) {
  const [position, setPosition] = useState(DEFAULT_POSITION);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('hl-position') || 'null');
      if (stored) setPosition({ ...DEFAULT_POSITION, ...stored });
    } catch {}
  }, []);

  const persist = (next) => {
    setPosition(next);
    localStorage.setItem('hl-position', JSON.stringify(next));
  };

  const update = (key, value) => persist({ ...position, [key]: Number(value) });
  const reset = () => persist(DEFAULT_POSITION);

  const risk = useMemo(() => {
    if (!price) return null;
    const toUpper = (position.gridUpper / price - 1) * 100;
    const toLower = (position.gridLower / price - 1) * 100;
    const toLiquidation = (1 - position.liquidation / price) * 100;
    const spotValue = position.spotCoins * price;
    const spotPnl = position.spotCoins * (price - position.spotAverage);
    return { toUpper, toLower, toLiquidation, spotValue, spotPnl };
  }, [position, price]);

  return (
    <section className="panel position-panel">
      <div className="section-head">
        <div><h2>我的部位</h2><p>資料只存在你的瀏覽器，不會上傳。</p></div>
        <div className="panel-actions"><span className="chip">可編輯</span><button className="text-button" onClick={reset}>恢復預設</button></div>
      </div>
      <div className="position-grid">
        {[
          ['gridCapital', 'U 本位網格本金', 'USDT'], ['gridLower', '網格下限', 'USD'], ['gridUpper', '網格上限', 'USD'],
          ['leverage', '槓桿', 'x'], ['liquidation', '強平價', 'USD'], ['spotCoins', '現貨數量', 'HYPE'],
          ['spotAverage', '現貨均價', 'USD'], ['reserve', '預備金', 'USDT']
        ].map(([key, label, unit]) => (
          <label key={key}>{label}<div className="input-wrap"><input type="number" step="any" value={position[key]} onChange={(event) => update(key, event.target.value)} /><span>{unit}</span></div></label>
        ))}
      </div>
      {risk && <div className="risk-grid">
        <div><span>距網格上限</span><strong className={risk.toUpper < 8 ? 'warning' : ''}>{pct(risk.toUpper)}</strong></div>
        <div><span>距網格下限</span><strong>{pct(risk.toLower)}</strong></div>
        <div><span>距強平價</span><strong className={risk.toLiquidation < 45 ? 'negative' : 'positive'}>{risk.toLiquidation.toFixed(1)}%</strong></div>
        <div><span>現貨市值</span><strong>{usd(risk.spotValue, false)}</strong></div>
        <div><span>現貨損益</span><strong className={levelClass(risk.spotPnl)}>{usd(risk.spotPnl, false)}</strong></div>
      </div>}
      <div className="scenario-table">
        <div className="scenario-title">價格情境</div>
        {[55, 50, 45, 40, 30, 22].map((target) => {
          const distance = price ? (target / price - 1) * 100 : 0;
          const label = target <= position.liquidation * 1.08 ? '強平警戒' : target < position.gridLower ? '網格區間外' : target <= 50 ? '分批評估' : '一般回調';
          return <div className="scenario" key={target}><b>${target}</b><span>{pct(distance)}</span><em className={label === '強平警戒' ? 'negative' : label === '網格區間外' ? 'warning' : ''}>{label}</em></div>;
        })}
      </div>
    </section>
  );
}

function SourceStatus({ sources }) {
  const items = [
    ['Hyperliquid 即時市場', sources?.hyperliquid],
    ['DefiLlama TVL', sources?.defillamaTvl],
    ['成交量歷史', sources?.defillamaDerivatives],
    ['Fees 歷史', sources?.defillamaFees],
    ['Revenue 歷史', sources?.defillamaRevenue]
  ];
  return <div className="source-row">{items.map(([label, ok]) => <span key={label} className={`source-badge ${ok ? 'good' : 'bad'}`}>{ok ? '✓' : '×'} {label}</span>)}</div>;
}

function MarketScanner({ markets, snapshots, onClear }) {
  const [timeframe, setTimeframe] = useState(15);
  const [query, setQuery] = useState('');
  const [minVolume, setMinVolume] = useState(1_000_000);
  const [abnormalOnly, setAbnormalOnly] = useState(true);

  const baseline = useMemo(() => findBaselineSnapshot(snapshots, timeframe), [snapshots, timeframe]);
  const baselineMap = useMemo(() => snapshotMap(baseline), [baseline]);
  const accumulatedMinutes = snapshots.length > 1
    ? Math.floor((snapshots.at(-1).ts - snapshots[0].ts) / 60000)
    : 0;

  const rows = useMemo(() => {
    return (markets || []).map((market) => {
      const old = baselineMap.get(market.symbol);
      const priceChange = old ? changeFrom(market.markPrice, old.price) : null;
      const oiChange = old ? changeFrom(market.openInterestUsd, old.oi) : null;
      const fundingDeltaBp = old ? (market.fundingHourlyPct - old.funding) * 100 : null;
      const signal = scannerSignal(market, priceChange, oiChange);
      return { ...market, priceChange, oiChange, fundingDeltaBp, signal };
    })
      .filter((row) => row.volume24h >= minVolume)
      .filter((row) => !query || row.symbol.toLowerCase().includes(query.trim().toLowerCase()))
      .filter((row) => !abnormalOnly || row.signal.score >= 35 || row.signal.tone === 'danger')
      .sort((a, b) => b.signal.score - a.signal.score || Math.abs(b.oiChange || 0) - Math.abs(a.oiChange || 0))
      .slice(0, 40);
  }, [markets, baselineMap, query, minVolume, abnormalOnly]);

  return (
    <section className="panel scanner-panel">
      <div className="section-head">
        <div>
          <h2>OI／Funding 異動掃描器</h2>
          <p>每 15 分鐘在你的瀏覽器保存一次市場快照，找出價格尚未大漲但 OI 已增加的市場。</p>
        </div>
        <span className="chip">V1.2 新增</span>
      </div>

      <div className="scanner-status">
        <span className={baseline ? 'positive' : 'warning'}>
          {baseline ? `已可比較近 ${timeframe} 分鐘` : `資料累積中：目前約 ${accumulatedMinutes} 分鐘`}
        </span>
        <span>快照 {snapshots.length} 份｜只存在此瀏覽器，最多保留 48 小時</span>
      </div>

      <div className="scanner-controls">
        <div className="timeframe-tabs">
          {[15, 60, 240].map((minutes) => (
            <button key={minutes} className={timeframe === minutes ? 'active' : ''} onClick={() => setTimeframe(minutes)}>
              {minutes < 60 ? `${minutes}m` : `${minutes / 60}h`}
            </button>
          ))}
        </div>
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜尋幣種" />
        <select value={minVolume} onChange={(event) => setMinVolume(Number(event.target.value))}>
          <option value="0">不限成交量</option>
          <option value="300000">24h量 ≥ 30萬</option>
          <option value="1000000">24h量 ≥ 100萬</option>
          <option value="10000000">24h量 ≥ 1,000萬</option>
        </select>
        <label className="check-control"><input type="checkbox" checked={abnormalOnly} onChange={(event) => setAbnormalOnly(event.target.checked)} />只看異常</label>
        <button className="text-button scanner-clear" onClick={onClear}>清除本機歷史</button>
      </div>

      {!baseline && (
        <div className="scanner-empty">
          已建立第一份快照。保持頁面開啟或稍後再回來，約 15 分鐘後就會開始顯示 OI 與價格變化；1 小時、4 小時欄位會隨時間累積。
        </div>
      )}

      <div className="table-wrap">
        <table className="scanner-table">
          <thead><tr>
            <th>市場</th><th>異常分數</th><th>價格變化</th><th>OI 變化</th><th>目前 OI</th><th>24h 成交量</th><th>Funding／小時</th><th>Funding 變化</th><th>訊號解讀</th>
          </tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.symbol}>
                <td><b>{row.symbol}</b><small className={levelClass(row.change24hPct)}>{pct(row.change24hPct, 1)}／24h</small></td>
                <td><strong className={row.signal.score >= 70 ? 'positive' : row.signal.score >= 45 ? 'warning' : ''}>{row.signal.score}</strong></td>
                <td className={levelClass(row.priceChange)}>{pct(row.priceChange, 2)}</td>
                <td className={levelClass(row.oiChange)}>{pct(row.oiChange, 2)}</td>
                <td>{usd(row.openInterestUsd)}</td>
                <td>{usd(row.volume24h)}</td>
                <td className={Math.abs(row.fundingHourlyPct) >= 0.02 ? 'negative' : row.fundingHourlyPct < 0 ? 'positive' : ''}>{row.fundingHourlyPct.toFixed(4)}%</td>
                <td className={levelClass(row.fundingDeltaBp)}>{row.fundingDeltaBp == null ? '—' : `${row.fundingDeltaBp >= 0 ? '+' : ''}${row.fundingDeltaBp.toFixed(3)} bp`}</td>
                <td><span className={`signal-tag ${row.signal.tone}`}>{row.signal.label}</span></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="9" className="empty-cell">目前沒有符合篩選條件的市場。</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="scanner-note">判讀原則：OI 增加只代表新部位增加，無法單獨確認多空方向；必須搭配價格與 Funding。此功能用來縮小觀察名單，不是自動進場訊號。</p>
    </section>
  );
}


export default function Home() {
  const [days, setDays] = useState(90);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [marketSnapshots, setMarketSnapshots] = useState([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/dashboard?days=${days}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '資料載入失敗');
      setData(result);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 300000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    setMarketSnapshots(readMarketSnapshots());
  }, []);

  useEffect(() => {
    if (!data?.markets?.length) return;
    setMarketSnapshots(saveMarketSnapshot(data.markets));
  }, [data]);

  const clearMarketHistory = () => {
    localStorage.removeItem(MARKET_SNAPSHOT_KEY);
    const fresh = data?.markets?.length ? saveMarketSnapshot(data.markets) : [];
    setMarketSnapshots(fresh);
  };

  return <main>
    <header className="topbar">
      <div className="brand"><div className="logo">H</div><div><h1>Hyperliquid 作戰中心</h1><p>平台營運 × HYPE 強弱 × 個人部位風控</p></div></div>
      <div className="toolbar">
        <select value={days} onChange={(event) => setDays(Number(event.target.value))}>
          <option value="30">近 30 天</option><option value="90">近 90 天</option><option value="180">近 180 天</option><option value="365">近 1 年</option>
        </select>
        <button onClick={load} disabled={loading}>{loading ? '更新中…' : '立即更新'}</button>
      </div>
    </header>

    <div className="container">
      <div className="status-row">
        <span className={`status ${error ? 'bad' : loading ? 'loading' : 'good'}`}>{error ? '資料異常' : loading ? '資料載入中' : '即時資料正常'}</span>
        <span>版本 {data?.version ?? '1.2.0'}｜最後更新：{data ? new Date(data.updatedAt).toLocaleString('zh-TW') : '—'}</span>
      </div>
      {error && <div className="error">{error}<button onClick={load}>重試</button></div>}
      {data && <SourceStatus sources={data.sources} />}

      <section className="metrics">
        <article><span>HYPE 標記價格</span><strong>{usd(data?.hype?.markPrice, false)}</strong><small className={levelClass(data?.hype?.change24hPct)}>{pct(data?.hype?.change24hPct)}／24h</small></article>
        <article><span>HYPE 24h 成交量</span><strong>{usd(data?.hype?.volume24h)}</strong><small className={levelClass(data?.hype?.volumeMomentum7d)}>{pct(data?.hype?.volumeMomentum7d)}／7日均量動能</small></article>
        <article><span>HYPE 未平倉量</span><strong>{usd(data?.hype?.openInterestUsd)}</strong><small>OI／成交量 {data?.hype?.oiVolumeRatio?.toFixed?.(2) ?? '—'}</small></article>
        <article><span>每小時資金費率</span><strong>{data ? `${data.hype.fundingHourlyPct.toFixed(4)}%` : '—'}</strong><small>正值代表多方支付</small></article>
        <article><span>平台 24h 永續成交量</span><strong>{usd(data?.platform?.volume24h)}</strong><small>Hyperliquid 官方即時市場加總</small></article>
        <article><span>平台總未平倉量</span><strong>{usd(data?.platform?.openInterestUsd)}</strong><small>全部永續市場</small></article>
        <article><span>協議 TVL</span><strong>{usd(data?.platform?.tvl)}</strong><small>來源：DefiLlama</small></article>
        <article className="health"><span>營運健康分數</span><strong>{data?.health?.score ?? '—'}<i>/100</i></strong><small>{data?.health?.score >= 75 ? '目前健康' : data?.health?.score >= 50 ? '中性警戒' : '高風險'}</small></article>
      </section>

      <OperationsPanel data={data} />

      <section className="two-col">
        <div className="panel chart-panel">
          <div className="section-head"><div><h2>HYPE 與 BTC 相對走勢</h2><p>起點標準化為 100；用來看 HYPE 是否持續跑贏 BTC。</p></div><span className={`chip ${levelClass(data?.relativeStrength30d)}`}>近30日相差 {data ? `${data.relativeStrength30d.toFixed(1)} 個百分點` : '—'}</span></div>
          <LineChart hype={data?.charts?.hype} btc={data?.charts?.btc} />
        </div>
        <div className="panel signals">
          <div className="section-head"><div><h2>目前訊號</h2><p>透明規則式監測，不是自動買賣建議。</p></div></div>
          {data?.health?.reasons?.map((item, index) => <div className={`signal ${item.level}`} key={index}><div>{item.level === 'good' ? '✓' : item.level === 'warn' ? '△' : '!'}</div><section><b>{item.title}</b><span>{item.detail}</span></section></div>) ?? <div className="skeleton">等待資料…</div>}
        </div>
      </section>

      <PositionPanel price={data?.hype?.markPrice} />

      <MarketScanner markets={data?.markets} snapshots={marketSnapshots} onClear={clearMarketHistory} />

      <footer>資料來源：Hyperliquid 官方 Info API、DefiLlama。網站不連接錢包、不執行交易。健康分數會依可取得的資料重新正規化，避免單一缺值或單一指標過度影響結果。</footer>
    </div>
  </main>;
}
