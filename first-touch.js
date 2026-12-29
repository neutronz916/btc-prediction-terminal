(()=>{'use strict';
const $=id=>document.getElementById(id),KEY='btcpt-first-touch-v1',STEP=40,ROUND=300,SETTLE_WAIT=65000;
const money=n=>Number.isFinite(n)?'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';
const time=t=>new Date(t).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});
const date=t=>new Date(t).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const parse=x=>{if(Array.isArray(x))return x;try{return JSON.parse(x||'[]')}catch{return[]}};
let rounds=load(),active=null,lastFetch=0,lastResolve=0,lastPersist=0,busy=false;
function load(){try{return JSON.parse(localStorage.getItem(KEY)||'[]')}catch{return[]}}
function save(){try{localStorage.setItem(KEY,JSON.stringify(rounds.slice(-1000)))}catch{}}
function status(s,c=''){const e=$('ft-status');if(e){e.textContent=s;e.className='pill '+c}}
function slot(now=Date.now()){const n=Math.floor(now/1000);return n-n%ROUND}
async function eventFor(start){
 const slug='btc-updown-5m-'+start,urls=[
  'https://gamma-api.polymarket.com/events/slug/'+encodeURIComponent(slug),
  'https://gamma-api.polymarket.com/events?slug='+encodeURIComponent(slug),
  'https://gamma-api.polymarket.com/events/keyset?slug='+encodeURIComponent(slug)
 ];
 let last='not found';
 for(const url of urls){
  try{
   const res=await fetch(url,{cache:'no-store',headers:{'Accept':'application/json'}});
   if(!res.ok){last='HTTP '+res.status;continue}
   const d=await res.json();
   const ev=Array.isArray(d)?d[0]:(d&&Array.isArray(d.events)?d.events[0]:d);
   if(ev&&((ev.slug===slug)||ev.eventMetadata||ev.event_metadata||Array.isArray(ev.markets)))return ev;
  }catch(e){last=String(e&&e.message||e)}
 }
 throw Error('Gamma lookup '+last);
}
function eventMeta(ev){
 const candidates=[ev&&ev.eventMetadata,ev&&ev.event_metadata,ev&&ev.metadata,
  ev&&ev.markets&&ev.markets[0]&&ev.markets[0].eventMetadata,
  ev&&ev.markets&&ev.markets[0]&&ev.markets[0].event_metadata];
 for(let m of candidates){
  if(typeof m==='string'){try{m=JSON.parse(m)}catch{m=null}}
  if(m&&typeof m==='object')return m;
 }
 return {};
}
function makeRound(start,spot,tick){return{key:String(start),slug:'btc-updown-5m-'+start,start:start*1000,end:(start+ROUND)*1000,base:null,spotAtCapture:spot,baseTick:tick,upTarget:null,downTarget:null,signal:null,touchPrice:null,touchTime:null,winner:null,correct:null,settled:false,finalized:false,priceSamples:[],late:Date.now()-start*1000>2500,createdAt:Date.now()}}
async function attach(r){
 // Use same-origin Vercel proxy for Polymarket's official Chainlink reference strike.
 try{
  const start=Math.floor(r.start/1000);
  const response=await fetch('/api/polymarket/strike?start='+start,{cache:'no-store'});
  const proxy=await response.json();
  if(response.ok&&proxy&&proxy.ok&&Number.isFinite(Number(proxy.openPrice))&&Number(proxy.openPrice)>0){
   r.pmTarget=Number(proxy.openPrice);r.base=r.pmTarget;r.upTarget=r.base+STEP;r.downTarget=r.base-STEP;
   r.referenceSource=proxy.source||'Polymarket official Chainlink reference';r.strikeFetchedAt=Date.now();r.strikeError=null;
   save();return;
  }
  r.strikeError=(proxy&&proxy.error)||('Vercel strike API HTTP '+response.status);
 }catch(e){r.strikeError='Vercel API unavailable: '+String(e&&e.message||e)}
 // Retain Gamma and browser fallback for local/GitHub Pages preview.
 try{
  const ev=await eventFor(Math.floor(r.start/1000));
  if(ev){
   const m=(ev.markets||[])[0]||{};
   r.pmEventId=ev.id||null;r.question=ev.title||m.question||null;r.conditionId=m.conditionId||m.condition_id||null;r.pmMarketId=m.id||null;r.pmDescription=ev.description||m.description||null;r.pmOutcomes=parse(m.outcomes);r.pmOutcomePrices=parse(m.outcomePrices);r.pmClosed=!!m.closed;r.pmSlug=ev.slug||r.slug;
   const meta=eventMeta(ev);
   const strike=Number(meta.priceToBeat??ev.priceToBeat??m.priceToBeat);
   if(Number.isFinite(strike)&&strike>0){
    r.pmTarget=strike;r.base=strike;r.upTarget=strike+STEP;r.downTarget=strike-STEP;
    r.referenceSource='Polymarket official Chainlink priceToBeat';r.strikeFetchedAt=Date.now();r.strikeError=null;
   }else{r.marketLookup='Gamma event found; priceToBeat not published yet'}
  }else{r.marketLookup='Gamma event not indexed yet'}
 }catch(e){r.marketLookup='Gamma lookup failed: '+String(e&&e.message||e)}
 // Fallback to Polymarket's web crypto-price endpoint if Gamma has not exposed the strike yet.
 if(!Number.isFinite(r.base)){
  try{
   const q=new URLSearchParams({symbol:'BTC',variant:'fiveminute',eventStartTime:new Date(r.start).toISOString(),endDate:new Date(r.end).toISOString()});
   const url='https://polymarket.com/api/crypto/crypto-price?'+q.toString();r.strikeRequestUrl=url;
   const p=await fetch(url,{method:'GET',mode:'cors',credentials:'omit',cache:'no-store',headers:{'Accept':'application/json'}});
   r.strikeHttpStatus=p.status;const raw=await p.text();let d;
   try{d=JSON.parse(raw)}catch(e){throw new Error('HTTP '+p.status+' non-JSON response: '+raw.slice(0,100))}
   const v=Number(d.openPrice);
   if(p.ok&&Number.isFinite(v)&&v>0){
    r.pmTarget=v;r.base=v;r.upTarget=v+STEP;r.downTarget=v-STEP;
    r.referenceSource='Polymarket official BTC openPrice';r.strikeFetchedAt=Date.now();r.strikeError=null;
   }else{r.strikeError='Polymarket price endpoint HTTP '+p.status+'; openPrice unavailable'}
  }catch(e){r.strikeError=String(e&&e.message||e)}
 }
 save();
}
function recordSample(r,p,t){
 if(!Number.isFinite(p)||t<r.start||t>r.end)return;
 const last=r.priceSamples[r.priceSamples.length-1];
 if(!last||t-last.t>=900){r.priceSamples.push({t,p});if(r.priceSamples.length>360)r.priceSamples.shift()}
}
function recalculateTouch(r){
 r.signal=null;r.touchPrice=null;r.touchTime=null;r.touchLagMs=null;
 if(!Number.isFinite(r.base))return;
 r.upTarget=r.base+STEP;r.downTarget=r.base-STEP;
 for(const sample of r.priceSamples||[]){
  if(sample.p>=r.upTarget){r.signal='UP';r.touchPrice=sample.p;r.touchTime=sample.t;break}
  if(sample.p<=r.downTarget){r.signal='DOWN';r.touchPrice=sample.p;r.touchTime=sample.t;break}
 }
 if(r.touchTime)r.touchLagMs=r.touchTime-r.start;
}
async function resolve(r){
 if(r.settled||Date.now()<r.end+SETTLE_WAIT)return;
 try{
  // Refresh official strike only after the market has had time to publish its final reference.
  await attach(r);
  if(!Number.isFinite(r.base))return;
  recalculateTouch(r);
  const ev=await eventFor(Math.floor(r.start/1000));if(!ev)return;
  const m=(ev.markets||[])[0]||{},out=parse(m.outcomes),prices=parse(m.outcomePrices);
  let i=out.findIndex((x,j)=>+prices[j]>=.99);if(i<0)return;
  const w=String(out[i]||'').toUpperCase();if(!['UP','DOWN'].includes(w))return;
  r.winner=w;r.settled=true;r.finalized=true;r.correct=!!r.signal&&r.signal===w;
  r.resolvedAt=Date.now();r.pmClosed=!!m.closed;save();
 }catch{}
}
function render(){const now=Date.now(),feed=window.__btcTerminalSpot||{},spot=feed.price,tick=feed.tick,s=slot(now);
if(!active||active.key!==String(s)){active=rounds.find(r=>r.key===String(s))||null;if(!active&&Number.isFinite(spot)){active=makeRound(s,spot,tick||now);rounds.unshift(active);rounds=rounds.slice(0,1000);save();attach(active)}}
if(!active){status('WAITING FOR COINBASE','warn');return}
if(Number.isFinite(spot)&&now>=active.start&&now<=active.end){
 if(active.lastSeenAt&&now-active.lastSeenAt>2500)active.trackingGap=true;
 recordSample(active,spot,tick||now);
}
active.lastSeenAt=now;
if(now-lastPersist>1000){lastPersist=now;save()}
if(now>=active.end&&!active.provisional){active.provisional=true;active.provisionalAt=now;save()}
if(now>=active.end+SETTLE_WAIT&&!active.finalized&&now-lastResolve>5000){lastResolve=now;rounds.filter(r=>now>=r.end+SETTLE_WAIT&&!r.finalized).slice(0,3).forEach(resolve)}
if((!active.question||now-lastFetch>5000)&&!busy){lastFetch=now;busy=true;attach(active).finally(()=>busy=false)}
$('ft-base').textContent=money(active.base);$('ft-round').textContent=date(active.start)+' · '+Math.max(0,Math.ceil((active.end-now)/1000))+'s left'+(active.late?' · late baseline':'')+(active.trackingGap?' · tracking gap (excluded)':'')+(active.base===null?' · waiting for official strike':now>=active.end&&!active.finalized?' · provisional; verifying in 65s':'');
$('ft-up-target').textContent=money(active.upTarget);$('ft-down-target').textContent=money(active.downTarget);
$('ft-up-gap').textContent=Number.isFinite(spot)&&Number.isFinite(active.upTarget)?money(Math.max(0,active.upTarget-spot))+' to go':'Waiting for strike';$('ft-down-gap').textContent=Number.isFinite(spot)&&Number.isFinite(active.downTarget)?money(Math.max(0,spot-active.downTarget))+' to go':'Waiting for strike';
$('ft-signal').textContent=active.signal||(now>=active.end?'PROVISIONAL · VERIFYING':'WATCHING');$('ft-signal').className='metric '+(active.signal==='UP'?'positive':active.signal==='DOWN'?'negative':'');
$('ft-touch-time').textContent=active.touchTime?'Touched '+time(active.touchTime)+' at '+money(active.touchPrice):active.base===null?'Strike unavailable: '+(active.strikeError||active.marketLookup||'retrying official Polymarket data'):'Waiting for either $40 target';
$('ft-winner').textContent=active.winner||'PENDING';$('ft-winner').className='metric '+(active.winner==='UP'?'positive':active.winner==='DOWN'?'negative':'');$('ft-market').textContent=(active.question||active.slug)+' · '+(active.referenceSource||active.strikeError||'official strike pending')+(active.trackingGap?' · tracking gap; round excluded from accuracy':'');
const done=rounds.filter(r=>r.settled&&r.signal&&r.referenceSource&&!r.late&&!r.trackingGap),wins=done.filter(r=>r.correct).length,loss=done.length-wins;
$('ft-resolved').textContent=done.length;$('ft-accuracy').textContent=done.length?(wins/done.length*100).toFixed(1)+'%':'—';$('ft-record').textContent=wins+' correct · '+loss+' incorrect';$('ft-count').textContent=rounds.length+' captured';
status(active.settled?'ROUND VERIFIED':now>=active.end&&!active.finalized?'VERIFYING · 65S':active.signal?'FIRST TOUCH '+active.signal:active.base===null?'STRIKE UNAVAILABLE':now>=active.end?'ROUND ENDED · NO TOUCH':'LIVE · COLLECTING',active.settled?'good':now>=active.end&&!active.finalized?'warn':active.signal==='UP'?'good':active.signal==='DOWN'?'bad':'warn');
$('ft-history').innerHTML=rounds.slice(0,12).map(r=>'<div class="logrow"><span class="small">'+date(r.start)+'</span><div><b class="'+(r.signal==='UP'?'positive':r.signal==='DOWN'?'negative':'neutral')+'">'+(r.signal||'NO TOUCH')+'</b> · '+money(r.base)+' → '+(r.touchPrice?money(r.touchPrice):'—')+'<div class="small">'+(r.question||r.slug)+(r.late?' · late baseline':'')+'</div></div><span>'+(r.settled?'<b class="'+(r.correct?'positive':'negative')+'">'+r.winner+' · '+(r.correct?'WIN':'LOSS')+'</b>':'<span class="pill">PENDING</span>')+'</span></div>').join('')||'<div class="small">No rounds captured yet.</div>';
}
setInterval(render,250);render();
})();