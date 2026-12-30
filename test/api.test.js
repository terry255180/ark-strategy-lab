"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {normalizeArkItems,normalizeHoldingItems}=require("../lib/gemini");
const {calculateReturns,normalizeSymbols}=require("../lib/yahoo");
const returnsHandler=require("../api/returns");
const searchHandler=require("../api/search");
const {normalizeQuote}=searchHandler;
const visionHandler=require("../api/vision");
const marketSeasonalityHandler=require("../api/market-seasonality");

function responseRecorder(){return {statusCode:200,headers:{},payload:null,status(code){this.statusCode=code;return this;},setHeader(key,value){this.headers[key]=value;return this;},json(payload){this.payload=payload;return this;}};}
function yahooFixture(){
  const day=86400,start=Math.floor(Date.UTC(2022,0,3)/1000),timestamp=Array.from({length:1100},(_,index)=>start+index*day),close=timestamp.map((_,index)=>100+index*.1);
  return {chart:{result:[{timestamp,indicators:{quote:[{close}],adjclose:[{adjclose:close}]},events:{dividends:{},splits:{}}}]}};
}

test("Gemini ETF 結果會校正代號並合併",()=>{
  const rows=normalizeArkItems([{symbol:"00631",name:""},{symbol:"00631L",positionShares:1000}]);
  assert.equal(rows.length,1);assert.equal(rows[0].symbol,"00631L");assert.equal(rows[0].positionShares,1000);
});

test("新版 ETF 代號會補上中文名稱",()=>{
  const rows=normalizeArkItems([{symbol:"00678",name:""},{symbol:"009802",name:""},{symbol:"00646",name:""}]);
  assert.deepEqual(rows.map(row=>row.name),["群益那斯達克生技","富邦旗艦50","元大S&P500"]);
});

test("持股 OCR 只保留名稱、代號、股數與總成本",()=>{
  const rows=normalizeHoldingItems([{symbol:"O050",name:"元大台灣50",shares:"100",costBasis:"15000",currentPrice:200,marketValue:20000}]);
  assert.deepEqual(rows,[{symbol:"0050",name:"元大台灣50",shares:100,costBasis:15000}]);
});

test("Yahoo 報酬結果包含最新價格與三段期間",()=>{
  const item=calculateReturns("0050",yahooFixture());
  assert.ok(item.latestPrice>0);assert.equal(typeof item.return20D,"number");assert.deepEqual(Object.keys(item.return20DOffsets),["0","3","5","10","20"]);assert.equal(item.recentSeries.length,80);assert.match(item.recentSeries.at(-1).date,/^\d{4}-\d{2}-\d{2}$/);assert.match(item.return20DStart,/^\d{4}-\d{2}-\d{2}$/);assert.equal(typeof item.ytd,"number");assert.equal(typeof item.oneYear,"number");assert.equal(typeof item.threeYear,"number");
});

test("代號清理會去重並排除無效內容",()=>assert.deepEqual(normalizeSymbols("0050,0050,abc,00631L"),["0050","00631L"]));

test("Yahoo 台股搜尋結果會移除交易所尾碼",()=>assert.deepEqual(normalizeQuote({symbol:"2330.TW",longname:"台灣積體電路製造股份有限公司",quoteType:"EQUITY"}),{symbol:"2330",name:"台灣積體電路製造股份有限公司",exchangeSuffix:"TW",marketRegion:"TW",assetType:"STOCK"}));

test("已知 ETF 優先顯示中文名稱",()=>assert.equal(normalizeQuote({symbol:"0050.TW",longname:"Yuanta/P-shares Taiwan Top 50 ETF",quoteType:"ETF"}).name,"元大台灣50"));

test("00910 搜尋與持股辨識皆顯示中文名稱",()=>{
  assert.equal(normalizeQuote({symbol:"00910.TW",longname:"First Financial Space Satellite ETF",quoteType:"ETF"}).name,"第一金太空衛星");
  assert.equal(normalizeHoldingItems([{symbol:"00910",name:"First Financial Space Satellite ETF",shares:100,costBasis:2000}])[0].name,"第一金太空衛星");
});

