"use strict";
const {
  TAIWAN_ETF_UNIVERSE,
  extractAdjustedSeries,
  calculateMultiHorizonRs,
  rankTaiwanEtfs,
} = require("../lib/tw-etfs");

async function fetchYahooChart(symbol) {
  let lastError;
  for (const suffix of ["TW", "TWO"]) {
    const ticker = `${symbol}.${suffix}`;
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=6mo&interval=1d&events=div%2Csplits`;
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ARKStrategyLab/1.0)" },
    });
    if (!response.ok) {
      lastError = new Error(`Yahoo HTTP ${response.status}`);
      continue;
    }
    try {
      return { ...extractAdjustedSeries(await response.json()), exchangeSuffix: suffix };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("查無行情");
}

async function mapInBatches(items, batchSize, worker) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const chunkResults = await Promise.all(chunk.map(worker));
    results.push(...chunkResults);
  }
  return results;
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ ok: false, error: "只接受 GET。" });
  }
  try {
    const benchmark = await fetchYahooChart("0050");
    const targets = TAIWAN_ETF_UNIVERSE.filter((item) => item.symbol !== "0050");

    const scanned = await mapInBatches(targets, 15, async (meta) => {
      try {
        const chart = await fetchYahooChart(meta.symbol);
        const rs = calculateMultiHorizonRs(
          chart.series,
          benchmark.series,
          meta.leverage,
        );
        return {
          symbol: meta.symbol,
          name: meta.name,
          category: meta.category,
          leverage: meta.leverage,
          latestPrice: chart.latestPrice,
          latestDate: chart.latestDate,
          ...rs,
        };
      } catch (error) {
        return {
          symbol: meta.symbol,
          name: meta.name,
          category: meta.category,
          leverage: meta.leverage,
          error: String(error?.message || error),
        };
      }
    });

    const available = scanned.filter((item) => Number.isFinite(item.rs20));
    const uptrendAll = available.filter((item) => item.isUptrend);
    const uptrendTop20 = rankTaiwanEtfs(available, { mode: "uptrend", limit: 20 });
    const allTop20 = rankTaiwanEtfs(available, { mode: "all", limit: 20 });
    const allRanked = rankTaiwanEtfs(available, {
      mode: "all",
      limit: available.length,
    });

    const benchLast = benchmark.series.length - 1;
    const benchmarkReturn20D =
      benchLast >= 20
        ? Math.round(
            (benchmark.series[benchLast].value /
              benchmark.series[benchLast - 20].value -
              1) *
              10000,
          ) / 100
        : null;

    res.setHeader("Cache-Control", "s-maxage=1800, stale-while-revalidate=7200");
    return res.status(200).json({
      ok: true,
      source: "Yahoo Finance adjusted close via Vercel",
      asOf: new Date().toISOString(),
      benchmark: {
        symbol: "0050",
        latestDate: benchmark.latestDate,
        latestPrice: benchmark.latestPrice,
        return20D: benchmarkReturn20D,
      },
      scannedCount: targets.length,
      availableCount: available.length,
      uptrendCount: uptrendAll.length,
      uptrendTop20,
      allTop20,
      allRanked,
    });
  } catch (error) {
    return res.status(502).json({
      ok: false,
      error: String(error?.message || error),
    });
  }
};
