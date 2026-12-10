"use strict";

(function strategyEngineFactory(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ARKStrategyEngine = api;
})(typeof window !== "undefined" ? window : globalThis, function createEngine() {
  const clamp = (value, minimum, maximum) =>
    Math.max(minimum, Math.min(maximum, value));
  const finite = (value) =>
    value !== "" && value !== null && value !== undefined && Number.isFinite(Number(value))
      ? Number(value)
      : null;
  const round = (value, digits = 4) => {
    const scale = 10 ** digits;
    return Math.round((Number(value) + Number.EPSILON) * scale) / scale;
  };

  const MODES = Object.freeze({
    EXTREME_BUY: "EXTREME_BUY",
    GENERAL_BUY: "GENERAL_BUY",
    ACCELERATED_SELL: "ACCELERATED_SELL",
    GENERAL_SELL: "GENERAL_SELL",
    HOLD: "HOLD",
  });

  const DEFAULT_RULE = Object.freeze({
    buyThreshold: 82,
    extremeBuyThreshold: 88,
    sellThreshold: 68,
    targetSymbol: "00685L",
    stepAmount: 40000,
    extremeStepAmount: 30000,
    recommendedGapDays: 3,
    targetCashPct: 15,
    normalCashFloorPct: 10,
    extremeCashFloorPct: 5,
  });

  const DEFAULT_DCA = Object.freeze({
    monthlyTotal: 20000,
    coreSymbol: "009816",
    coreAmount: 10000,
    satelliteSymbol: "00685L",
    satelliteAmount: 10000,
    cashReserveThreshold: 274000,
    cashFloorPct: 10,
    leveragedTargetPct: 30,
    sellThreshold: 68,
  });

  const DEFAULT_BUCKETS = Object.freeze([
    { key: "marketCapEtf", label: "市值型 ETF", targetPct: 45, exposureMultiplier: 1, symbols: ["2383", "0050", "006208", "0052", "0053", "009816"] },
    { key: "leveraged2x", label: "市值正二", targetPct: 30, exposureMultiplier: 2, symbols: ["00631L", "00685L"] },
    { key: "cash", label: "預備現金", targetPct: 15, exposureMultiplier: 0, symbols: [] },
    { key: "usEquity", label: "美股", targetPct: 5, exposureMultiplier: 1, symbols: ["00830"] },
    { key: "singleStock", label: "個股波段", targetPct: 5, exposureMultiplier: 1, symbols: [] },
    { key: "legacyEtf", label: "待清舊 ETF", targetPct: 0, exposureMultiplier: 1, hideWhenZero: true, symbols: ["00876", "00911", "00988A", "00910", "00913"] },
  ]);

  function normalizeRows(history) {
    return (history || [])
      .map((row, index) => ({
        ...row,
        _index: index,
        arkAllocation: finite(row?.arkAllocation ?? row?.A),
        taiwanIndex: finite(row?.taiwanIndex ?? row?.indexClose),
      }))
      .filter((row) => row.arkAllocation !== null);
  }

  function marketBreaksPriorLow(history, lookback) {
    const rows = (history || [])
        .map((row) => ({ taiwanIndex: finite(row?.taiwanIndex ?? row?.indexClose) }))
        .filter((row) => row.taiwanIndex > 0),
      current = rows.at(-1),
      prior = rows.slice(-(lookback + 1), -1);
    return Boolean(
      current?.taiwanIndex > 0 &&
        prior.length === lookback &&
        current.taiwanIndex < Math.min(...prior.map((row) => row.taiwanIndex)),
    );
  }

  function arkChange(history, sessions) {
    const rows = normalizeRows(history),
      current = rows.at(-1),
      prior = rows.at(-(sessions + 1));
    return current && prior ? current.arkAllocation - prior.arkAllocation : null;
  }

  function hasThreeConsecutiveArkDeclines(history) {
    const rows = normalizeRows(history);
    if (rows.length < 4) return false;
    const tail = rows.slice(-4);
    return tail.slice(1).every((row, index) => row.arkAllocation < tail[index].arkAllocation);
  }

  function sellCooldownStatus() {
    return { blocked: false, remaining: 0, earlyRelease: false, cooldownDays: 0, elapsed: 0 };
  }

  function countWeekdaysBetween(startDateStr, endDateStr) {
    const start = new Date(`${String(startDateStr || "").slice(0, 10)}T00:00:00Z`),
      end = new Date(`${String(endDateStr || "").slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
    if (end <= start) return 0;
    let count = 0;
    const cursor = new Date(start.getTime());
    while (cursor < end) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      const day = cursor.getUTCDay();
      if (day !== 0 && day !== 6) count += 1;
    }
    return count;
  }

  function classifySymbolToBucket(symbol, metadata = {}) {
    const code = String(symbol || "").trim().toUpperCase();
    if (!code) return "singleStock";
    if (["2383", "0050", "006208", "0052", "0053", "009816"].includes(code)) return "marketCapEtf";
    if (["00631L", "00685L"].includes(code)) return "leveraged2x";
    if (["00876", "00911", "00988A", "00910", "00913"].includes(code)) return "legacyEtf";
    if (code === "00830" || metadata.marketRegion === "US" || /^[A-Z]{1,5}$/.test(code)) return "usEquity";
    return "singleStock";
  }

  function evaluatePortfolioBuckets(input = {}, bucketDefs = DEFAULT_BUCKETS) {
    const amounts = {
      marketCapEtf: Math.max(0, finite(input.marketCapEtf) ?? 0),
      leveraged2x: Math.max(0, finite(input.leveraged2x) ?? 0),
      cash: Math.max(0, finite(input.cash) ?? 0),
      usEquity: Math.max(0, finite(input.usEquity) ?? 0),
      singleStock: Math.max(0, finite(input.singleStock) ?? 0),
      legacyEtf: Math.max(0, finite(input.legacyEtf) ?? 0),
    };
    const sumAmounts = Object.values(amounts).reduce((acc, value) => acc + value, 0);
    const totalAssets = sumAmounts > 0 ? sumAmounts : Math.max(0, finite(input.totalAssets) ?? 0);
    const buckets = bucketDefs
      .filter((bucket) => !(bucket.hideWhenZero && !(amounts[bucket.key] > 0)))
      .map((bucket) => {
        const amount = amounts[bucket.key] ?? 0;
        const actualPct = totalAssets > 0 ? round((amount / totalAssets) * 100, 2) : 0;
        const targetAmount = round((totalAssets * bucket.targetPct) / 100, 0);
        const diffPct = round(actualPct - bucket.targetPct, 2);
        const diffAmount = round(amount - targetAmount, 0);
        const status = Math.abs(diffPct) <= 2 ? "ON_TARGET" : diffPct > 0 ? "OVERWEIGHT" : "UNDERWEIGHT";
        return {
          ...bucket,
          amount: round(amount, 0),
          actualPct,
          targetAmount,
          diffPct,
          diffAmount,
          status,
        };
      });
    const equityAmount = totalAssets - amounts.cash;
    const equityPct = totalAssets > 0 ? round((equityAmount / totalAssets) * 100, 2) : 0;
    const cashPct = totalAssets > 0 ? round((amounts.cash / totalAssets) * 100, 2) : 0;
    const effectiveExposure = round(
      buckets.reduce((sum, b) => sum + (b.actualPct * (b.exposureMultiplier ?? 1)) / 100, 0),
      2,
    );
    return {
      totalAssets: round(totalAssets, 0),
      equityAmount: round(equityAmount, 0),
      equityPct,
      cashAmount: round(amounts.cash, 0),
      cashPct,
      effectiveExposure,
      buckets,
    };
  }

  function evaluatePortfolioWeights(weights = {}, bucketDefs = DEFAULT_BUCKETS) {
    const raw = {
      marketCapEtf: Math.max(0, finite(weights.marketCapEtf) ?? 0),
      leveraged2x: Math.max(0, finite(weights.leveraged2x) ?? 0),
      cash: Math.max(0, finite(weights.cash) ?? 0),
      usEquity: Math.max(0, finite(weights.usEquity) ?? 0),
      singleStock: Math.max(0, finite(weights.singleStock) ?? 0),
      legacyEtf: Math.max(0, finite(weights.legacyEtf) ?? 0),
    };
    const sum = Object.values(raw).reduce((acc, value) => acc + value, 0);
    const scale = sum > 0 ? 100 / sum : 0;
    const buckets = bucketDefs
      .filter((bucket) => !(bucket.hideWhenZero && !(raw[bucket.key] > 0)))
      .map((bucket) => {
        const actualPct = sum > 0 ? round(raw[bucket.key] * scale, 1) : 0;
        const diffPct = round(actualPct - bucket.targetPct, 1);
        const status = Math.abs(diffPct) <= 2 ? "ON_TARGET" : diffPct > 0 ? "OVERWEIGHT" : "UNDERWEIGHT";
        return {
          ...bucket,
          actualPct,
          diffPct,
          status,
        };
      });
    const cashPct = buckets.find((b) => b.key === "cash")?.actualPct ?? 0;
    const leveraged2xPct = buckets.find((b) => b.key === "leveraged2x")?.actualPct ?? 0;
    const equityPct = sum > 0 ? round(100 - cashPct, 1) : 0;
    const effectiveExposure = round(
      buckets.reduce((acc, b) => acc + (b.actualPct * (b.exposureMultiplier ?? 1)) / 100, 0),
      2,
    );
    return {
      totalPct: round(sum, 1),
      cashPct,
      leveraged2xPct,
      equityPct,
      effectiveExposure,
      buckets,
    };
  }

  function evaluateStrategy(input = {}, state = {}) {
    const A = finite(input.A ?? input.arkTarget ?? input.todayArk),
      W = finite(input.W ?? input.actualAllocation),
      cash = finite(input.cash ?? input.cashPool),
      totalAssets = finite(input.totalAssets),
      directCashPct = finite(input.cashPct),
      holding00685LValue = finite(input.holding00685LValue),
      price00685L = finite(input.price00685L),
      stepAmount = Math.max(1000, finite(input.stepAmount) ?? DEFAULT_RULE.stepAmount),
      extremeStepAmount = Math.max(
        1000,
        finite(input.extremeStepAmount) ?? DEFAULT_RULE.extremeStepAmount,
      ),
      recommendedGapDays = Math.max(
        0,
        finite(input.recommendedGapDays) ?? DEFAULT_RULE.recommendedGapDays,
      ),
      buyThreshold = finite(input.buyThreshold) ?? DEFAULT_RULE.buyThreshold,
      extremeBuyThreshold = finite(input.extremeBuyThreshold) ?? DEFAULT_RULE.extremeBuyThreshold,
      sellThreshold = finite(input.sellThreshold) ?? DEFAULT_RULE.sellThreshold,
      normalCashFloorPct = finite(input.normalCashFloorPct) ?? DEFAULT_RULE.normalCashFloorPct,
      extremeCashFloorPct = finite(input.extremeCashFloorPct) ?? DEFAULT_RULE.extremeCashFloorPct,
      targetSymbol = String(input.targetSymbol || DEFAULT_RULE.targetSymbol),
      todayDate = input.todayDate || null,
      history = normalizeRows(input.history || []);

    const cashPct =
      totalAssets > 0 && cash !== null
        ? round((cash / totalAssets) * 100, 2)
        : directCashPct;
    const delta1 = arkChange(history, 1),
      delta3 = arkChange(history, 3),
      delta5 = arkChange(history, 5),
      lastExecution = state?.lastExecution || null,
      daysSinceLastExecution =
        lastExecution?.date && todayDate
          ? countWeekdaysBetween(lastExecution.date, todayDate)
          : null,
      cadenceWarning =
        daysSinceLastExecution !== null && daysSinceLastExecution < recommendedGapDays
          ? `距上次執行（${lastExecution.date}）僅過 ${daysSinceLastExecution} 個交易日，原則建議間隔 ≥ ${recommendedGapDays} 個交易日（系統不強制鎖死）`
          : null;

    if (A === null) {
      return {
        action: "HOLD",
        mode: MODES.HOLD,
        symbol: targetSymbol,
        suggestedAmount: 0,
        estimatedShares: null,
        cashFloorPct: normalCashFloorPct,
        cashPct,
        deployableCash: null,
        adjustmentPoints: 0,
        targetAllocation: W ?? 0,
        signalTarget: W ?? 0,
        reasons: ["尚未輸入今日方舟風控水位"],
        lastExecution,
        daysSinceLastExecution,
        cadenceWarning,
        metrics: { A, W, cash, totalAssets, cashPct, delta1, delta3, delta5 },
      };
    }

    const toShares = (amount) =>
      price00685L !== null && price00685L > 0 && amount > 0
        ? Math.floor(amount / price00685L)
        : null;
    const toPoints = (amount) =>
      totalAssets > 0 && amount > 0
        ? round((amount / totalAssets) * 100, 2)
        : amount > 0
          ? 2
          : 0;

    // 1. Extreme Panic Buy: A >= 88% -> unlock cash floor down to 5%, step = 30,000
    if (A >= extremeBuyThreshold) {
      const cashFloorAmount = totalAssets > 0 ? round((totalAssets * extremeCashFloorPct) / 100, 0) : 0;
      const deployableCash =
        totalAssets > 0 && cash !== null ? Math.max(0, round(cash - cashFloorAmount, 0)) : null;
      const cashBlockedByPct =
        deployableCash === null && cashPct !== null && cashPct <= extremeCashFloorPct;
      const suggestedAmount = cashBlockedByPct
        ? 0
        : deployableCash !== null
          ? Math.min(extremeStepAmount, deployableCash)
          : extremeStepAmount;

      if (suggestedAmount <= 0) {
        return {
          action: "HOLD",
          mode: MODES.HOLD,
          symbol: targetSymbol,
          suggestedAmount: 0,
          estimatedShares: 0,
          cashFloorPct: extremeCashFloorPct,
          cashPct,
          deployableCash: 0,
          adjustmentPoints: 0,
          targetAllocation: round(W ?? 0, 2),
          signalTarget: round(W ?? 0, 2),
          reasons: [
            `方舟水位 ${A.toFixed(1)}% ≥ ${extremeBuyThreshold}%（極端恐慌解鎖區）`,
            `目前預備現金比例 ${cashPct !== null ? `${cashPct.toFixed(1)}%` : "0%"}，已達最低保留底線 ${extremeCashFloorPct}%，死守底線不破`,
          ],
          lastExecution,
          daysSinceLastExecution,
          cadenceWarning,
          metrics: { A, W, cash, totalAssets, cashPct, cashFloorAmount, deployableCash, delta1, delta3, delta5 },
        };
      }

      const adjustmentPoints = toPoints(suggestedAmount);
      const nextTarget = W !== null ? round(clamp(W + adjustmentPoints, 0, 100), 2) : 0;
      return {
        action: "BUY",
        mode: MODES.EXTREME_BUY,
        symbol: targetSymbol,
        suggestedAmount: round(suggestedAmount, 0),
        estimatedShares: toShares(suggestedAmount),
        cashFloorPct: extremeCashFloorPct,
        cashPct,
        deployableCash,
        adjustmentPoints,
        targetAllocation: nextTarget,
        signalTarget: nextTarget,
        reasons: [
          `方舟水位 ${A.toFixed(1)}% ≥ ${extremeBuyThreshold}%，解鎖第二層現金（底線由 10% 下探至 ${extremeCashFloorPct}%）`,
          `深水區改為單步 NT$${Math.round(suggestedAmount).toLocaleString("zh-TW")} 分批買進 ${targetSymbol}（細拆攤平、死守 ${extremeCashFloorPct}% 底線）`,
          cashPct !== null
            ? `目前現金比例 ${cashPct.toFixed(1)}%，高於解鎖底線 ${extremeCashFloorPct}%（尚有 ${(cashPct - extremeCashFloorPct).toFixed(1)}% 現金緩衝）`
            : `單步預設 NT$${Math.round(extremeStepAmount).toLocaleString("zh-TW")}，最低死守 ${extremeCashFloorPct}% 現金底線`,
          ...(cadenceWarning ? [cadenceWarning] : []),
        ],
        lastExecution,
        daysSinceLastExecution,
        cadenceWarning,
        metrics: { A, W, cash, totalAssets, cashPct, cashFloorAmount, deployableCash, delta1, delta3, delta5 },
      };
    }

    // 2. Panic Buy: 82% <= A < 88% -> retain at least 10% cash floor, step = 40,000
    if (A >= buyThreshold) {
      const cashFloorAmount = totalAssets > 0 ? round((totalAssets * normalCashFloorPct) / 100, 0) : 0;
      const deployableCash =
        totalAssets > 0 && cash !== null ? Math.max(0, round(cash - cashFloorAmount, 0)) : null;
      const cashBlockedByPct =
        deployableCash === null && cashPct !== null && cashPct <= normalCashFloorPct;
      const suggestedAmount = cashBlockedByPct
        ? 0
        : deployableCash !== null
          ? Math.min(stepAmount, deployableCash)
          : stepAmount;

      if (suggestedAmount <= 0) {
        return {
          action: "HOLD",
          mode: MODES.HOLD,
          symbol: targetSymbol,
          suggestedAmount: 0,
          estimatedShares: 0,
          cashFloorPct: normalCashFloorPct,
          cashPct,
          deployableCash: 0,
          adjustmentPoints: 0,
          targetAllocation: round(W ?? 0, 2),
          signalTarget: round(W ?? 0, 2),
          reasons: [
            `方舟水位 ${A.toFixed(1)}% ≥ ${buyThreshold}%（第一層恐慌買進區）`,
            `目前預備現金比例 ${cashPct !== null ? `${cashPct.toFixed(1)}%` : "0%"}，已達第一層防線 ${normalCashFloorPct}%；需待水位衝破 ${extremeBuyThreshold}% 才解鎖第二層（單步 3 萬至 ${extremeCashFloorPct}%）`,
          ],
          lastExecution,
          daysSinceLastExecution,
          cadenceWarning,
          metrics: { A, W, cash, totalAssets, cashPct, cashFloorAmount, deployableCash, delta1, delta3, delta5 },
        };
      }

      const adjustmentPoints = toPoints(suggestedAmount);
      const nextTarget = W !== null ? round(clamp(W + adjustmentPoints, 0, 100), 2) : 0;
      return {
        action: "BUY",
        mode: MODES.GENERAL_BUY,
        symbol: targetSymbol,
        suggestedAmount: round(suggestedAmount, 0),
        estimatedShares: toShares(suggestedAmount),
        cashFloorPct: normalCashFloorPct,
        cashPct,
        deployableCash,
        adjustmentPoints,
        targetAllocation: nextTarget,
        signalTarget: nextTarget,
        reasons: [
          `方舟水位 ${A.toFixed(1)}% ≥ ${buyThreshold}%，市場進入第一層恐慌買進區`,
          `分批動用預備現金買進 ${targetSymbol}（單步 NT$${Math.round(suggestedAmount).toLocaleString("zh-TW")}，保留至少 ${normalCashFloorPct}% 現金）`,
          cashPct !== null
            ? `目前現金比例 ${cashPct.toFixed(1)}%，高於第一層底線 ${normalCashFloorPct}%（衝破 ${extremeBuyThreshold}% 將再解鎖至 ${extremeCashFloorPct}% 並改單步 3 萬）`
            : `單步預設 NT$${Math.round(stepAmount).toLocaleString("zh-TW")}，請保留至少 ${normalCashFloorPct}% 現金`,
          ...(cadenceWarning ? [cadenceWarning] : []),
        ],
        lastExecution,
        daysSinceLastExecution,
        cadenceWarning,
        metrics: { A, W, cash, totalAssets, cashPct, cashFloorAmount, deployableCash, delta1, delta3, delta5 },
      };
    }

    // 3. Overheated Sell: A <= 68% -> trim 00685L in ~40k steps back to cash pool
    if (A <= sellThreshold) {
      const maxSellable = holding00685LValue !== null ? Math.max(0, holding00685LValue) : null;
      const suggestedAmount =
        maxSellable !== null ? Math.min(stepAmount, round(maxSellable, 0)) : stepAmount;

      if (maxSellable !== null && suggestedAmount <= 0) {
        return {
          action: "HOLD",
          mode: MODES.HOLD,
          symbol: targetSymbol,
          suggestedAmount: 0,
          estimatedShares: 0,
          cashFloorPct: DEFAULT_RULE.targetCashPct,
          cashPct,
          deployableCash: null,
          adjustmentPoints: 0,
          targetAllocation: round(W ?? 0, 2),
          signalTarget: round(W ?? 0, 2),
          reasons: [
            `方舟水位 ${A.toFixed(1)}% ≤ ${sellThreshold}%（過熱調節區）`,
            `目前無可減碼的 ${targetSymbol} 部位`,
          ],
          lastExecution,
          daysSinceLastExecution,
          cadenceWarning,
          metrics: { A, W, cash, totalAssets, cashPct, maxSellable, delta1, delta3, delta5 },
        };
      }

      const adjustmentPoints = toPoints(suggestedAmount);
      const nextTarget = W !== null ? round(clamp(W - adjustmentPoints, 0, 100), 2) : 0;
      return {
        action: "SELL",
        mode: MODES.GENERAL_SELL,
        symbol: targetSymbol,
        suggestedAmount: round(suggestedAmount, 0),
        estimatedShares: toShares(suggestedAmount),
        cashFloorPct: DEFAULT_RULE.targetCashPct,
        cashPct,
        deployableCash: null,
        adjustmentPoints,
        targetAllocation: nextTarget,
        signalTarget: nextTarget,
        reasons: [
          `方舟水位 ${A.toFixed(1)}% ≤ ${sellThreshold}%，市場進入過熱區`,
          `分批減碼 ${targetSymbol} 獲利了結（單步約 NT$${Math.round(suggestedAmount).toLocaleString("zh-TW")}），回收資金存回主現金池墊高防禦緩衝`,
          ...(cadenceWarning ? [cadenceWarning] : []),
        ],
        lastExecution,
        daysSinceLastExecution,
        cadenceWarning,
        metrics: { A, W, cash, totalAssets, cashPct, maxSellable, delta1, delta3, delta5 },
      };
    }

    // 4. Neutral Zone: 68% < A < 82% -> Do nothing
    return {
      action: "HOLD",
      mode: MODES.HOLD,
      symbol: targetSymbol,
      suggestedAmount: 0,
      estimatedShares: 0,
      cashFloorPct: DEFAULT_RULE.targetCashPct,
      cashPct,
      deployableCash: null,
      adjustmentPoints: 0,
      targetAllocation: round(W ?? 0, 2),
      signalTarget: round(W ?? 0, 2),
      reasons: [
        `方舟水位 ${A.toFixed(1)}% 位於觀望區間（${sellThreshold}% < 水位 < ${buyThreshold}%），完全不操作以減少摩擦成本與震盪洗刷`,
      ],
      lastExecution,
      daysSinceLastExecution,
      cadenceWarning,
      metrics: { A, W, cash, totalAssets, cashPct, delta1, delta3, delta5 },
    };
  }

  function evaluateDCA(input = {}) {
    const monthlyTotal = Math.max(0, finite(input.monthlyTotal) ?? DEFAULT_DCA.monthlyTotal),
      coreAmount = Math.max(0, finite(input.coreAmount) ?? DEFAULT_DCA.coreAmount),
      satelliteAmount = Math.max(0, finite(input.satelliteAmount) ?? DEFAULT_DCA.satelliteAmount),
      cashReserveThreshold = Math.max(0, finite(input.cashReserveThreshold) ?? DEFAULT_DCA.cashReserveThreshold),
      cashFloorPct = finite(input.cashFloorPct) ?? DEFAULT_DCA.cashFloorPct,
      leveragedTargetPct = finite(input.leveragedTargetPct) ?? DEFAULT_DCA.leveragedTargetPct,
      sellThreshold = finite(input.sellThreshold) ?? DEFAULT_DCA.sellThreshold,
      cash = finite(input.cash ?? input.cashPool),
      cashPct = finite(input.cashPct),
      cashReserveMet = typeof input.cashReserveMet === "boolean" ? input.cashReserveMet : null,
      leveraged2xPct = finite(input.leveraged2xPct),
      arkLevel = finite(input.arkLevel),
      price009816 = finite(input.price009816),
      price00685L = finite(input.price00685L),
      coreSymbol = String(input.coreSymbol || DEFAULT_DCA.coreSymbol),
      satelliteSymbol = String(input.satelliteSymbol || DEFAULT_DCA.satelliteSymbol);

    const coreShares = price009816 > 0 ? Math.floor(coreAmount / price009816) : null;
    const hasCash = cash !== null;
    const shortfall = hasCash ? Math.max(0, round(cashReserveThreshold - cash, 0)) : null;

    // Switch 1: Cash replenishment priority (< 10% OR < 274,000 / cashReserveMet === false)
    const cashBelowFloorPct = cashPct !== null && cashPct < cashFloorPct;
    const cashBelowThreshold = hasCash ? cash < cashReserveThreshold : cashReserveMet === false;
    const isReplenishing = cashBelowFloorPct || cashBelowThreshold;

    if (isReplenishing) {
      const toCashAmount = hasCash && !cashBelowFloorPct
        ? Math.min(satelliteAmount, shortfall)
        : satelliteAmount;
      const toSatelliteAmount = round(satelliteAmount - toCashAmount, 0);
      const satelliteShares =
        price00685L > 0 && toSatelliteAmount > 0 ? Math.floor(toSatelliteAmount / price00685L) : 0;
      const monthsToFill =
        hasCash && satelliteAmount > 0 && shortfall > 0 ? Math.ceil(shortfall / satelliteAmount) : 0;
      const rule = hasCash && toSatelliteAmount > 0
        ? `開關① 現金回補：先補 NT$${toCashAmount.toLocaleString("zh-TW")} 進主現金池，餘額 NT$${toSatelliteAmount.toLocaleString("zh-TW")} 買進 ${satelliteSymbol}`
        : cashBelowFloorPct
          ? `開關① 現金回補：目前主現金比例 ${cashPct.toFixed(1)}% < ${cashFloorPct}%，全額存入主現金池直到補滿`
          : hasCash
            ? `開關① 現金回補：主現金池低於 NT$${cashReserveThreshold.toLocaleString("zh-TW")}（差額 NT$${shortfall.toLocaleString("zh-TW")}），優先存入現金池（約 ${monthsToFill} 個月補滿）`
            : `開關① 現金回補：主預備現金池低於警戒線（< ${cashFloorPct}% 或 < NT$${cashReserveThreshold.toLocaleString("zh-TW")}），全額存入主現金池`;
      return {
        monthlyTotal,
        cashReserveThreshold,
        cash,
        cashReserveMet: false,
        mode: "REPLENISH",
        switchStep: 1,
        target: toSatelliteAmount > 0 ? "MIXED" : "CASH_POOL",
        shortfall: shortfall ?? 0,
        monthsToFill,
        core: {
          symbol: coreSymbol,
          amount: coreAmount,
          estimatedShares: coreShares,
          rule: "固定無條件執行（50%），持續擴大 1x 核心底倉",
        },
        satellite: {
          symbol: satelliteSymbol,
          toCashAmount,
          toSatelliteAmount,
          toCoreAmount: 0,
          estimatedShares: satelliteShares,
          rule,
        },
      };
    }

    // Switch 3: Leveraged 2x already >= 30% -> cap 2x; if ARK <= 68% save to cash, else buy 009816
    if (leveraged2xPct !== null && leveraged2xPct >= leveragedTargetPct) {
      const overheated = arkLevel !== null && arkLevel <= sellThreshold;
      if (overheated) {
        return {
          monthlyTotal,
          cashReserveThreshold,
          cash,
          cashReserveMet: true,
          mode: "OVERHEAT_CASH",
          switchStep: 3,
          target: "CASH_POOL",
          shortfall: 0,
          monthsToFill: 0,
          core: {
            symbol: coreSymbol,
            amount: coreAmount,
            estimatedShares: coreShares,
            rule: "固定無條件執行（50%），持續擴大 1x 核心底倉",
          },
          satellite: {
            symbol: "CASH_POOL",
            toCashAmount: satelliteAmount,
            toSatelliteAmount: 0,
            toCoreAmount: 0,
            estimatedShares: 0,
            rule: `開關③ 抑制正二過重＋過熱防守：正二佔比 ${leveraged2xPct.toFixed(1)}% ≥ ${leveragedTargetPct}% 且方舟水位 ${arkLevel.toFixed(1)}% ≤ ${sellThreshold}%，直接存入主現金池增厚現金比例`,
          },
        };
      }
      const extraCoreShares = price009816 > 0 ? Math.floor(satelliteAmount / price009816) : null;
      return {
        monthlyTotal,
        cashReserveThreshold,
        cash,
        cashReserveMet: true,
        mode: "CORE_TOPUP",
        switchStep: 3,
        target: coreSymbol,
        shortfall: 0,
        monthsToFill: 0,
        core: {
          symbol: coreSymbol,
          amount: coreAmount,
          estimatedShares: coreShares,
          rule: "固定無條件執行（50%），持續擴大 1x 核心底倉",
        },
        satellite: {
          symbol: coreSymbol,
          toCashAmount: 0,
          toSatelliteAmount: 0,
          toCoreAmount: satelliteAmount,
          estimatedShares: extraCoreShares,
          rule: `開關③ 抑制正二過重：主現金池達標且正二佔比 ${leveraged2xPct.toFixed(1)}% ≥ ${leveragedTargetPct}%，改買 ${coreSymbol} 補核心底倉`,
        },
      };
    }

    // Switch 2: Normal 2x推进 (cash OK & leveraged2x < 30%)
    const satelliteShares = price00685L > 0 ? Math.floor(satelliteAmount / price00685L) : 0;
    return {
      monthlyTotal,
      cashReserveThreshold,
      cash,
      cashReserveMet: true,
      mode: "NORMAL",
      switchStep: 2,
      target: satelliteSymbol,
      shortfall: 0,
      monthsToFill: 0,
      core: {
        symbol: coreSymbol,
        amount: coreAmount,
        estimatedShares: coreShares,
        rule: "固定無條件執行（50%），持續擴大 1x 核心底倉",
      },
      satellite: {
        symbol: satelliteSymbol,
        toCashAmount: 0,
        toSatelliteAmount: satelliteAmount,
        toCoreAmount: 0,
        estimatedShares: satelliteShares,
        rule:
          leveraged2xPct !== null
            ? `開關② 推進正二引擎：主現金池達標且正二佔比 ${leveraged2xPct.toFixed(1)}% < ${leveragedTargetPct}%，直接買進 ${satelliteSymbol}`
            : `開關② 推進正二引擎：主現金池達標（≥ NT$${cashReserveThreshold.toLocaleString("zh-TW")}），直接買進 ${satelliteSymbol}`,
      },
    };
  }

  function allocationAfterMarketMove(allocation, marketReturn) {
    const weight = clamp(Number(allocation) / 100, 0, 1),
      growth = 1 + Number(marketReturn || 0),
      portfolioGrowth = weight * growth + (1 - weight);
    return portfolioGrowth > 0 ? clamp(((weight * growth) / portfolioGrowth) * 100, 0, 100) : 0;
  }

  function executePendingSignal(pending, driftedAllocation, availableCashPoints = Infinity) {
    if (!pending || !(pending.adjustmentPoints > 0))
      return { allocation: driftedAllocation, delta: 0, executed: false };
    if (pending.action === "BUY") {
      const remainingToSignalTarget = Math.max(0, pending.signalTarget - driftedAllocation),
        delta = Math.min(pending.adjustmentPoints, remainingToSignalTarget, availableCashPoints);
      return { allocation: round(driftedAllocation + delta), delta: round(delta), executed: delta > 0 };
    }
    if (pending.action === "SELL") {
      const delta = Math.min(pending.adjustmentPoints, Math.max(0, driftedAllocation));
      return { allocation: round(driftedAllocation - delta), delta: round(-delta), executed: delta > 0 };
    }
    return { allocation: driftedAllocation, delta: 0, executed: false };
  }

  return {
    MODES,
    DEFAULT_RULE,
    DEFAULT_DCA,
    DEFAULT_BUCKETS,
    evaluateStrategy,
    evaluateDCA,
    evaluatePortfolioBuckets,
    evaluatePortfolioWeights,
    classifySymbolToBucket,
    countWeekdaysBetween,
    allocationAfterMarketMove,
    executePendingSignal,
    hasThreeConsecutiveArkDeclines,
    marketBreaksPriorLow,
    arkChange,
    sellCooldownStatus,
  };
});
