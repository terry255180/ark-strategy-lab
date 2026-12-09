const SPREADSHEET_ID = '1YlZu_ztxjwjdBkld25l4H4WdaBb94E8u3r02-ew3NfA';
const SHEET_NAME = '紀錄';
const SHEET_GID = 671589303;

// 只輸出網站策略運算需要的欄位。私人資產、庫存與損益不會離開試算表。
const SAFE_FIELDS = {
  '日期': 'date',
  '台灣加權指數': 'taiwanIndex',
  '持股配置(%)': 'arkAllocation',
  '現在持股(%)': 'actualAllocation',
  'CNN貪婪指數': 'cnn',
  '折價檔數': 'discountCount',
  '溢價檔數': 'premiumCount',
  '方舟啟航': 'arkSuggestedCapital',
  '缺口(建議-現在)': 'allocationGap',
  '融資維持率(%)': 'marginMaintenance',
  'RSI': 'rsi'
};

function doGet(event) {
  try {
    const action = String(event && event.parameter && event.parameter.action || 'records');
    if (action === 'returns') return jsonOutput(getSecurityReturns_(event));
    const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
    const sheet = spreadsheet.getSheetById(SHEET_GID) || spreadsheet.getSheetByName(SHEET_NAME);
    if (!sheet) {
      const availableSheets = spreadsheet.getSheets().map(item => ({
        name: item.getName(),
        gid: item.getSheetId()
      }));
      return jsonOutput({
        ok: false,
        error: `找不到 gid=${SHEET_GID} 或名稱為「${SHEET_NAME}」的工作表。`,
        availableSheets
      });
    }

    const values = sheet.getDataRange().getValues();
    if (values.length < 2) return jsonOutput({ ok: true, records: [], syncedAt: new Date().toISOString() });

    const headers = values[0].map(value => String(value).trim());
    const records = values.slice(1).map(row => {
      const record = {};
      headers.forEach((header, index) => {
        const safeKey = SAFE_FIELDS[header];
        if (!safeKey) return;
        const value = row[index];
        record[safeKey] = value instanceof Date
          ? Utilities.formatDate(value, 'Asia/Taipei', 'yyyy-MM-dd')
          : value;
      });
      return record;
    }).filter(record => record.date && record.arkAllocation !== '');

    return jsonOutput({
      ok: true,
      sheet: sheet.getName(),
      gid: sheet.getSheetId(),
      syncedAt: new Date().toISOString(),
      records
    });
  } catch (error) {
    return jsonOutput({ ok: false, error: String(error && error.message || error) });
  }
}

// 取得庫存標的的含息調整價報酬。資料源若暫時失敗，只回傳該標的錯誤，
// 不影響試算表同步與調節計算。每檔快取 12 小時以減少外部請求。
function getSecurityReturns_(event) {
  const raw = String(event && event.parameter && event.parameter.symbols || '');
  const symbols = [...new Set(raw.toUpperCase().split(',').map(value => value.replace(/[^0-9A-Z]/g, '')).filter(value => /^\d{4,6}[A-Z]?$/.test(value)))].slice(0, 40);
  if (!symbols.length) return { ok: true, source: 'Yahoo Finance adjusted close', items: [] };
  const cache = CacheService.getScriptCache();
  const cacheVersion = 'v7';
  const items = [], missing = [];
  symbols.forEach(symbol => {
    const cached = cache.get(`return_${cacheVersion}_${symbol}`);
    if (cached) {
      try { items.push(JSON.parse(cached)); return; } catch (_) {}
    }
    missing.push(symbol);
  });
  if (missing.length) {
    const now = Math.floor(Date.now() / 1000);
    const start = now - 5 * 366 * 86400;
    const requests = missing.map(symbol => ({
      url: `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol + '.TW')}?period1=${start}&period2=${now + 86400}&interval=1d&events=div%2Csplits`,
      headers: { 'User-Agent': 'Mozilla/5.0' },
      muteHttpExceptions: true
    }));
    const responses = UrlFetchApp.fetchAll(requests);
    responses.forEach((response, index) => {
      const symbol = missing[index];
      let item;
      try {
        if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) throw new Error(`HTTP ${response.getResponseCode()}`);
        item = calculateReturnsFromYahoo_(symbol, JSON.parse(response.getContentText()));
      } catch (error) {
        item = { symbol, error: String(error && error.message || error) };
      }
      items.push(item);
      if (!item.error) cache.put(`return_${cacheVersion}_${symbol}`, JSON.stringify(item), 43200);
    });
  }
  const order = Object.fromEntries(symbols.map((symbol, index) => [symbol, index]));
  items.sort((a, b) => order[a.symbol] - order[b.symbol]);
  return { ok: true, source: 'Yahoo Finance adjusted close', returnType: 'adjusted_total_return_estimate', asOf: new Date().toISOString(), items };
}

