"use strict";

const TAIWAN_ETF_UNIVERSE = Object.freeze([
  // 市值型 / 核心大盤
  { symbol: "0050", name: "元大台灣50", category: "市值型", leverage: 1 },
  { symbol: "006208", name: "富邦台50", category: "市值型", leverage: 1 },
  { symbol: "009816", name: "凱基台灣TOP50", category: "市值型", leverage: 1 },
  { symbol: "0057", name: "富邦摩台", category: "市值型", leverage: 1 },
  { symbol: "006203", name: "元大MSCI台灣", category: "市值型", leverage: 1 },
  { symbol: "00690", name: "兆豐藍籌30", category: "市值型", leverage: 1 },
  { symbol: "00692", name: "富邦公司治理", category: "市值型", leverage: 1 },
  { symbol: "00850", name: "元大臺灣ESG永續", category: "市值型", leverage: 1 },
  { symbol: "00894", name: "中信小資高價30", category: "市值型", leverage: 1 },
  { symbol: "00905", name: "FT臺灣Smart", category: "市值型", leverage: 1 },
  { symbol: "00921", name: "兆豐龍頭等權重", category: "市值型", leverage: 1 },
  { symbol: "00922", name: "國泰台灣領袖50", category: "市值型", leverage: 1 },
  { symbol: "00923", name: "群益台ESG低碳50", category: "市值型", leverage: 1 },
  { symbol: "009802", name: "富邦旗艦50", category: "市值型", leverage: 1 },
  { symbol: "00733", name: "富邦臺灣中小", category: "中小型", leverage: 1 },
  // 科技 / 半導體 / AI
  { symbol: "0052", name: "富邦科技", category: "科技", leverage: 1 },
  { symbol: "0053", name: "元大電子", category: "科技", leverage: 1 },
  { symbol: "00881", name: "國泰台灣5G+", category: "科技", leverage: 1 },
  { symbol: "00891", name: "中信關鍵半導體", category: "半導體", leverage: 1 },
  { symbol: "00892", name: "富邦台灣半導體", category: "半導體", leverage: 1 },
  { symbol: "00901", name: "永豐智能車供應鏈", category: "科技", leverage: 1 },
  { symbol: "00904", name: "新光臺灣半導體30", category: "半導體", leverage: 1 },
  { symbol: "00913", name: "兆豐台灣晶圓製造", category: "半導體", leverage: 1 },
  { symbol: "00927", name: "群益半導體收益", category: "半導體", leverage: 1 },
  { symbol: "00935", name: "野村臺灣新科技50", category: "科技", leverage: 1 },
  { symbol: "00943", name: "兆豐電子高息等權", category: "科技", leverage: 1 },
  { symbol: "00947", name: "台新臺灣IC設計", category: "半導體", leverage: 1 },
  { symbol: "00952", name: "凱基台灣AI50", category: "科技", leverage: 1 },
  // 金融 / 工業 / 產業
  { symbol: "0055", name: "元大MSCI金融", category: "金融", leverage: 1 },
  { symbol: "00728", name: "第一金工業30", category: "工業", leverage: 1 },
  { symbol: "00896", name: "中信綠能及電動車", category: "綠能", leverage: 1 },
  { symbol: "00912", name: "中信臺灣智慧50", category: "市值型", leverage: 1 },
  // 主動式台股 / 創新
  { symbol: "00981A", name: "主動統一台股增長", category: "主動式", leverage: 1 },
  { symbol: "00982A", name: "主動群益台灣強棒", category: "主動式", leverage: 1 },
  { symbol: "00988A", name: "主動統一全球創新", category: "主動式", leverage: 1 },
  // 高股息
  { symbol: "0056", name: "元大高股息", category: "高股息", leverage: 1 },
  { symbol: "00701", name: "國泰股利精選30", category: "高股息", leverage: 1 },
  { symbol: "00713", name: "元大台灣高息低波", category: "高股息", leverage: 1 },
  { symbol: "00731", name: "復華富時高息低波", category: "高股息", leverage: 1 },
  { symbol: "00878", name: "國泰永續高股息", category: "高股息", leverage: 1 },
  { symbol: "00900", name: "富邦特選高股息30", category: "高股息", leverage: 1 },
  { symbol: "00907", name: "永豐優息存股", category: "高股息", leverage: 1 },
  { symbol: "00915", name: "凱基優選高股息30", category: "高股息", leverage: 1 },
  { symbol: "00918", name: "大華優利高填息30", category: "高股息", leverage: 1 },
  { symbol: "00919", name: "群益台灣精選高息", category: "高股息", leverage: 1 },
  { symbol: "00929", name: "復華台灣科技優息", category: "高股息", leverage: 1 },
  { symbol: "00930", name: "永豐ESG低碳高息", category: "高股息", leverage: 1 },
  { symbol: "00932", name: "兆豐永續高息等權", category: "高股息", leverage: 1 },
  { symbol: "00934", name: "中信成長高股息", category: "高股息", leverage: 1 },
  { symbol: "00936", name: "台新永續高息中小", category: "高股息", leverage: 1 },
  { symbol: "00938", name: "凱基優選30", category: "高股息", leverage: 1 },
  { symbol: "00939", name: "統一台灣高息動能", category: "高股息", leverage: 1 },
  { symbol: "00940", name: "元大台灣價值高息", category: "高股息", leverage: 1 },
  { symbol: "00944", name: "野村趨勢動能高息", category: "高股息", leverage: 1 },
  { symbol: "00946", name: "群益科技高息成長", category: "高股息", leverage: 1 },
  // 正二槓桿（計算 RS 時會做 2x 槓桿校正）
  { symbol: "00631L", name: "元大台灣50正2", category: "槓桿2x", leverage: 2 },
  { symbol: "00685L", name: "群益臺灣加權正2", category: "槓桿2x", leverage: 2 },
  { symbol: "00675L", name: "富邦臺灣加權正2", category: "槓桿2x", leverage: 2 },
  { symbol: "00663L", name: "國泰臺灣加權正2", category: "槓桿2x", leverage: 2 },
  // 台股掛牌海外主題 / 美日股 ETF
  { symbol: "00830", name: "國泰費城半導體", category: "美股主題", leverage: 1 },
  { symbol: "00757", name: "統一FANG+", category: "美股主題", leverage: 1 },
  { symbol: "00662", name: "富邦NASDAQ", category: "美股主題", leverage: 1 },
  { symbol: "00646", name: "元大S&P500", category: "美股主題", leverage: 1 },
  { symbol: "00886", name: "永豐美國科技", category: "美股主題", leverage: 1 },
  { symbol: "00678", name: "群益那斯達克生技", category: "美股主題", leverage: 1 },
  { symbol: "00875", name: "國泰網路資安", category: "全球主題", leverage: 1 },
  { symbol: "00876", name: "元大全球5G", category: "全球主題", leverage: 1 },
  { symbol: "00861", name: "元大全球未來通訊", category: "全球主題", leverage: 1 },
  { symbol: "00910", name: "第一金太空衛星", category: "全球主題", leverage: 1 },
  { symbol: "00911", name: "兆豐洲際半導體", category: "全球主題", leverage: 1 },
  { symbol: "00920", name: "富邦ESG綠色電力", category: "全球主題", leverage: 1 },
  { symbol: "00926", name: "凱基全球菁英55", category: "全球主題", leverage: 1 },
  { symbol: "00949", name: "復華日本龍頭", category: "日本", leverage: 1 },
  { symbol: "00960", name: "野村全球航運龍頭", category: "全球主題", leverage: 1 },
]);

