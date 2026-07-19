'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const DEFAULT_POSITION = {
  gridCapital: 3500,
  gridLower: 22,
  gridUpper: 80,
  leverage: 2,
  liquidation: 22.28,
  spotCoins: 3,
  spotAverage: 60,
  reserve: 1000
};

function usd(value, compact = true) {
  if (!Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('zh-TW', {
    style: 'currency', currency: 'USD', notation: compact && Math.abs(value) >= 100000 ? 'compact' : 'standard',
    maximumFractionDigits: Math.abs(value) >= 100000 ? 2 : 2
  }).format(value);
}

function number(value) {
  if (!Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('zh-TW', { notation: Math.abs(value) >= 100000 ? 'compact' : 'standard', maximumFractionDigits: 2 }).format(value);
}

function pct(value) {
  if (!Number.isFinite(Number(value))) return '—';
  return `${value >= 0 ? '+' : ''}${Number(value).toFixed(2)}%`;
}

function levelClass(value) {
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
      ctx.beginPath(); ctx.moveTo(pad, yy); ctx.lineTo(width - pad, yy); ctx.stroke();
    }
    const draw = (data, color) => {
      ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.beginPath();
      data.forEach((item, index) => index ? ctx.lineTo(x(index, data.length), y(item.value)) : ctx.moveTo(x(index, data.length), y(item.value)));
      ctx.stroke();
    };
    draw(h, '#54f5bd'); draw(b, '#7fa9ff');
    ctx.font = '12px system-ui'; ctx.fillStyle = '#8dafaa';
    ctx.fillText(max.toFixed(1), 4, pad + 3); ctx.fillText(min.toFixed(1), 4, height - pad + 3);
    ctx.fillStyle = '#54f5bd'; ctx.fillRect(width - 150, 18, 15, 3); ctx.fillStyle = '#e9fff8'; ctx.fillText('HYPE', width - 130, 23);
    ctx.fillStyle = '#7fa9ff'; ctx.fillRect(width - 78, 18, 15, 3); ctx.fillStyle = '#e9fff8'; ctx.fillText('BTC', width - 58, 23);
  }, [hype, btc]);
  return <canvas ref={canvasRef} className="chart" />;
}

function PositionPanel({ price }) {
  const [position, setPosition] = useState(DEFAULT_POSITION);
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('hl-position') || 'null');
      if (stored) setPosition({ ...DEFAULT_POSITION, ...stored });
    } catch {}
  }, []);
  const update = (key, value) => {
    const next = { ...position, [key]: Number(value) };
    setPosition(next);
    localStorage.setItem('hl-position', JSON.stringify(next));
  };
  const risk = useMemo(() => {
    if (!price) return null;
    const toUpper = (position.gridUpper / price - 1) * 100;
    const toLiquidation = (1 - position.liquidation / price) * 100;
    const spotValue = position.spotCoins * price;
    const spotPnl = position.spotCoins * (price - position.spotAverage);
    return { toUpper, toLiquidation, spotValue, spotPnl };
  }, [position, price]);
  return (
    <section className="panel position-panel">
      <div className="section-head"><div><h2>我的部位</h2><p>資料只存在你的瀏覽器，不會上傳。</p></div><span className="chip">可編輯</span></div>
      <div className="position-grid">
        {[
          ['gridCapital', 'U 本位網格本金', 'USDT'], ['gridLower', '網格下限', 'USD'], ['gridUpper', '網格上限', 'USD'],
          ['leverage', '槓桿', 'x'], ['liquidation', '強平價', 'USD'], ['spotCoins', '現貨數量', 'HYPE'],
          ['spotAverage', '現貨均價', 'USD'], ['reserve', '預備金', 'USDT']
        ].map(([key, label, unit]) => <label key={key}>{label}<div className="input-wrap"><input type="number" step="any" value={position[key]} onChange={(e) => update(key, e.target.value)} /><span>{unit}</span></div></label>)}
      </div>
      {risk && <div className="risk-grid">
        <div><span>距網格上限</span><strong className={risk.toUpper < 8 ? 'warning' : ''}>{pct(risk.toUpper)}</strong></div>
        <div><span>距強平價</span><strong className={risk.toLiquidation < 45 ? 'negative' : 'positive'}>{risk.toLiquidation.toFixed(1)}%</strong></div>
        <div><span>現貨市值</span><strong>{usd(risk.spotValue, false)}</strong></div>
        <div><span>現貨損益</span><strong className={levelClass(risk.spotPnl)}>{usd(risk.spotPnl, false)}</strong></div>
      </div>}
      <div className="scenario-table">
        <div className="scenario-title">價格情境</div>
        {[55, 50, 45, 40, 30, 22].map((target) => {
          const distance = price ? (target / price - 1) * 100 : 0;
          const label = target <= position.liquidation * 1.08 ? '強平警戒' : target <= 40 ? '極端回撤' : target <= 50 ? '分批評估' : '一般回調';
          return <div className="scenario" key={target}><b>${target}</b><span>{pct(distance)}</span><em className={label === '強平警戒' ? 'negative' : label === '極端回撤' ? 'warning' : ''}>{label}</em></div>;
        })}
      </div>
    </section>
  );
}