function calculateReturnsFromYahoo_(symbol, body) {
  const result = body && body.chart && body.chart.result && body.chart.result[0];
  if (!result) throw new Error('查無歷史行情');
  const timestamps = result.timestamp || [];
  const adj = result.indicators && result.indicators.adjclose && result.indicators.adjclose[0] && result.indicators.adjclose[0].adjclose || [];
  const closes = result.indicators && result.indicators.quote && result.indicators.quote[0] && result.indicators.quote[0].close || [];
  const declaredSplitEvents = Object.keys(result.events && result.events.splits || {}).map(key => {
    const event = result.events.splits[key] || {};
    const numerator = Number(event.numerator), denominator = Number(event.denominator);
    return { timestamp: Number(event.date || key), ratio: denominator > 0 ? numerator / denominator : NaN };
  }).filter(event => isFinite(event.timestamp) && isFinite(event.ratio) && event.ratio > 0);
  const inferredSplitEvents = [];
  for (let index = 1; index < timestamps.length; index++) {
    const previous = Number(closes[index - 1]), current = Number(closes[index]);
    const elapsed = Number(timestamps[index]) - Number(timestamps[index - 1]);
    if (!(previous > 0) || !(current > 0) || !(elapsed > 0) || elapsed > 14 * 86400) continue;
    const forwardRatio = previous / current, reverseRatio = current / previous;
    if (forwardRatio >= 1.8) {
      const rounded = Math.round(forwardRatio);
      if (rounded >= 2 && Math.abs(forwardRatio - rounded) / rounded <= 0.18) inferredSplitEvents.push({ timestamp: Number(timestamps[index]), ratio: rounded, inferred: true });
    } else if (reverseRatio >= 1.8) {
      const rounded = Math.round(reverseRatio);
      if (rounded >= 2 && Math.abs(reverseRatio - rounded) / rounded <= 0.18) inferredSplitEvents.push({ timestamp: Number(timestamps[index]), ratio: 1 / rounded, inferred: true });
    }
  }
  const splitEvents = inferredSplitEvents.slice();
  declaredSplitEvents.forEach(event => {
    if (!splitEvents.some(inferred => Math.abs(inferred.timestamp - event.timestamp) <= 7 * 86400)) splitEvents.push(event);
  });
  const dividendEvents = Object.keys(result.events && result.events.dividends || {}).map(key => {
    const event = result.events.dividends[key] || {};
    return { timestamp: Number(event.date || key), amount: Number(event.amount) };
  }).filter(event => isFinite(event.timestamp) && isFinite(event.amount));
  const lastTimestamp = Number(timestamps[timestamps.length - 1] || 0);
  const splitFactorAfter = timestamp => splitEvents.filter(event => event.timestamp > timestamp && event.timestamp <= lastTimestamp).reduce((factor, event) => factor * event.ratio, 1);
  const hasRelevantSplit = splitEvents.some(event => event.timestamp <= lastTimestamp);
  const points = timestamps.map((timestamp, index) => {
    const rawClose = Number(closes[index]), yahooAdjusted = Number(adj[index]);
    const splitAdjusted = rawClose > 0 ? rawClose / splitFactorAfter(Number(timestamp)) : NaN;
    return { timestamp: Number(timestamp), value: hasRelevantSplit ? splitAdjusted : yahooAdjusted, rawClose };
  }).filter(point => isFinite(point.timestamp) && isFinite(point.value) && point.value > 0);
  if (points.length < 2) throw new Error('歷史資料不足');
  const latest = points[points.length - 1];
  const latestDate = new Date(latest.timestamp * 1000);
  const atOrBefore = target => {
    const targetTime = Math.floor(target.getTime() / 1000);
    for (let index = points.length - 1; index >= 0; index--) if (points[index].timestamp <= targetTime) return points[index];
    return null;
  };
  const yearStart = new Date(Date.UTC(latestDate.getUTCFullYear(), 0, 1));
  const oneYearStart = new Date(Date.UTC(latestDate.getUTCFullYear() - 1, latestDate.getUTCMonth(), latestDate.getUTCDate()));
  const threeYearStart = new Date(Date.UTC(latestDate.getUTCFullYear() - 3, latestDate.getUTCMonth(), latestDate.getUTCDate()));
  const ytdBase = atOrBefore(new Date(yearStart.getTime() - 1000));
  const oneYearBase = atOrBefore(oneYearStart);
  const threeYearBase = atOrBefore(threeYearStart);
  const dividendsAfter = base => base ? dividendEvents.filter(event => event.timestamp > base.timestamp && event.timestamp <= latest.timestamp).reduce((sum, event) => sum + event.amount / splitFactorAfter(event.timestamp), 0) : 0;
  const pct = base => base ? Math.round(((latest.value + (hasRelevantSplit ? dividendsAfter(base) : 0)) / base.value - 1) * 10000) / 100 : null;
  const windowReturn = offset => {
    const endIndex = points.length - 1 - offset, baseIndex = endIndex - 20;
    if (baseIndex < 0) return null;
    const end = points[endIndex], base = points[baseIndex];
    const windowDividends = hasRelevantSplit ? dividendEvents.filter(event => event.timestamp > base.timestamp && event.timestamp <= end.timestamp).reduce((sum, event) => sum + event.amount / splitFactorAfter(event.timestamp), 0) : 0;
    return Math.round(((end.value + windowDividends) / base.value - 1) * 10000) / 100;
  };
  const twentyTradingDayBase = points.length >= 21 ? points[points.length - 21] : null;
  const return20DOffsets = {};
  [0, 3, 5, 10, 20].forEach(offset => { return20DOffsets[offset] = windowReturn(offset); });
  const recentSeries = points.slice(-80).map(point => ({
    date: Utilities.formatDate(new Date(point.timestamp * 1000), 'Asia/Taipei', 'yyyy-MM-dd'),
    value: Math.round(point.value * 10000) / 10000
  }));
  const threeYear = pct(threeYearBase);
  const threeYearAnnualized = threeYear === null ? null : Math.round((Math.pow(1 + threeYear / 100, 1 / 3) - 1) * 10000) / 100;
  return {
    symbol,
    latestDate: Utilities.formatDate(latestDate, 'Asia/Taipei', 'yyyy-MM-dd'),
    latestPrice: Math.round((latest.rawClose > 0 ? latest.rawClose : latest.value) * 100) / 100,
    return20D: return20DOffsets[0],
    return20DStart: twentyTradingDayBase ? Utilities.formatDate(new Date(twentyTradingDayBase.timestamp * 1000), 'Asia/Taipei', 'yyyy-MM-dd') : null,
    return20DOffsets,
    recentSeries,
    ytd: pct(ytdBase),
    oneYear: pct(oneYearBase),
    threeYear,
    threeYearAnnualized,
    historyStart: Utilities.formatDate(new Date(points[0].timestamp * 1000), 'Asia/Taipei', 'yyyy-MM-dd'),
    adjustmentMethod: hasRelevantSplit ? 'split_adjusted_close_plus_dividends' : 'yahoo_adjusted_close',
    splitsApplied: splitEvents.length,
    inferredSplits: inferredSplitEvents.length
  };
}