test("股票名稱可經 search API 找到台股代號",async()=>{
  const originalFetch=global.fetch;global.fetch=async()=>({ok:true,json:async()=>({quotes:[{symbol:"2330.TW",longname:"台灣積體電路製造股份有限公司"}]})});
  try{const res=responseRecorder();await searchHandler({method:"GET",query:{q:"台積電"}},res);assert.equal(res.statusCode,200);assert.equal(res.payload.item.symbol,"2330");}finally{global.fetch=originalFetch;}
});

test("returns API 可取得並回傳行情",async()=>{
  const originalFetch=global.fetch;global.fetch=async()=>({ok:true,json:async()=>yahooFixture()});
  try{const res=responseRecorder();await returnsHandler({method:"GET",query:{symbols:"0050"}},res);assert.equal(res.statusCode,200);assert.equal(res.payload.ok,true);assert.equal(res.payload.items[0].symbol,"0050");assert.equal(res.payload.items[0].name,"元大台灣50");assert.ok(res.headers["Cache-Control"].includes("s-maxage=900"));}finally{global.fetch=originalFetch;}
});

test("歷年同月 API 會統計大盤漲跌機率",async()=>{
  const originalFetch=global.fetch,timestamp=[],close=[];
  for(let index=0;index<96;index++){timestamp.push(Math.floor(Date.UTC(2018+Math.floor(index/12),index%12,1)/1000));close.push(10000+index*50+(index%2?120:-80));}
  global.fetch=async()=>({ok:true,json:async()=>({chart:{result:[{timestamp,indicators:{quote:[{close}]}}]}})});
  try{const res=responseRecorder();await marketSeasonalityHandler({method:"GET",query:{month:"10"}},res);assert.equal(res.statusCode,200);assert.equal(res.payload.ok,true);assert.equal(res.payload.month,10);assert.ok(res.payload.caseCount>=5);assert.equal(Math.round(res.payload.upRate+res.payload.downRate),100);}finally{global.fetch=originalFetch;}
});

test("vision API 驗證密碼並正規化 Gemini 回應",async()=>{
  const originalFetch=global.fetch,originalKey=process.env.GEMINI_API_KEY,originalToken=process.env.VISION_ACCESS_TOKEN;
  process.env.GEMINI_API_KEY="test-key";process.env.VISION_ACCESS_TOKEN="test-token";
  global.fetch=async()=>({ok:true,text:async()=>JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify({items:[{symbol:"0050",name:"元大台灣50",shares:100,costBasis:15000,currentPrice:200}]})}]}}]})});
  try{
    const res=responseRecorder();
    await visionHandler({method:"POST",body:{action:"rebalanceVision",token:"test-token",images:[{mimeType:"image/jpeg",data:"AA=="}]}},res);
    assert.equal(res.statusCode,200);assert.equal(res.payload.ok,true);assert.deepEqual(res.payload.items,[{symbol:"0050",name:"元大台灣50",shares:100,costBasis:15000}]);
  }finally{
    global.fetch=originalFetch;
    if(originalKey===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=originalKey;
    if(originalToken===undefined)delete process.env.VISION_ACCESS_TOKEN;else process.env.VISION_ACCESS_TOKEN=originalToken;
  }
});

const {calculateMultiHorizonRs,rankTaiwanEtfs}=require("../lib/tw-etfs");
const etfRsTopHandler=require("../api/etf-rs-top");

function makeSeries(length,dailyRateFn){
  const start=Date.UTC(2026,0,2),series=[];
  let value=100;
  for(let i=0;i<length;i++){
    const date=new Date(start+i*86400000).toISOString().slice(0,10);
    if(i>0)value*=1+dailyRateFn(i);
    series.push({date,value});
  }
  return series;
}

