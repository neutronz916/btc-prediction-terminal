(function(){
 'use strict';
 const base='/api/market-data?type=';
 let candleCache=[],seenTrades=new Set(),busy=false,booted=false;
 const parseKline=k=>({t:+k[0],o:+k[1],h:+k[2],l:+k[3],c:+k[4],v:+k[5],q:+k[7],takerBuy:+k[9],closed:Date.now()>+k[0]+60000});
 async function get(type,timeout){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout||10000);
  try{const r=await fetch(base+type+'&_='+Date.now(),{cache:'no-store',signal:controller.signal});if(!r.ok)throw Error(type+' HTTP '+r.status);const j=await r.json();if(!j.ok)throw Error(j.error||type+' failed');return j}
  finally{clearTimeout(timer)}
 }
 async function poll(){
  if(busy)return;busy=true;
  try{
   const jobs=await Promise.allSettled([
    get(booted?'binance-recent-klines':'binance-klines',15000),
    get('binance-ticker',10000),get('binance-depth',10000),get('binance-trades',10000)
   ]);
   let changed=false,ticker=null,depth=null,trades=[];
   if(jobs[0].status==='fulfilled'&&Array.isArray(jobs[0].value.data)){
    const incoming=jobs[0].value.data.map(parseKline);
    if(!booted)candleCache=incoming;
    else for(const c of incoming){const i=candleCache.findIndex(x=>x.t===c.t);if(i>=0)candleCache[i]=c;else candleCache.push(c)}
    candleCache=candleCache.sort((a,b)=>a.t-b.t).slice(-1200);changed=true;
   }else if(jobs[0].status==='rejected')console.warn('Market bootstrap candles:',jobs[0].reason);
   if(jobs[1].status==='fulfilled')ticker=jobs[1].value.data;else console.warn('Market bootstrap ticker:',jobs[1].reason);
   if(jobs[2].status==='fulfilled')depth={...jobs[2].value.data,source:jobs[2].value.source};else console.warn('Market bootstrap depth:',jobs[2].reason);
   if(jobs[3].status==='fulfilled'&&Array.isArray(jobs[3].value.data)){
    for(const t of jobs[3].value.data){if(!seenTrades.has(t.id)){seenTrades.add(t.id);trades.push(t)}}
    if(seenTrades.size>5000)seenTrades=new Set(Array.from(seenTrades).slice(-2000));
   }else if(jobs[3].status==='rejected')console.warn('Market bootstrap trades:',jobs[3].reason);
   if(changed||ticker||depth||trades.length){
    window.dispatchEvent(new CustomEvent('btc-terminal-market-rest',{detail:{candles:changed?candleCache:undefined,ticker,depth,trades}}));
    const status=document.getElementById('wsstatus');
    if(status&&window.__btcTerminalSpot)status.textContent='Coinbase live · Binance REST data active';
   }
   booted=booted||candleCache.length>0;
  }catch(e){console.error('Market bootstrap failed',e)}
  finally{busy=false}
 }
 poll();setInterval(poll,4000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll()});
})();