function doPost(event) {
  try {
    const request = JSON.parse(event && event.postData && event.postData.contents || '{}');
    if (request.action === 'getPortfolioSnapshot') return jsonOutput(getPortfolioSnapshot_(request));
    if (request.action === 'saveEtfList') return jsonOutput(saveEtfDailyList_(request));
    if (request.action === 'getEtfUniverse') return jsonOutput(getEtfUniverse_(request));
    if (request.action === 'updateEtfUniverse') return jsonOutput(updateEtfUniverse_(request));
    if (request.action === 'vision') return jsonOutput(analyzeArkImages_(request));
    if (request.action === 'rebalanceVision') return jsonOutput(analyzeHoldingImages_(request));
    return jsonOutput({ ok: false, error: '不支援的操作。' });
  } catch (error) {
    return jsonOutput({ ok: false, error: String(error && error.message || error) });
  }
}

function verifyVisionToken_(request) {
  const accessToken = PropertiesService.getScriptProperties().getProperty('VISION_ACCESS_TOKEN');
  if (!accessToken) throw new Error('Apps Script 尚未設定 VISION_ACCESS_TOKEN。');
  if (!request.token || request.token !== accessToken) throw new Error('AI 辨識密碼不正確。');
}

function getPortfolioSnapshot_(request) {
  verifyVisionToken_(request);
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = spreadsheet.getSheetById(SHEET_GID) || spreadsheet.getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error(`找不到 gid=${SHEET_GID} 或名稱為「${SHEET_NAME}」的工作表。`);
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return { ok: true, snapshot: null };
  const headers = values[0].map(value => String(value).trim());
  const indexOfAny = names => {
    for (let i = 0; i < names.length; i++) {
      const idx = headers.indexOf(names[i]);
      if (idx >= 0) return idx;
    }
    return -1;
  };
  const numOrNull = value => {
    if (value === '' || value === null || value === undefined) return null;
    const parsed = Number(String(value).replace(/[,$\sNT元]/g, ''));
    return isFinite(parsed) ? parsed : null;
  };
  const colDate = indexOfAny(['日期']);
  const colTotal = indexOfAny(['總資產']);
  const colTwStock = indexOfAny(['台股庫存']);
  const colUsStock = indexOfAny(['美股庫存', '美股']);
  const colCash = indexOfAny(['預備現金', '預備現金池', '現金', '所有的台幣']);
  const colMarketCap = indexOfAny(['市值型ETF', '市值型']);
  const colLev2x = indexOfAny(['市值正二', '正二']);
  const colSingle = indexOfAny(['個股波段', '個股']);
  const colActual = indexOfAny(['現在持股(%)']);
  const colArk = indexOfAny(['持股配置(%)']);

  for (let rowIdx = values.length - 1; rowIdx >= 1; rowIdx--) {
    const row = values[rowIdx];
    const dateRaw = colDate >= 0 ? row[colDate] : '';
    const totalAssets = colTotal >= 0 ? numOrNull(row[colTotal]) : null;
    const cash = colCash >= 0 ? numOrNull(row[colCash]) : null;
    if (!dateRaw && totalAssets === null && cash === null) continue;
    const date = dateRaw instanceof Date
      ? Utilities.formatDate(dateRaw, 'Asia/Taipei', 'yyyy-MM-dd')
      : String(dateRaw || '').trim().replace(/\//g, '-');
    const marketCapEtf = colMarketCap >= 0 ? numOrNull(row[colMarketCap]) : null;
    const leveraged2x = colLev2x >= 0 ? numOrNull(row[colLev2x]) : null;
    const singleStock = colSingle >= 0 ? numOrNull(row[colSingle]) : null;
    const usEquity = colUsStock >= 0 ? numOrNull(row[colUsStock]) : null;
    const twStockTotal = colTwStock >= 0 ? numOrNull(row[colTwStock]) : null;
    return {
      ok: true,
      sheet: sheet.getName(),
      snapshot: {
        date,
        totalAssets,
        twStockTotal,
        marketCapEtf,
        leveraged2x,
        cash,
        usEquity,
        singleStock,
        actualAllocation: colActual >= 0 ? numOrNull(row[colActual]) : null,
        arkAllocation: colArk >= 0 ? numOrNull(row[colArk]) : null,
        hasSplitColumns: marketCapEtf !== null || leveraged2x !== null || singleStock !== null,
      },
    };
  }
  return { ok: true, snapshot: null };
}

function getEtfUniverse_(request) {
  verifyVisionToken_(request);
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  const daily = spreadsheet.getSheetByName('ETF每日清單');
  const state = ensureEtfUniverseSheet_(spreadsheet);
  const saved = readEtfUniverseState_(state);
  if (daily && daily.getLastRow() > 1) {
    const values = daily.getDataRange().getDisplayValues();
    const headers = values[0].map(value => String(value).trim());
    const symbolIndex = headers.indexOf('股票代號'), nameIndex = headers.indexOf('股票名稱');
    if (symbolIndex >= 0) values.slice(1).forEach(row => {
      const symbol = cleanEtfSymbol_(row[symbolIndex]);
      if (!symbol) return;
      const name = String(row[nameIndex] || '').trim();
      if (!saved[symbol]) saved[symbol] = { symbol, name, enabled: true, source: '每日清單' };
      else if (!saved[symbol].name && name) saved[symbol].name = name;
    });
  }
  writeEtfUniverseState_(state, saved);
  return { ok: true, sheet: state.getName(), items: Object.keys(saved).sort().map(symbol => saved[symbol]).filter(item => item.enabled) };
}

function updateEtfUniverse_(request) {
  verifyVisionToken_(request);
  const symbol = cleanEtfSymbol_(request.symbol);
  if (!symbol) throw new Error('ETF 代號格式錯誤。');
  const operation = String(request.operation || 'add');
  if (operation !== 'add' && operation !== 'remove') throw new Error('不支援的清單操作。');
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  const sheet = ensureEtfUniverseSheet_(spreadsheet);
  const saved = readEtfUniverseState_(sheet), old = saved[symbol] || {};
  saved[symbol] = {
    symbol,
    name: String(request.name || old.name || '').replace(/[\r\n\t]/g, ' ').trim(),
    enabled: operation === 'add',
    source: operation === 'add' ? '手動新增' : (old.source || '每日清單')
  };
  writeEtfUniverseState_(sheet, saved);
  return { ok: true, operation, item: saved[symbol] };
}

function ensureEtfUniverseSheet_(spreadsheet) {
  let sheet = spreadsheet.getSheetByName('ETF動態清單');
  if (!sheet) sheet = spreadsheet.insertSheet('ETF動態清單');
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 6).setValues([['股票代號', '股票名稱', '啟用', '來源', '更新時間', '備註']]).setFontWeight('bold').setBackground('#123b44').setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }
  sheet.getRange('A:A').setNumberFormat('@');
  return sheet;
}