export default function Home() {
  const [days, setDays] = useState(90);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await fetch(`/api/dashboard?days=${days}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '資料載入失敗');
      setData(result);
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, [days]);

  useEffect(() => { load(); const timer = setInterval(load, 300000); return () => clearInterval(timer); }, [load]);

  return <main>
    <header className="topbar">
      <div className="brand"><div className="logo">H</div><div><h1>Hyperliquid 作戰中心</h1><p>平台營運 × HYPE 強弱 × 個人部位風控</p></div></div>
      <div className="toolbar"><select value={days} onChange={(e) => setDays(Number(e.target.value))}><option value="30">近 30 天</option><option value="90">近 90 天</option><option value="180">近 180 天</option><option value="365">近 1 年</option></select><button onClick={load} disabled={loading}>{loading ? '更新中…' : '立即更新'}</button></div>
    </header>

    <div className="container">
      <div className="status-row"><span className={`status ${error ? 'bad' : loading ? 'loading' : 'good'}`}>{error ? '資料異常' : loading ? '資料載入中' : '即時資料正常'}</span><span>最後更新：{data ? new Date(data.updatedAt).toLocaleString('zh-TW') : '—'}</span></div>
      {error && <div className="error">{error}<button onClick={load}>重試</button></div>}

      <section className="metrics">
        <article><span>HYPE 標記價格</span><strong>{usd(data?.hype?.markPrice, false)}</strong><small className={levelClass(data?.hype?.change24hPct)}>{pct(data?.hype?.change24hPct)}／24h</small></article>
        <article><span>HYPE 24h 成交量</span><strong>{usd(data?.hype?.volume24h)}</strong><small className={levelClass(data?.hype?.volumeMomentum7d)}>{pct(data?.hype?.volumeMomentum7d)}／7日均量動能</small></article>
        <article><span>HYPE 未平倉量</span><strong>{usd(data?.hype?.openInterestUsd)}</strong><small>OI／成交量 {data?.hype?.oiVolumeRatio?.toFixed?.(2) ?? '—'}</small></article>
        <article><span>每小時資金費率</span><strong>{data ? `${data.hype.fundingHourlyPct.toFixed(4)}%` : '—'}</strong><small>正值代表多方支付</small></article>
        <article><span>平台 24h 永續成交量</span><strong>{usd(data?.platform?.volume24h)}</strong><small>Hyperliquid 全市場加總</small></article>
        <article><span>平台總未平倉量</span><strong>{usd(data?.platform?.openInterestUsd)}</strong><small>全部永續市場</small></article>
        <article><span>協議 TVL</span><strong>{usd(data?.platform?.tvl)}</strong><small>來源：DefiLlama</small></article>
        <article className="health"><span>營運健康分數</span><strong>{data?.health?.score ?? '—'}<i>/100</i></strong><small>{data?.health?.score >= 75 ? '目前健康' : data?.health?.score >= 50 ? '中性警戒' : '高風險'}</small></article>
      </section>

      <section className="two-col">
        <div className="panel chart-panel"><div className="section-head"><div><h2>HYPE 與 BTC 相對走勢</h2><p>起點標準化為 100；用來看 HYPE 是否持續跑贏 BTC。</p></div><span className={`chip ${levelClass(data?.relativeStrength30d)}`}>30日相對強弱 {pct(data?.relativeStrength30d)}</span></div><LineChart hype={data?.charts?.hype} btc={data?.charts?.btc} /></div>
        <div className="panel signals"><div className="section-head"><div><h2>目前訊號</h2><p>僅供監測，不是自動買賣建議。</p></div></div>{data?.health?.reasons?.map((item, index) => <div className={`signal ${item.level}`} key={index}><div>{item.level === 'good' ? '✓' : item.level === 'warn' ? '△' : '!'}</div><section><b>{item.title}</b><span>{item.detail}</span></section></div>) ?? <div className="skeleton">等待資料…</div>}</div>
      </section>

      <PositionPanel price={data?.hype?.markPrice} />

      <section className="panel"><div className="section-head"><div><h2>主要永續市場</h2><p>依 24 小時名目成交量排序。</p></div><span className="chip">即時</span></div><div className="table-wrap"><table><thead><tr><th>市場</th><th>標記價格</th><th>24h 成交量</th><th>未平倉量</th><th>資金費率／小時</th></tr></thead><tbody>{data?.topMarkets?.map((m) => <tr key={m.symbol}><td><b>{m.symbol}</b></td><td>{usd(m.markPrice, false)}</td><td>{usd(m.volume24h)}</td><td>{usd(m.openInterestUsd)}</td><td className={m.fundingHourlyPct > 0.01 ? 'warning' : m.fundingHourlyPct < 0 ? 'positive' : ''}>{m.fundingHourlyPct.toFixed(4)}%</td></tr>)}</tbody></table></div></section>

      <footer>資料來源：Hyperliquid 官方 Info API、DefiLlama。網站不連接錢包、不執行交易。健康分數是透明規則式監測，不能保證投資結果。</footer>
    </div>
  </main>;
}