test("calculateMultiHorizonRs 可正確計算 RS60 → RS40 → RS20 趨勢向上與 2x 槓桿校正",()=>{
  const bench=makeSeries(90,()=>0.001);
  // 築底轉強突破的 ETF：前 50 天弱於大盤、50~69 天略整理、近 20 天大幅領先 → RS60 < RS40 < RS20 且 RS20 > 100
  const breakout=makeSeries(90,(i)=>i<50?-0.003:i<70?-0.001:0.008);
  const res=calculateMultiHorizonRs(breakout,bench,1);
  assert.ok(res.rs20>res.rs40,`RS20 (${res.rs20}) 應高於 RS40 (${res.rs40})`);
  assert.ok(res.rs40>res.rs60,`RS40 (${res.rs40}) 應高於 RS60 (${res.rs60})`);
  assert.ok(res.rs20>100,`RS20 (${res.rs20}) 應大於 100`);
  assert.equal(res.isUptrend,true);
  assert.ok(res.rsSlope>0);

  // 2x 槓桿 ETF（每日報酬為大盤 2 倍）經 2x 校正後 RS20 應接近 100
  const doubleBench=makeSeries(90,()=>0.002);
  const levRes=calculateMultiHorizonRs(doubleBench,bench,2);
  assert.ok(Math.abs(levRes.rs20-100)<0.05,`2x 校正後 RS20 應接近 100，實得 ${levRes.rs20}`);
});

test("rankTaiwanEtfs 支援趨勢向上篩選與全部前 20 名排行並排除 0050",()=>{
  const items=[
    {symbol:"0050",rs20:120,rsSlope:10,isUptrend:true},
    {symbol:"0052",rs20:115,rsSlope:6,isUptrend:true},
    {symbol:"00881",rs20:118,rsSlope:-2,isUptrend:false},
    {symbol:"00935",rs20:112,rsSlope:4,isUptrend:true},
  ];
  const up=rankTaiwanEtfs(items,{mode:"uptrend",limit:20});
  assert.deepEqual(up.map(x=>x.symbol),["0052","00935"]);
  const all=rankTaiwanEtfs(items,{mode:"all",limit:20});
  assert.deepEqual(all.map(x=>x.symbol),["00881","0052","00935"]);
});

test("etf-rs-top API 會掃描台股 ETF 並回傳趨勢向上與全部前 20 名",async()=>{
  const originalFetch=global.fetch;
  const day=86400,start=Math.floor(Date.UTC(2026,0,2)/1000);
  const timestamp=Array.from({length:90},(_,i)=>start+i*day);
  const makeChart=(rateFn)=>{
    let v=100;
    const close=timestamp.map((_,i)=>{if(i>0)v*=1+rateFn(i);return Number(v.toFixed(4));});
    return {chart:{result:[{timestamp,indicators:{quote:[{close}],adjclose:[{adjclose:close}]},events:{dividends:{},splits:{}}}]}};
  };
  global.fetch=async(url)=>{
    if(url.includes("0050."))return {ok:true,json:async()=>makeChart(()=>0.001)};
    if(url.includes("0052.")||url.includes("00935."))return {ok:true,json:async()=>makeChart((i)=>i<50?-0.003:i<70?-0.001:0.009)};
    if(url.includes("0056."))return {ok:true,json:async()=>makeChart((i)=>i<60?0.005:0.0005)};
    return {ok:false,status:404};
  };
  try{
    const res=responseRecorder();
    await etfRsTopHandler({method:"GET"},res);
    assert.equal(res.statusCode,200);
    assert.equal(res.payload.ok,true);
    assert.equal(res.payload.benchmark.symbol,"0050");
    assert.equal(res.payload.uptrendCount,2);
    assert.deepEqual(res.payload.uptrendTop20.map(x=>x.symbol).sort(),["0052","00935"]);
    assert.equal(res.payload.allTop20.length,3);
    assert.equal(res.payload.allRanked.length,3);
    assert.ok(res.payload.allRanked[0].rs20>=res.payload.allRanked[1].rs20);
    assert.ok(res.headers["Cache-Control"].includes("s-maxage=1800"));
  }finally{
    global.fetch=originalFetch;
  }
});