function readEtfUniverseState_(sheet) {
  const result = {};
  if (sheet.getLastRow() < 2) return result;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getDisplayValues().forEach(row => {
    const symbol = cleanEtfSymbol_(row[0]);
    if (!symbol) return;
    result[symbol] = { symbol, name: String(row[1] || '').trim(), enabled: !/^(?:FALSE|否|0)$/i.test(String(row[2] || 'TRUE')), source: String(row[3] || '每日清單') };
  });
  return result;
}

function writeEtfUniverseState_(sheet, saved) {
  const rows = Object.keys(saved).sort().map(symbol => {
    const item = saved[symbol];
    return [symbol, item.name || '', item.enabled !== false, item.source || '每日清單', Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss'), ''];
  });
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, 6).clearContent();
  if (rows.length) sheet.getRange(2, 1, rows.length, 6).setValues(rows);
}

function cleanEtfSymbol_(value) {
  let symbol = String(value || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (/^\d+$/.test(symbol) && symbol.charAt(0) !== '0') {
    const width = symbol.length <= 2 ? 4 : symbol.length === 3 ? 5 : 6;
    symbol = Array(Math.max(0, width - symbol.length) + 1).join('0') + symbol;
  }
  return /^\d{4,6}[A-Z]?$/.test(symbol) ? symbol : '';
}

function saveEtfDailyList_(request) {
  const properties = PropertiesService.getScriptProperties();
  const accessToken = properties.getProperty('VISION_ACCESS_TOKEN');
  if (!accessToken) throw new Error('Apps Script 尚未設定 VISION_ACCESS_TOKEN。');
  if (!request.token || request.token !== accessToken) throw new Error('AI 辨識密碼不正確。');
  const date = String(request.date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('ETF 清單日期格式錯誤。');
  const items = Array.isArray(request.items) ? request.items.slice(0, 20) : [];
  if (!items.length) throw new Error('沒有可儲存的 ETF 清單。');
  const headers = ['日期', '排名', '股票代號', '股票名稱', '即時價格', '折溢價(%)', '位階股數', '位階金額', '建議倍率', '建議股數', '建議金額', '儲存時間'];
  const rows = items.map((item, index) => {
    const symbol = String(item && item.symbol || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (!/^\d{4,6}[A-Z]?$/.test(symbol)) throw new Error(`第 ${index + 1} 檔 ETF 代號錯誤。`);
    return [
      date,
      Math.max(1, Math.round(Number(item.rank) || index + 1)),
      symbol,
      String(item.name || '').replace(/[\r\n\t]/g, ' ').trim(),
      numberOrNull_(item.price),
      numberOrNull_(item.premiumPercent),
      integerOrNull_(item.positionShares),
      integerOrNull_(item.positionAmount),
      numberOrNull_(item.multiplier),
      numberOrNull_(item.actualShares),
      integerOrNull_(item.actualAmount),
      Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss')
    ];
  });
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
    let sheet = spreadsheet.getSheetByName('ETF每日清單');
    if (!sheet) {
      sheet = spreadsheet.insertSheet('ETF每日清單');
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#123b44').setFontColor('#ffffff');
      sheet.setFrozenRows(1);
    } else if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
    sheet.getRange('C:C').setNumberFormat('@');
    const symbols = new Set(rows.map(row => row[2]));
    if (sheet.getLastRow() > 1) {
      const existing = sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getDisplayValues();
      const deleteRows = [];
      existing.forEach((row, index) => {
        const existingDate = String(row[0]).replace(/\//g, '-');
        if (existingDate === date && symbols.has(String(row[2]).toUpperCase())) deleteRows.push(index + 2);
      });
      deleteRows.sort((a, b) => b - a).forEach(rowNumber => sheet.deleteRow(rowNumber));
    }
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
    sheet.autoResizeColumns(1, headers.length);
    return { ok: true, sheet: sheet.getName(), date, savedCount: rows.length, updatedDuplicates: true };
  } finally {
    lock.releaseLock();
  }
}

function analyzeArkImages_(request) {
  const properties = PropertiesService.getScriptProperties();
  const apiKey = properties.getProperty('GEMINI_API_KEY');
  const accessToken = properties.getProperty('VISION_ACCESS_TOKEN');
  if (!apiKey) throw new Error('Apps Script 尚未設定 GEMINI_API_KEY。');
  if (!accessToken) throw new Error('Apps Script 尚未設定 VISION_ACCESS_TOKEN。');
  if (!request.token || request.token !== accessToken) throw new Error('AI 辨識密碼不正確。');

  const images = Array.isArray(request.images) ? request.images.slice(0, 5) : [];
  if (!images.length) throw new Error('沒有收到圖片。');
  let totalLength = 0;
  images.forEach((image, index) => {
    if (!image || !/^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(String(image.mimeType || ''))) throw new Error(`第 ${index + 1} 張圖片格式不支援。`);
    if (!image.data || String(image.data).length > 5500000) throw new Error(`第 ${index + 1} 張圖片過大。`);
    totalLength += String(image.data).length;
  });
  if (totalLength > 12000000) throw new Error('圖片總大小超過 9MB，請減少張數或使用原始截圖。');
  enforceVisionDailyLimit_(properties);

  const model = properties.getProperty('GEMINI_MODEL') || 'gemini-3.5-flash-lite';
  const parts = [{ text: buildArkVisionPrompt_() }].concat(images.map(image => ({
    inlineData: { mimeType: image.mimeType, data: image.data }
  })));
  const schema = {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            symbol: { type: 'string', description: 'ETF 股票代號' },
            name: { type: 'string', description: 'ETF 中文名稱' },
            premiumPercent: { type: 'number', description: '折溢價百分比，保留正負號' },
            positionShares: { type: 'integer', description: '黃色的位階股數' },
            positionAmount: { type: 'integer', description: '黃色的位階布局金額' },
            riskShares: { type: 'integer', description: '灰色的風控股數' },
            riskAmount: { type: 'integer', description: '灰色的風控布局金額' }
          },
          required: ['symbol', 'name']
        }
      }
    },
    required: ['items']
  };
  const payload = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: schema
    }
  };
  const response = UrlFetchApp.fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': apiKey },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  const bodyText = response.getContentText();
  if (status < 200 || status >= 300) {
    let detail = bodyText;
    try { detail = JSON.parse(bodyText).error.message || bodyText; } catch (_) {}
    throw new Error(`Gemini API ${status}：${String(detail).slice(0, 240)}`);
  }
  const body = JSON.parse(bodyText);
  const text = (((body.candidates || [])[0] || {}).content || {}).parts;
  const jsonText = Array.isArray(text) ? text.map(part => part.text || '').join('') : '';
  if (!jsonText) throw new Error('Gemini 沒有回傳可用資料。');
  const parsed = JSON.parse(jsonText);
  const items = normalizeGeminiItems_(parsed.items || []);
  if (!items.length) throw new Error('Gemini 沒有辨識出 ETF。');
  return { ok: true, provider: 'gemini', model, detectedRows: items.length, items };
}

