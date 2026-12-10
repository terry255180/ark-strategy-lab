"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MODES,
  evaluateStrategy,
  evaluateDCA,
  evaluatePortfolioBuckets,
  classifySymbolToBucket,
  allocationAfterMarketMove,
  executePendingSignal,
} = require("../strategy-engine");

test("82% ≤ 水位 < 88%：恐慌區單步買進 00685L 4 萬並保留至少 10% 現金", () => {
  const result = evaluateStrategy({
    A: 84,
    W: 85,
    cash: 375000,
    totalAssets: 2500000,
    price00685L: 10,
  });
  assert.equal(result.action, "BUY");
  assert.equal(result.mode, MODES.GENERAL_BUY);
  assert.equal(result.symbol, "00685L");
  assert.equal(result.cashFloorPct, 10);
  assert.equal(result.suggestedAmount, 40000);
  assert.equal(result.estimatedShares, 4000);
  assert.equal(result.deployableCash, 125000);
});

test("82% ≤ 水位 < 88% 但現金已達 10% 底線：暫停買進等待 ≥ 88% 解鎖", () => {
  const result = evaluateStrategy({
    A: 85,
    W: 90,
    cash: 250000,
    totalAssets: 2500000,
  });
  assert.equal(result.action, "HOLD");
  assert.equal(result.mode, MODES.HOLD);
  assert.equal(result.suggestedAmount, 0);
  assert.equal(result.cashFloorPct, 10);
});

test("水位 ≥ 88%：解鎖現金底線至 5%，單步改為 3 萬攤深水區", () => {
  const result = evaluateStrategy({
    A: 88,
    W: 92,
    cash: 200000, // 8% of 2,500,000; 5% floor = 125,000 => deployable = 75,000
    totalAssets: 2500000,
    price00685L: 9.5,
  });
  assert.equal(result.action, "BUY");
  assert.equal(result.mode, MODES.EXTREME_BUY);
  assert.equal(result.cashFloorPct, 5);
  assert.equal(result.deployableCash, 75000);
  assert.equal(result.suggestedAmount, 30000);
  assert.equal(result.estimatedShares, Math.floor(30000 / 9.5));
});

test("水位 ≥ 88% 但現金已達 5% 最低底線：轉為觀望不再動用", () => {
  const result = evaluateStrategy({
    A: 90,
    W: 95,
    cash: 120000,
    totalAssets: 2500000,
  });
  assert.equal(result.action, "HOLD");
  assert.equal(result.mode, MODES.HOLD);
  assert.equal(result.suggestedAmount, 0);
  assert.equal(result.cashFloorPct, 5);
});

test("68% < 水位 < 82%：觀望區間完全不操作", () => {
  for (const level of [68.1, 75, 81.9]) {
    const result = evaluateStrategy({
      A: level,
      W: 85,
      cash: 375000,
      totalAssets: 2500000,
    });
    assert.equal(result.action, "HOLD");
    assert.equal(result.mode, MODES.HOLD);
    assert.equal(result.suggestedAmount, 0);
  }
});

test("水位 ≤ 68%：過熱區單步減碼 00685L 4 萬回現金池", () => {
  const result = evaluateStrategy({
    A: 68,
    W: 85,
    cash: 300000,
    totalAssets: 2500000,
    price00685L: 12.5,
  });
  assert.equal(result.action, "SELL");
  assert.equal(result.mode, MODES.GENERAL_SELL);
  assert.equal(result.symbol, "00685L");
  assert.equal(result.suggestedAmount, 40000);
  assert.equal(result.estimatedShares, 3200);
});

test("距上次執行未滿 3 個交易日：顯示提醒但不鎖死買進建議", () => {
  const result = evaluateStrategy(
    { A: 84, cashPct: 14.3, todayDate: "2026-12-10" },
    { lastExecution: { date: "2026-12-09", action: "BUY", symbol: "00685L", amount: 40000 } },
  );
  assert.equal(result.action, "BUY");
  assert.equal(result.daysSinceLastExecution, 1);
  assert.ok(result.cadenceWarning && result.cadenceWarning.includes("3 個交易日"));
});

test("每月 DCA（開關② 現金達標且正二 < 30%）：1 萬買 009816、1 萬買 00685L", () => {
  const dca = evaluateDCA({
    cash: 300000,
    leveraged2xPct: 15,
    price009816: 13.5,
    price00685L: 10,
  });
  assert.equal(dca.mode, "NORMAL");
  assert.equal(dca.switchStep, 2);
  assert.equal(dca.core.symbol, "009816");
  assert.equal(dca.core.amount, 10000);
  assert.equal(dca.core.estimatedShares, Math.floor(10000 / 13.5));
  assert.equal(dca.satellite.toCashAmount, 0);
  assert.equal(dca.satellite.toSatelliteAmount, 10000);
  assert.equal(dca.satellite.estimatedShares, 1000);
});