const round = (value, digits = 2) => {
  const scale = 10 ** digits;
  return Math.round((Number(value) + Number.EPSILON) * scale) / scale;
};

function formatTaipeiDate(date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function extractAdjustedSeries(body) {
  const result = body?.chart?.result?.[0];
  if (!result) throw new Error(body?.chart?.error?.description || "查無歷史行情");
  const timestamps = result.timestamp || [];
  const adj = result.indicators?.adjclose?.[0]?.adjclose || [];
  const closes = result.indicators?.quote?.[0]?.close || [];
  const declaredSplits = Object.entries(result.events?.splits || {})
    .map(([key, event]) => {
      const numerator = Number(event.numerator),
        denominator = Number(event.denominator);
      return {
        timestamp: Number(event.date || key),
        ratio: denominator > 0 ? numerator / denominator : NaN,
      };
    })
    .filter((e) => Number.isFinite(e.timestamp) && Number.isFinite(e.ratio) && e.ratio > 0);

  const inferredSplits = [];
  for (let i = 1; i < timestamps.length; i++) {
    const prev = Number(closes[i - 1]),
      curr = Number(closes[i]),
      elapsed = Number(timestamps[i]) - Number(timestamps[i - 1]);
    if (!(prev > 0) || !(curr > 0) || !(elapsed > 0) || elapsed > 14 * 86400) continue;
    const forward = prev / curr,
      reverse = curr / prev;
    if (forward >= 1.8) {
      const rounded = Math.round(forward);
      if (rounded >= 2 && Math.abs(forward - rounded) / rounded <= 0.18) {
        inferredSplits.push({ timestamp: Number(timestamps[i]), ratio: rounded });
      }
    } else if (reverse >= 1.8) {
      const rounded = Math.round(reverse);
      if (rounded >= 2 && Math.abs(reverse - rounded) / rounded <= 0.18) {
        inferredSplits.push({ timestamp: Number(timestamps[i]), ratio: 1 / rounded });
      }
    }
  }

  const splits = inferredSplits.slice();
  for (const event of declaredSplits) {
    if (!splits.some((inf) => Math.abs(inf.timestamp - event.timestamp) <= 7 * 86400)) {
      splits.push(event);
    }
  }
  const lastTimestamp = Number(timestamps.at(-1) || 0);
  const splitFactorAfter = (ts) =>
    splits
      .filter((e) => e.timestamp > ts && e.timestamp <= lastTimestamp)
      .reduce((factor, e) => factor * e.ratio, 1);
  const hasSplit = splits.some((e) => e.timestamp <= lastTimestamp);

  const points = timestamps
    .map((ts, index) => {
      const rawClose = Number(closes[index]),
        yahooAdj = Number(adj[index]),
        splitAdj = rawClose > 0 ? rawClose / splitFactorAfter(Number(ts)) : NaN;
      return {
        date: formatTaipeiDate(new Date(Number(ts) * 1000)),
        value: hasSplit ? splitAdj : yahooAdj > 0 ? yahooAdj : rawClose,
        rawClose,
      };
    })
    .filter((p) => Number.isFinite(p.value) && p.value > 0);

  if (points.length < 2) throw new Error("歷史資料不足");
  const latest = points.at(-1);
  return {
    latestDate: latest.date,
    latestPrice: round(latest.rawClose > 0 ? latest.rawClose : latest.value, 2),
    series: points.map(({ date, value }) => ({ date, value })),
  };
}

function calculateMultiHorizonRs(etfSeries = [], benchmarkSeries = [], leverage = 1) {
  const benchMap = new Map((benchmarkSeries || []).map((p) => [p.date, Number(p.value)]));
  const aligned = (etfSeries || [])
    .map((p) => ({
      date: p.date,
      etf: Number(p.value),
      bench: benchMap.get(p.date),
    }))
    .filter((p) => p.etf > 0 && p.bench > 0);

  if (aligned.length < 21) {
    return {
      rs20: null,
      rs40: null,
      rs60: null,
      rs20Change5D: null,
      rsSlope: null,
      return20D: null,
      return60D: null,
      isUptrend: false,
      alignedDays: aligned.length,
    };
  }

  const multiple = Math.max(1, Number(leverage) || 1);
  const etfIdx = [100];
  const benchIdx = [100];
  for (let i = 1; i < aligned.length; i++) {
    const etfDaily = (aligned[i].etf / aligned[i - 1].etf - 1) / multiple;
    const benchDaily = aligned[i].bench / aligned[i - 1].bench - 1;
    etfIdx[i] = etfIdx[i - 1] * Math.max(0.0001, 1 + etfDaily);
    benchIdx[i] = benchIdx[i - 1] * Math.max(0.0001, 1 + benchDaily);
  }

  const last = aligned.length - 1;
  const rsAt = (endIdx, window) => {
    if (endIdx < window) return null;
    const etfRatio = etfIdx[endIdx] / etfIdx[endIdx - window];
    const benchRatio = benchIdx[endIdx] / benchIdx[endIdx - window];
    return round((etfRatio / benchRatio) * 100, 2);
  };
  const retAt = (endIdx, window) => {
    if (endIdx < window) return null;
    return round((aligned[endIdx].etf / aligned[endIdx - window].etf - 1) * 100, 2);
  };

  const rs20 = rsAt(last, 20);
  const rs40 = rsAt(last, 40);
  const rs60 = rsAt(last, 60);
  const rs20Prev5 = rsAt(last - 5, 20);
  const rs20Change5D =
    rs20 !== null && rs20Prev5 !== null ? round(rs20 - rs20Prev5, 2) : null;
  const rsSlope = rs20 !== null && rs60 !== null ? round(rs20 - rs60, 2) : null;
  const return20D = retAt(last, 20);
  const return60D = retAt(last, 60);
  const isUptrend = Boolean(
    rs20 !== null &&
      rs40 !== null &&
      rs60 !== null &&
      rs20 > 100 &&
      rs20 > rs40 &&
      rs40 > rs60,
  );

  return {
    rs20,
    rs40,
    rs60,
    rs20Change5D,
    rsSlope,
    return20D,
    return60D,
    isUptrend,
    alignedDays: aligned.length,
  };
}

function rankTaiwanEtfs(items = [], { mode = "uptrend", limit = 20 } = {}) {
  const valid = (items || []).filter(
    (item) => item && item.symbol !== "0050" && Number.isFinite(item.rs20),
  );
  const filtered =
    mode === "uptrend" ? valid.filter((item) => item.isUptrend) : valid;
  return filtered
    .slice()
    .sort(
      (a, b) =>
        (b.rs20 ?? -Infinity) - (a.rs20 ?? -Infinity) ||
        (b.rsSlope ?? -Infinity) - (a.rsSlope ?? -Infinity),
    )
    .slice(0, limit);
}

module.exports = {
  TAIWAN_ETF_UNIVERSE,
  extractAdjustedSeries,
  calculateMultiHorizonRs,
  rankTaiwanEtfs,
};