function analyzeHoldingImages_(request) {
  const properties = PropertiesService.getScriptProperties();
  const apiKey = properties.getProperty('GEMINI_API_KEY');
  const accessToken = properties.getProperty('VISION_ACCESS_TOKEN');
  if (!apiKey) throw new Error('Apps Script 尚未設定 GEMINI_API_KEY。');
  if (!accessToken) throw new Error('Apps Script 尚未設定 VISION_ACCESS_TOKEN。');
  if (!request.token || request.token !== accessToken) throw new Error('AI 辨識密碼不正確。');

  const images = Array.isArray(request.images) ? request.images.slice(0, 4) : [];
  if (!images.length) throw new Error('沒有收到圖片。');
  let totalLength = 0;
  images.forEach((image, index) => {
    if (!image || !/^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(String(image.mimeType || ''))) throw new Error(`第 ${index + 1} 張圖片格式不支援。`);
    if (!image.data || String(image.data).length > 5500000) throw new Error(`第 ${index + 1} 張圖片過大。`);
    totalLength += String(image.data).length;
  });
  if (totalLength > 12000000) throw new Error('圖片總大小超過 9MB，請減少張數或使用原始截圖。');
  enforceVisionDailyLimit_(properties);

  const model = properties.getProperty('GEMINI_MODEL') || 'gemini-3.5-flash-lite';
  const parts = [{ text: buildHoldingVisionPrompt_() }].concat(images.map(image => ({
    inlineData: { mimeType: image.mimeType, data: image.data }
  })));
  const schema = {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            symbol: { type: 'string', description: '股票或 ETF 代號' },
            name: { type: 'string', description: '股票或 ETF 名稱' },
            shares: { type: 'integer', description: '持有股數或庫存量' },
            costBasis: { type: 'number', description: '整筆持股的持有總成本，不是每股成本' }
          },
          required: ['symbol', 'name']
        }
      }
    },
    required: ['items']
  };
  const payload = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: schema
    }
  };
  const response = UrlFetchApp.fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': apiKey },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  const bodyText = response.getContentText();
  if (status < 200 || status >= 300) {
    let detail = bodyText;
    try { detail = JSON.parse(bodyText).error.message || bodyText; } catch (_) {}
    throw new Error(`Gemini API ${status}：${String(detail).slice(0, 240)}`);
  }
  const body = JSON.parse(bodyText);
  const text = (((body.candidates || [])[0] || {}).content || {}).parts;
  const jsonText = Array.isArray(text) ? text.map(part => part.text || '').join('') : '';
  if (!jsonText) throw new Error('Gemini 沒有回傳可用資料。');
  const parsed = JSON.parse(jsonText);
  const items = normalizeGeminiHoldingItems_(parsed.items || []);
  if (!items.length) throw new Error('Gemini 沒有辨識出持股。');
  return { ok: true, provider: 'gemini', model, detectedRows: items.length, items };
}

