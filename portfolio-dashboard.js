"use strict";
(() => {
  const CFG = window.CONFIG?.portfolioSync || {
    encryptedUrl: "data/portfolio.enc.json",
    passphraseKey: "arkStrategyLab.portfolioPassphrase.v1",
    usInclude00830Key: "arkStrategyLab.portfolioUsInclude00830.v1",
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const money = (n) => {
    const v = Math.round(Number(n) || 0);
    return `${v < 0 ? "-" : ""}NT$${Math.abs(v).toLocaleString("zh-TW")}`;
  };
  const signedMoney = (n) => {
    const v = Math.round(Number(n) || 0);
    return `${v > 0 ? "+" : v < 0 ? "-" : ""}NT$${Math.abs(v).toLocaleString("zh-TW")}`;
  };
  const pctStr = (v, d = 2) => `${Number(v || 0).toFixed(d)}%`;
  const signedPct = (v, d = 2) =>
    `${Number(v || 0) > 0 ? "+" : ""}${Number(v || 0).toFixed(d)}%`;

  let cachedEnvelope = null;
  let decryptedPortfolio = null;

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function decryptEnvelope(envelope, passphrase) {
    if (!window.crypto?.subtle) {
      throw new Error("目前瀏覽器環境不支援 Web Crypto 解密（請透過 HTTPS 或 localhost 開啟）。");
    }
    const keyMat = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(passphrase),
      "PBKDF2",
      false,
      ["deriveKey"],
    );
    const key = await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: b64ToBytes(envelope.salt),
        iterations: Number(envelope.iterations) || 100000,
        hash: "SHA-256",
      },
      keyMat,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(envelope.iv) },
      key,
      b64ToBytes(envelope.ciphertext),
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  function getInclude00830() {
    const saved = localStorage.getItem(CFG.usInclude00830Key);
    return saved === null ? true : saved === "true";
  }

  function computeBuckets(portfolio, include00830) {
    const sum = portfolio.summary || {};
    const total = Number(sum.totalAssets) || 0;
    const holdings = Array.isArray(portfolio.holdings) ? portfolio.holdings : [];
    const targetDefs = Array.isArray(portfolio.targets)
      ? portfolio.targets
      : [
          { id: "CORE_TW", label: "台股大盤底倉", targetPct: 45, leverage: 1 },
          { id: "LEV2_TW", label: "台股正二引擎", targetPct: 30, leverage: 2 },
          { id: "CASH", label: "現金部位", targetPct: 15, leverage: 0 },
          { id: "US", label: "美股部位", targetPct: 5, leverage: 1 },
          { id: "SATELLITE", label: "衛星部位", targetPct: 5, leverage: 1 },
          { id: "LEGACY", label: "待清舊 ETF", targetPct: 0, leverage: 1 },
        ];

    const grouped = new Map(targetDefs.map((t) => [t.id, []]));
    for (const h of holdings) {
      let bucket = h.bucket || "LEGACY";
      if (h.symbol === "00830") bucket = include00830 ? "US" : "LEGACY";
      if (!grouped.has(bucket)) grouped.set(bucket, []);
      grouped.get(bucket).push(h);
    }

    const rows = targetDefs.map((def) => {
      const items = [...(grouped.get(def.id) || [])].sort(
        (a, b) => Number(b.marketValue) - Number(a.marketValue),
      );
      let actual = 0;
      if (def.id === "CASH") {
        actual = Number(sum.cashTwd) || 0;
      } else if (def.id === "US") {
        const usInd = Number(sum.usStockVal) || 0;
        const twUsEtfs = items.reduce((s, x) => s + (Number(x.marketValue) || 0), 0);
        actual = usInd + twUsEtfs;
        if (usInd > 0) {
          items.unshift({
            symbol: "US",
            name: "美股庫存（方舟折算台幣）",
            shares: null,
            currentPrice: null,
            marketValue: usInd,
            profitPercent: null,
            isVirtual: true,
          });
        }
      } else {
        actual = items.reduce((s, x) => s + (Number(x.marketValue) || 0), 0);
      }

      const targetAmt = Math.round((total * def.targetPct) / 100);
      const actualPct = total > 0 ? (actual / total) * 100 : 0;
      const diffAmt = actual - targetAmt;
      const diffPct = actualPct - def.targetPct;
      return { ...def, items, actual, targetAmt, actualPct, diffAmt, diffPct };
    });

    const targetExposure =
      rows.reduce((s, r) => s + r.targetPct * (r.leverage ?? 1), 0) / 100;
    const actualExposure =
      total > 0
        ? rows.reduce((s, r) => s + r.actual * (r.leverage ?? 1), 0) / total
        : 0;

    let totalExcess = 0;
    let totalShortfall = 0;
    for (const r of rows) {
      if (r.diffAmt > 0) totalExcess += r.diffAmt;
      else totalShortfall += Math.abs(r.diffAmt);
    }

    return { total, rows, targetExposure, actualExposure, totalExcess, totalShortfall };
  }

  function statusClass(row) {
    if (row.id === "LEGACY") return row.actual > 0 ? "warn" : "ok";
    if (Math.abs(row.diffPct) <= 1.5) return "ok";
    if (row.diffAmt < 0) return "short";
    return "over";
  }

  function statusTag(row) {
    if (row.id === "LEGACY") return row.actual > 0 ? "待轉倉" : "已清空";
    if (Math.abs(row.diffPct) <= 1.5) return "接近達標";
    return row.diffAmt < 0 ? "低配待補" : "超額可撥";
  }

  function renderLocked(message = "") {
    const body = $("portfolioDashboardBody");
    const badge = $("portfolioSyncBadge");
    if (!body) return;
    const asOf = cachedEnvelope?.asOfDate ? `加密快照 ${cachedEnvelope.asOfDate}` : "尚未載入";
    if (badge) {
      badge.textContent = `${asOf} · 已鎖定`;
      badge.className = "badge neutral";
    }
    body.innerHTML = `
      <div class="portfolio-lock-box">
        <div>
          <strong>私人實際金額與 22 檔庫存已透過 AES-256-GCM 加密保護</strong>
          <p>上方圓餅圖免密碼顯示純百分比；首次輸入本機解密密碼後會自動記住（僅存於此裝置瀏覽器），之後執行「更新庫存」或「日期復盤」即自動同步實際金額與調節計算機。</p>
        </div>
        <form id="portfolioUnlockForm" class="portfolio-unlock-form">
          <input id="portfolioPassInput" type="password" autocomplete="current-password" placeholder="請輸入庫存解密密碼" required />
          <button type="submit" class="button primary">解鎖並同步</button>
        </form>
        ${message ? `<p class="portfolio-msg error">${esc(message)}</p>` : ""}
      </div>
    `;
    $("portfolioUnlockForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const pass = ($("portfolioPassInput")?.value || "").trim();
      if (!pass) return;
      await unlockWithPassphrase(pass, true);
    });
  }

  function renderDashboard() {
    const body = $("portfolioDashboardBody");
    const badge = $("portfolioSyncBadge");
    if (!body || !decryptedPortfolio) return;

    const include00830 = getInclude00830();
    const calc = computeBuckets(decryptedPortfolio, include00830);
    const s = decryptedPortfolio.summary || {};
    const coreRow = calc.rows.find((r) => r.id === "CORE_TW");
    const lev2Row = calc.rows.find((r) => r.id === "LEV2_TW");
    const cashRow = calc.rows.find((r) => r.id === "CASH");
    const expDiff = calc.actualExposure - calc.targetExposure;

    if (badge) {
      badge.textContent = `已解鎖 ${decryptedPortfolio.asOfDate || ""} · ${decryptedPortfolio.holdings?.length || 0} 檔`;
      badge.className = "badge buy";
    }

    const rowHtml = calc.rows
      .map((r) => {
        const cls = statusClass(r);
        const barMax = Math.max(50, r.targetPct + 10, r.actualPct + 5);
        const fillW = Math.min(100, (r.actualPct / barMax) * 100);
        const markerL = Math.min(100, (r.targetPct / barMax) * 100);
        const itemsHtml = r.items.length
          ? `<details class="portfolio-bucket-details">
              <summary>展開明細（${r.items.length} 項）</summary>
              <div class="portfolio-items-table-wrap">
                <table class="portfolio-items-table">
                  <thead><tr><th>代號</th><th>名稱</th><th>股數</th><th>現價</th><th>市值</th><th>佔總資產</th><th>報酬率</th></tr></thead>
                  <tbody>
                    ${r.items
                      .map((item) => {
                        const w = calc.total > 0 ? (Number(item.marketValue) / calc.total) * 100 : 0;
                        const ret =
                          item.profitPercent == null
                            ? "—"
                            : `<span class="${Number(item.profitPercent) >= 0 ? "pos" : "neg"}">${signedPct(item.profitPercent)}</span>`;
                        return `<tr>
                          <td><strong>${esc(item.symbol)}</strong></td>
                          <td>${esc(item.name)}</td>
                          <td>${item.shares == null ? "—" : Number(item.shares).toLocaleString("zh-TW")}</td>
                          <td>${item.currentPrice == null ? "—" : Number(item.currentPrice).toLocaleString("zh-TW")}</td>
                          <td><strong>${money(item.marketValue)}</strong></td>
                          <td>${pctStr(w)}</td>
                          <td>${ret}</td>
                        </tr>`;
                      })
                      .join("")}
                  </tbody>
                </table>
              </div>
            </details>`
          : "";

        return `
          <div class="portfolio-row ${cls}">
            <div class="portfolio-row-top">
              <div class="portfolio-row-title">
                <strong>${esc(r.label)}</strong>
                <span class="portfolio-tag ${cls}">${statusTag(r)}</span>
                <small>${esc(r.note || "")}</small>
              </div>
              <div class="portfolio-row-nums">
                <div><span>實際 / 目標</span><strong>${pctStr(r.actualPct)} <small>/ ${r.targetPct}%</small></strong></div>
                <div><span>實際金額</span><strong>${money(r.actual)}</strong></div>
                <div><span>目標金額</span><strong>${money(r.targetAmt)}</strong></div>
                <div><span>金額差距</span><strong class="diff ${cls}">${signedMoney(r.diffAmt)}</strong></div>
                <div><span>比例差距</span><strong class="diff ${cls}">${signedPct(r.diffPct)}</strong></div>
              </div>
            </div>
            <div class="portfolio-bar-track" title="實際 ${pctStr(r.actualPct)} vs 目標 ${r.targetPct}%">
              <div class="portfolio-bar-fill ${cls}" style="width:${fillW.toFixed(1)}%"></div>
              ${r.targetPct > 0 ? `<div class="portfolio-bar-marker" style="left:${markerL.toFixed(1)}%"></div>` : ""}
            </div>
            ${itemsHtml}
          </div>
        `;
      })
      .join("");

    body.innerHTML = `
      <div class="portfolio-toolbar">
        <div class="portfolio-meta">
          <span>台股 CSV：<strong>${esc(decryptedPortfolio.csvDate || "—")}</strong></span>
          <span>現金／美股：<strong>${esc(decryptedPortfolio.reviewDate || "—")}</strong></span>
          <span>更新時間：<strong>${new Date(decryptedPortfolio.updatedAt).toLocaleString("zh-TW", { hour12: false })}</strong></span>
        </div>
        <div class="portfolio-actions">
          <label class="portfolio-check"><input id="portfolioToggle00830" type="checkbox" ${include00830 ? "checked" : ""} />00830 計入美股 5%</label>
          <button id="portfolioRefreshBtn" type="button" class="button secondary">重新同步庫存</button>
          <button id="portfolioLockBtn" type="button" class="button ghost">鎖定／清除密碼</button>
        </div>
      </div>

      <div class="portfolio-kpis">
        <div class="portfolio-kpi">
          <span>總資產（TWD）</span>
          <strong>${money(calc.total)}</strong>
          <small>台股 ${money(s.twStockVal)} · 美股 ${money(s.usStockVal)} · 現金 ${money(s.cashTwd)}</small>
        </div>
        <div class="portfolio-kpi">
          <span>實質大盤曝險倍數</span>
          <strong>${calc.actualExposure.toFixed(2)}x</strong>
          <small>目標常態 ${calc.targetExposure.toFixed(2)}x（差 ${expDiff >= 0 ? "+" : ""}${expDiff.toFixed(2)}x）</small>
        </div>
        <div class="portfolio-kpi">
          <span>核心 45% ／ 正二 30%</span>
          <strong>${coreRow ? pctStr(coreRow.actualPct, 1) : "—"} ／ ${lev2Row ? pctStr(lev2Row.actualPct, 1) : "—"}</strong>
          <small>核心差 ${coreRow ? signedMoney(coreRow.diffAmt) : "—"} · 正二差 ${lev2Row ? signedMoney(lev2Row.diffAmt) : "—"}</small>
        </div>
        <div class="portfolio-kpi">
          <span>待轉資金 vs 總缺口</span>
          <strong>${money(calc.totalExcess)}</strong>
          <small>總缺口 ${money(calc.totalShortfall)} · 現金 ${cashRow ? pctStr(cashRow.actualPct, 1) : "—"}</small>
        </div>
      </div>

      <div class="portfolio-rows">${rowHtml}</div>
    `;

    $("portfolioToggle00830")?.addEventListener("change", (e) => {
      localStorage.setItem(CFG.usInclude00830Key, String(e.target.checked));
      renderDashboard();
    });
    $("portfolioRefreshBtn")?.addEventListener("click", () => loadAndSync(true));
    $("portfolioLockBtn")?.addEventListener("click", () => {
      localStorage.removeItem(CFG.passphraseKey);
      decryptedPortfolio = null;
      renderLocked("已鎖定並清除本機解密密碼。");
    });
  }

  async function unlockWithPassphrase(passphrase, persist) {
    if (!cachedEnvelope) {
      await fetchEnvelope();
    }
    if (!cachedEnvelope) {
      renderLocked("找不到雲端加密庫存檔 data/portfolio.enc.json。");
      return false;
    }
    try {
      const data = await decryptEnvelope(cachedEnvelope, passphrase);
      decryptedPortfolio = data;
      if (persist) localStorage.setItem(CFG.passphraseKey, passphrase);
      renderDashboard();
      window.RebalanceCalculator?.syncEncryptedPortfolio?.(data);
      return true;
    } catch (_) {
      if (persist) {
        renderLocked("解密失敗：密碼不正確或加密檔格式異常，請再試一次。");
      } else {
        localStorage.removeItem(CFG.passphraseKey);
        renderLocked("本機記住的密碼已失效，請重新輸入最新解密密碼。");
      }
      return false;
    }
  }

  async function fetchEnvelope() {
    if (location.protocol === "file:") {
      renderLocked("請從 https://ark-strategy-lab.vercel.app/ 或本機伺服器開啟以載入加密庫存。");
      return null;
    }
    const url = `${CFG.encryptedUrl}?t=${Date.now()}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    cachedEnvelope = await res.json();
    return cachedEnvelope;
  }

  async function loadAndSync(showFeedback = false) {
    const badge = $("portfolioSyncBadge");
    if (badge && showFeedback) {
      badge.textContent = "同步加密庫存中…";
      badge.className = "badge neutral";
    }
    try {
      await fetchEnvelope();
      const savedPass = (localStorage.getItem(CFG.passphraseKey) || "").trim();
      if (savedPass) {
        await unlockWithPassphrase(savedPass, false);
      } else {
        renderLocked();
      }
    } catch (err) {
      if (badge) {
        badge.textContent = "庫存載入失敗";
        badge.className = "badge warning";
      }
      const body = $("portfolioDashboardBody");
      if (body && !decryptedPortfolio) {
        body.innerHTML = `<p class="note">無法讀取加密庫存檔（${esc(err?.message || err)}）。</p>`;
      }
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (!$("portfolioSection")) return;
    loadAndSync(false);
    $("syncBtn")?.addEventListener("click", () => loadAndSync(true));
    window.PortfolioDashboard = { loadAndSync, unlockWithPassphrase, getData: () => decryptedPortfolio };
  });
})();
