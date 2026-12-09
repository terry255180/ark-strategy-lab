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

test("水位 ≥ 88%：解鎖現金底線至 5%，即使現金 8% 仍可分批買進 00685L", () => {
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
  assert.equal(result.suggestedAmount, 40000);
  assert.equal(result.estimatedShares, Math.floor(40000 / 9.5));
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

test("每月 DCA（預備現金池 ≥ 27.4 萬）：1 萬買 009816、1 萬買 00685L", () => {
  const dca = evaluateDCA({
    cash: 300000,
    price009816: 13.5,
    price00685L: 10,
  });
  assert.equal(dca.mode, "NORMAL");
  assert.equal(dca.core.symbol, "009816");
  assert.equal(dca.core.amount, 10000);
  assert.equal(dca.core.estimatedShares, Math.floor(10000 / 13.5));
  assert.equal(dca.satellite.toCashAmount, 0);
  assert.equal(dca.satellite.toSatelliteAmount, 10000);
  assert.equal(dca.satellite.estimatedShares, 1000);
});

test("每月 DCA（預備現金池 < 27.4 萬）：1 萬固定買 009816、1 萬優先回補現金池", () => {
  const dca = evaluateDCA({ cash: 200000 });
  assert.equal(dca.mode, "REPLENISH");
  assert.equal(dca.shortfall, 74000);
  assert.equal(dca.monthsToFill, 8);
  assert.equal(dca.core.amount, 10000);
  assert.equal(dca.satellite.toCashAmount, 10000);
  assert.equal(dca.satellite.toSatelliteAmount, 0);
});

test("每月 DCA（現金缺口小於 1 萬）：補滿 27.4 萬後餘額買進 00685L", () => {
  const dca = evaluateDCA({ cash: 270000, price00685L: 10 });
  assert.equal(dca.mode, "REPLENISH");
  assert.equal(dca.shortfall, 4000);
  assert.equal(dca.satellite.toCashAmount, 4000);
  assert.equal(dca.satellite.toSatelliteAmount, 6000);
  assert.equal(dca.satellite.estimatedShares, 600);
});

test("五大資產桶 45 / 30 / 15 / 5 / 5 計算實際佔比與偏離度", () => {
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
  assert.deepEqual(
    result.buckets.map((b) => b.actualPct),
    [45, 30, 15, 5, 5],
  );
  assert.ok(result.buckets.every((b) => b.status === "ON_TARGET"));
});

test("標的代號自動歸類至五大資產桶", () => {
  assert.equal(classifySymbolToBucket("2383"), "marketCapEtf");
  assert.equal(classifySymbolToBucket("009816"), "marketCapEtf");
  assert.equal(classifySymbolToBucket("0050"), "marketCapEtf");
  assert.equal(classifySymbolToBucket("00631L"), "leveraged2x");
  assert.equal(classifySymbolToBucket("00685L"), "leveraged2x");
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

test("純比例模式（不提供真實金額）：cashPct 與 cashReserveMet 可獨立判定買賣與 DCA", () => {
  const { evaluatePortfolioWeights } = require("../strategy-engine");
  const weights = evaluatePortfolioWeights({
    marketCapEtf: 48,
    leveraged2x: 28,
    cash: 9,
    usEquity: 8,
    singleStock: 7,
  });
  assert.equal(weights.cashPct, 9);
  assert.equal(weights.equityPct, 91);
  // At A=84 (<88), cashPct=9 <= 10% floor -> HOLD
  const blocked = evaluateStrategy({ A: 84, cashPct: 9 });
  assert.equal(blocked.action, "HOLD");
  // At A=88 (>=88), cashPct=9 > 5% floor -> EXTREME_BUY
  const unlocked = evaluateStrategy({ A: 88, cashPct: 9 });
  assert.equal(unlocked.action, "BUY");
  assert.equal(unlocked.mode, MODES.EXTREME_BUY);
  // DCA with cashReserveMet=false -> REPLENISH without exposing real dollar amounts
  const dca = evaluateDCA({ cashReserveMet: false });
  assert.equal(dca.mode, "REPLENISH");
  assert.equal(dca.satellite.toCashAmount, 10000);
  assert.equal(dca.satellite.toSatelliteAmount, 0);
});