function buildHoldingVisionPrompt_() {
  return [
    '你正在辨識券商 App 的持股庫存或庫存損益截圖。多張圖片可能有重疊列，最後只保留每個股票或 ETF 一筆。',
    '逐列只讀取股票代號、名稱、持有股數、持有總成本。持有總成本是整筆部位的成本，不是每股成本。',
    '台股代號通常是 4 至 6 位數字，可能帶尾端英文字母；美股代號通常是 1 至 5 位英文字母。不要把欄位標題、幣別、日期或總計當成代號。',
    '不要辨識或回傳目前價格、市值、損益金額、報酬率；這些欄位將由系統使用即時價格計算。',
    '不要將目前市值誤填成持有總成本。看不清楚的欄位保留空值，不可補零或虛構資料。逐列掃描圖片中所有持股，僅回傳符合指定 JSON schema 的結果。'
  ].join('\n');
}

function normalizeGeminiHoldingItems_(rawItems) {
  const map = {};
  (rawItems || []).forEach(raw => {
    const symbol = String(raw.symbol || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^O(?=\d)/, '0');
    if (!/^(?:\d{4,6}[A-Z]?|[A-Z]{1,5})$/.test(symbol) || /^(?:TW|US|ETF|NAV|USD|TWD|TOTAL|QTY|PRICE|VALUE|SHARE|PCT|COST|PROFIT|LOSS|RSI|PNL|ARK)$/.test(symbol)) return;
    const sharesValue = integerOrNull_(raw.shares);
    const item = {
      symbol,
      name: String(raw.name || '').trim() || symbol,
      shares: sharesValue && sharesValue > 0 ? sharesValue : null,
      costBasis: numberOrNull_(raw.costBasis)
    };
    const old = map[symbol];
    if (!old) map[symbol] = item;
    else Object.keys(item).forEach(key => { if ((old[key] === null || old[key] === '') && item[key] !== null && item[key] !== '') old[key] = item[key]; });
  });
  return Object.keys(map).map(key => map[key]);
}