test("每月 DCA（開關① 現金 < 27.4 萬或 < 10%）：1 萬固定買 009816、1 萬優先回補現金池", () => {
  const dcaByAmount = evaluateDCA({ cash: 200000 });
  assert.equal(dcaByAmount.mode, "REPLENISH");
  assert.equal(dcaByAmount.switchStep, 1);
  assert.equal(dcaByAmount.shortfall, 74000);
  assert.equal(dcaByAmount.monthsToFill, 8);
  assert.equal(dcaByAmount.satellite.toCashAmount, 10000);

  const dcaByPct = evaluateDCA({ cashPct: 9.5, cashReserveMet: true });
  assert.equal(dcaByPct.mode, "REPLENISH");
  assert.equal(dcaByPct.switchStep, 1);
  assert.equal(dcaByPct.satellite.toCashAmount, 10000);
});

test("每月 DCA（開關③ 正二 ≥ 30%）：常態改買 009816；若方舟 ≤ 68% 則存現金池", () => {
  const topup = evaluateDCA({
    cashPct: 15,
    cashReserveMet: true,
    leveraged2xPct: 31,
    arkLevel: 75,
    price009816: 13.5,
  });
  assert.equal(topup.mode, "CORE_TOPUP");
  assert.equal(topup.switchStep, 3);
  assert.equal(topup.satellite.toCoreAmount, 10000);
  assert.equal(topup.satellite.estimatedShares, Math.floor(10000 / 13.5));

  const overheat = evaluateDCA({
    cashPct: 15,
    cashReserveMet: true,
    leveraged2xPct: 31,
    arkLevel: 67,
  });
  assert.equal(overheat.mode, "OVERHEAT_CASH");
  assert.equal(overheat.switchStep, 3);
  assert.equal(overheat.satellite.toCashAmount, 10000);
});

test("每月 DCA（現金缺口小於 1 萬）：補滿 27.4 萬後餘額買進 00685L", () => {
  const dca = evaluateDCA({ cash: 270000, price00685L: 10 });
  assert.equal(dca.mode, "REPLENISH");
  assert.equal(dca.shortfall, 4000);
  assert.equal(dca.satellite.toCashAmount, 4000);
  assert.equal(dca.satellite.toSatelliteAmount, 6000);
  assert.equal(dca.satellite.estimatedShares, 600);
});

test("五大資產桶 45 / 30 / 15 / 5 / 5 計算實際佔比與 1.15x 實質曝險", () => {
  const result = evaluatePortfolioBuckets({
    marketCapEtf: 900000,
    leveraged2x: 600000,
    cash: 300000,
    usEquity: 100000,
    singleStock: 100000,
  });
  assert.equal(result.totalAssets, 2000000);
  assert.equal(result.cashPct, 15);
  assert.equal(result.equityPct, 85);
  assert.equal(result.effectiveExposure, 1.15);
  assert.deepEqual(
    result.buckets.map((b) => b.actualPct),
    [45, 30, 15, 5, 5],
  );
  assert.ok(result.buckets.every((b) => b.status === "ON_TARGET"));
});

test("標的代號自動歸類至各資產桶（含過渡期舊 ETF）", () => {
  assert.equal(classifySymbolToBucket("2383"), "marketCapEtf");
  assert.equal(classifySymbolToBucket("009816"), "marketCapEtf");
  assert.equal(classifySymbolToBucket("0050"), "marketCapEtf");
  assert.equal(classifySymbolToBucket("00631L"), "leveraged2x");
  assert.equal(classifySymbolToBucket("00685L"), "leveraged2x");
  assert.equal(classifySymbolToBucket("00911"), "legacyEtf");
  assert.equal(classifySymbolToBucket("00876"), "legacyEtf");
  assert.equal(classifySymbolToBucket("00830"), "usEquity");
  assert.equal(classifySymbolToBucket("NVDA"), "usEquity");
  assert.equal(classifySymbolToBucket("2454"), "singleStock");
});

test("成交前持股會先隨市場漂移，隔日買單不超過訊號日目標", () => {
  const drifted = allocationAfterMarketMove(80, 0.1);
  assert.ok(drifted > 80);
  const execution = executePendingSignal(
    { action: "BUY", adjustmentPoints: 3, signalTarget: 81 },
    drifted,
  );
  assert.ok(Math.abs(execution.allocation - drifted) < 0.0001);
  assert.equal(execution.delta, 0);
});

test("純比例模式（不提供真實金額）：cashPct、legacyEtf 與實質曝險計算正確", () => {
  const { evaluatePortfolioWeights } = require("../strategy-engine");
  const weights = evaluatePortfolioWeights({
    marketCapEtf: 43.8,
    leveraged2x: 15.0,
    cash: 14.3,
    usEquity: 9.8,
    singleStock: 6.0,
    legacyEtf: 11.1,
  });
  assert.equal(weights.cashPct, 14.3);
  assert.equal(weights.leveraged2xPct, 15);
  assert.equal(weights.buckets.length, 6);
  assert.equal(weights.effectiveExposure, 1.01);
  // At A=84 (<88), cashPct=9 <= 10% floor -> HOLD
  const blocked = evaluateStrategy({ A: 84, cashPct: 9 });
  assert.equal(blocked.action, "HOLD");
  // At A=88 (>=88), cashPct=9 > 5% floor -> EXTREME_BUY with 30,000 step
  const unlocked = evaluateStrategy({ A: 88, cashPct: 9 });
  assert.equal(unlocked.action, "BUY");
  assert.equal(unlocked.mode, MODES.EXTREME_BUY);
  assert.equal(unlocked.suggestedAmount, 30000);
});