function buildArkVisionPrompt_() {
  return [
    '你正在辨識台灣券商 App 的「價值佈局」ETF 清單截圖。多張圖片可能有重疊列，最後只保留每個 ETF 一筆。',
    '辨識圖片中所有可見 ETF，不限固定清單。股票代號通常為 4 至 6 位數字，部分主動式或槓桿 ETF 會在尾端帶英文字母，例如 00981A、00631L。',
    '逐列讀取：股票代號與中文名稱；即時淨值下方紅色或綠色的折溢價%；位階股數欄上方黃色數字；位階布局金額欄上方黃色數字；同欄下方灰色的風控股數與風控布局金額。',
    '0 是合法值，不可因為是 0 而省略。不要把即時淨值當作布局金額，也不要把黃色與灰色數字交換。',
    '若兩張圖出現同一 ETF，合併為一筆並採用最清楚完整的數值。逐列掃描，不可只辨識既有或熟悉的 ETF，也不要生成圖片中不存在的 ETF。僅回傳符合指定 JSON schema 的結果。'
  ].join('\n');
}

function normalizeGeminiItems_(rawItems) {
  const names = {
    '0055':'元大MSCI金融','00960':'野村全球航運龍頭','00875':'國泰網路資安','0056':'元大高股息','0050':'元大台灣50',
    '00830':'國泰費城半導體','00631L':'元大台灣50正2','0052':'富邦科技','00911':'兆豐洲際半導體','0053':'元大電子',
    '006208':'富邦台50','0057':'富邦摩台','00988A':'主動統一全球創新','00913':'兆豐台灣晶圓製造','00935':'野村臺灣新科技50',
    '00947':'台新臺灣IC設計','00891':'中信關鍵半導體','00981A':'主動統一台股增長','00728':'第一金工業30','00690':'兆豐藍籌30',
    '00927':'群益半導體收益','00894':'中信小資高價30','00678':'群益那斯達克生技','00886':'永豐美國科技',
    '00926':'凱基全球菁英55','009802':'富邦旗艦50','00921':'兆豐龍頭等權重','00949':'復華日本龍頭','00646':'元大S&P500'
  };
  const map = {};
  (rawItems || []).forEach(raw => {
    let symbol = String(raw.symbol || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^O/, '0');
    if (symbol === '00631') symbol = '00631L';
    if (!/^\d{4,6}[A-Z]?$/.test(symbol)) return;
    const item = {
      symbol,
      name: names[symbol] || String(raw.name || '').trim() || symbol,
      premiumPercent: numberOrNull_(raw.premiumPercent),
      positionShares: integerOrNull_(raw.positionShares),
      positionAmount: integerOrNull_(raw.positionAmount),
      riskShares: integerOrNull_(raw.riskShares),
      riskAmount: integerOrNull_(raw.riskAmount)
    };
    const old = map[symbol];
    if (!old) map[symbol] = item;
    else Object.keys(item).forEach(key => { if ((old[key] === null || old[key] === '') && item[key] !== null) old[key] = item[key]; });
  });
  return Object.keys(map).map(key => map[key]);
}

function numberOrNull_(value) {
  if (value === null || value === '' || value === undefined) return null;
  const number = Number(String(value).replace(/[%,$，\s]/g, ''));
  return isFinite(number) ? number : null;
}

function integerOrNull_(value) {
  const number = numberOrNull_(value);
  return number === null ? null : Math.max(0, Math.round(number));
}

function enforceVisionDailyLimit_(properties) {
  const limit = Math.max(1, Number(properties.getProperty('VISION_DAILY_LIMIT') || 30));
  const day = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd');
  const key = `VISION_USAGE_${day}`;
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const used = Number(properties.getProperty(key) || 0);
    if (used >= limit) throw new Error(`今日 AI 辨識已達 ${limit} 次上限。`);
    properties.setProperty(key, String(used + 1));
  } finally {
    lock.releaseLock();
  }
}

function jsonOutput(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
