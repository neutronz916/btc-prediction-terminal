(()=>{'use strict';
let lastDisplayedSpot=null,livePriceDirection='flat';
const $=id=>document.getElementById(id),KEY='btcpt-first-touch-v1',STEP=40,ROUND=300,SETTLE_WAIT=65000;
const money=n=>Number.isFinite(n)?'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';
const time=t=>new Date(t).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});
const date=t=>new Date(t).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const parse=x=>{if(Array.isArray(x))return x;try{return JSON.parse(x||'[]')}catch{return[]}};
let rounds=load(),active=null,lastFetch=0,lastResolve=0,lastPersist=0,busy=false;
function load(){try{return JSON.parse(localStorage.getItem(KEY)||'[]')}catch{return[]}}
function save(){try{localStorage.setItem(KEY,JSON.stringify(rounds.slice(-1000)))}catch{}}
function status(s,c=''){const e=$('ft-status');if(e){e.textContent=s;e.className='pill '+c}}
function paintTouch(r){if(!r||!r.signal)return;const now=Date.now();const signal=$('ft-signal'),when=$('ft-touch-time');if(signal){signal.textContent=r.signal;signal.className='metric '+(r.signal==='UP'?'positive':'negative')}if(when)when.textContent='Touched '+time(r.touchTime)+' at '+money(r.touchPrice)+(Number.isFinite(r.detectionLatencyMs)?' · detected in '+r.detectionLatencyMs+'ms':'');status('FIRST TOUCH '+r.signal,r.signal==='UP'?'good':'bad')}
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
function retryDelay(attempt){
 if(attempt<=6)return 5000;
 if(attempt<=12)return 15000;
 return 30000;
}
async function attach(r,force=false){
 if(!r)return false;
 const start=Math.floor(r.start/1000);
 if(!force&&r.strikeVerified&&r.strikeWindow===start)return true;
 const shared=window.__btcTerminalPolymarketStrike;
 if(!shared||shared.verified!==true||Number(shared.start)!==start||!Number.isFinite(Number(shared.price))){
  r.strikeError='Waiting for main terminal to confirm this round\'s Polymarket strike';
  r.nextStrikeRetryAt=Date.now()+1000;
  return false;
 }
 const base=Number(shared.price);
 if(!Number.isFinite(base)||base<=0)return false;
 r.pmTarget=base;r.base=base;r.upTarget=base+STEP;r.downTarget=base-STEP;
 r.strikeVerified=true;r.strikeProvisional=false;r.strikeWindow=start;
 r.referenceSource=shared.source||'Polymarket confirmed active-round strike';
 r.strikeFetchedAt=shared.updatedAt||Date.now();r.strikeError=null;r.nextStrikeRetryAt=null;
 const live=window.__btcTerminalSpot;
 if(live&&Number.isFinite(live.price)&&String(slot(live.tick||Date.now()))===r.key){
  const before=r.signal;recordSample(r,live.price,live.tick||Date.now());detectLiveTouch(r,live.price,live.tick||Date.now());
  if(!before&&r.signal)paintTouch(r);
 }
 save();return true;
}
function recordSample(r,p,t){
 if(!Number.isFinite(p)||t<r.start||t>r.end)return;
 const last=r.priceSamples[r.priceSamples.length-1];
 if(!last||t-last.t>=900){r.priceSamples.push({t,p});if(r.priceSamples.length>360)r.priceSamples.shift()}
}
function recalculateTouch(r){
 r.signal=null;r.touchPrice=null;r.touchTime=null;r.touchLagMs=null;
 if(!Number.isFinite(r.base)||!r.strikeVerified)return;
 r.upTarget=r.base+STEP;r.downTarget=r.base-STEP;
 for(const sample of r.priceSamples||[]){
  if(sample.p>=r.upTarget){r.signal='UP';r.touchPrice=sample.p;r.touchTime=sample.t;break}
  if(sample.p<=r.downTarget){r.signal='DOWN';r.touchPrice=sample.p;r.touchTime=sample.t;break}
 }
 if(r.touchTime)r.touchLagMs=r.touchTime-r.start;
}
function detectLiveTouch(r,p,t){
 if(r.signal||!r.strikeVerified||!Number.isFinite(r.base)||!Number.isFinite(p)||t<r.start||t>r.end)return;
 const up=r.base+STEP,down=r.base-STEP;
 if(p>=up){r.signal='UP';r.touchPrice=p;r.touchTime=t;r.touchLagMs=t-r.start;r.status='FIRST TOUCH UP';r.detectedAt=Date.now();r.detectionLatencyMs=Math.max(0,r.detectedAt-t);save()}
 else if(p<=down){r.signal='DOWN';r.touchPrice=p;r.touchTime=t;r.touchLagMs=t-r.start;r.status='FIRST TOUCH DOWN';r.detectedAt=Date.now();r.detectionLatencyMs=Math.max(0,r.detectedAt-t);save()}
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
if(!active||active.key!==String(s)){
 active=rounds.find(r=>r.key===String(s))||null;
 if(active){
  // Discard any strike saved by an older app version; reload it from the shared, verified feed.
  active.base=null;active.pmTarget=null;active.upTarget=null;active.downTarget=null;
  active.strikeVerified=false;active.strikeProvisional=false;active.strikeWindow=null;
  active.signal=null;active.touchPrice=null;active.touchTime=null;active.detectionLatencyMs=null;
 }
 if(!active&&Number.isFinite(spot)){
  active=makeRound(s,spot,tick||now);rounds.unshift(active);rounds=rounds.slice(0,1000);save();
 }
 if(active)attach(active,true);
}
if(!active){status('WAITING FOR COINBASE','warn');return}
if(Number.isFinite(spot)&&now>=active.start&&now<=active.end){
 if(active.lastSeenAt&&now-active.lastSeenAt>2500)active.trackingGap=true;
 recordSample(active,spot,tick||now);
 detectLiveTouch(active,spot,tick||now);
}
active.lastSeenAt=now;
if(now-lastPersist>1000){lastPersist=now;save()}
if(now>=active.end&&!active.provisional){active.provisional=true;active.provisionalAt=now;save()}
if(now>=active.end+SETTLE_WAIT&&!active.finalized&&now-lastResolve>5000){lastResolve=now;rounds.filter(r=>now>=r.end+SETTLE_WAIT&&!r.finalized).slice(0,3).forEach(resolve)}
if((!Number.isFinite(active.base)||!active.strikeVerified)&&!busy&&now>=(active.nextStrikeRetryAt||0)){lastFetch=now;attach(active,true)}
if(Number.isFinite(spot)){
 if(Number.isFinite(lastDisplayedSpot)&&Math.abs(spot-lastDisplayedSpot)>=0.005)livePriceDirection=spot>lastDisplayedSpot?'up':'down';
 lastDisplayedSpot=spot;
}
const liveEl=$('ft-live-price');
liveEl.textContent=money(spot)+(livePriceDirection==='up'?' ↑':livePriceDirection==='down'?' ↓':'');
liveEl.className='metric '+(livePriceDirection==='up'?'ft-live-up':livePriceDirection==='down'?'ft-live-down':'ft-live-flat');
$('ft-live-price-time').textContent=Number.isFinite(spot)?'Coinbase BTC-USD · '+(livePriceDirection==='up'?'RISING':livePriceDirection==='down'?'FALLING':'LIVE')+' · '+(tick?time(tick):'live'):'Waiting for Coinbase feed';$('ft-base').textContent=money(active.base);$('ft-round').textContent=date(active.start)+' · '+Math.max(0,Math.ceil((active.end-now)/1000))+'s left'+(active.late?' · late baseline':'')+(active.trackingGap?' · tracking gap (excluded)':'')+(active.base===null?' · waiting for official strike':now>=active.end&&!active.finalized?' · provisional; verifying in 65s':'');
$('ft-up-target').textContent=money(active.upTarget);$('ft-down-target').textContent=money(active.downTarget);
$('ft-up-gap').textContent=Number.isFinite(spot)&&Number.isFinite(active.upTarget)?money(Math.max(0,active.upTarget-spot))+' to go':'Waiting for strike';$('ft-down-gap').textContent=Number.isFinite(spot)&&Number.isFinite(active.downTarget)?money(Math.max(0,spot-active.downTarget))+' to go':'Waiting for strike';
$('ft-signal').textContent=active.signal||(now>=active.end?'PROVISIONAL · VERIFYING':'WATCHING');$('ft-signal').className='metric '+(active.signal==='UP'?'positive':active.signal==='DOWN'?'negative':'');
$('ft-touch-time').textContent=active.touchTime?'Touched '+time(active.touchTime)+' at '+money(active.touchPrice)+(Number.isFinite(active.detectionLatencyMs)?' · detected in '+active.detectionLatencyMs+'ms':''):active.base===null?'Waiting for official strike · attempt '+(active.strikeAttempts||0)+' · '+(active.nextStrikeRetryAt?'retry in '+Math.max(1,Math.ceil((active.nextStrikeRetryAt-now)/1000))+'s':'connecting')+' · '+(active.strikeError||'checking Polymarket'):active.strikeProvisional?'Provisional reference · retrying for confirmed Chainlink strike':'Waiting for either $40 target';
$('ft-winner').textContent=active.winner||'PENDING';$('ft-winner').className='metric '+(active.winner==='UP'?'positive':active.winner==='DOWN'?'negative':'');$('ft-market').textContent=(active.question||active.slug)+' · '+(active.referenceSource||('Waiting for official strike · attempt '+(active.strikeAttempts||0)+' · '+(active.strikeError||'retry scheduled')))+(active.trackingGap?' · tracking gap; round excluded from accuracy':'');
const done=rounds.filter(r=>r.settled&&r.signal&&r.referenceSource&&r.strikeVerified&&!r.late&&!r.trackingGap),wins=done.filter(r=>r.correct).length,loss=done.length-wins;
$('ft-resolved').textContent=done.length;$('ft-accuracy').textContent=done.length?(wins/done.length*100).toFixed(1)+'%':'—';$('ft-record').textContent=wins+' correct · '+loss+' incorrect';$('ft-count').textContent=rounds.length+' captured';
status(active.settled?'ROUND VERIFIED':now>=active.end&&!active.finalized?'VERIFYING · 65S':active.signal?'FIRST TOUCH '+active.signal:(!Number.isFinite(active.base)||!active.strikeVerified)?'STRIKE · '+(active.strikeProvisional?'PROVISIONAL · RETRY ':'RETRY ')+(active.strikeAttempts||0):now>=active.end?'ROUND ENDED · NO TOUCH':'LIVE · COLLECTING',active.settled?'good':now>=active.end&&!active.finalized?'warn':active.signal==='UP'?'good':active.signal==='DOWN'?'bad':'warn');
$('ft-history').innerHTML=rounds.slice(0,12).map(r=>'<div class="logrow"><span class="small">'+date(r.start)+'</span><div><b class="'+(r.signal==='UP'?'positive':r.signal==='DOWN'?'negative':'neutral')+'">'+(r.signal||'NO TOUCH')+'</b> · '+money(r.base)+' → '+(r.touchPrice?money(r.touchPrice):'—')+'<div class="small">'+(r.question||r.slug)+(r.late?' · late baseline':'')+'</div></div><span>'+(r.settled?'<b class="'+(r.correct?'positive':'negative')+'">'+r.winner+' · '+(r.correct?'WIN':'LOSS')+'</b>':'<span class="pill">PENDING</span>')+'</span></div>').join('')||'<div class="small">No rounds captured yet.</div>';
}
function onPriceTick(price,tick){
 const now=Number.isFinite(tick)?tick:Date.now();
 const s=slot(now);
 if(!active||active.key!==String(s)){
  active=rounds.find(r=>r.key===String(s))||null;
  if(active){
   active.base=null;active.pmTarget=null;active.upTarget=null;active.downTarget=null;
   active.strikeVerified=false;active.strikeProvisional=false;active.strikeWindow=null;
   active.signal=null;active.touchPrice=null;active.touchTime=null;active.detectionLatencyMs=null;
  }
  if(!active){
   active=makeRound(s,price,now);rounds.unshift(active);rounds=rounds.slice(0,1000);save();
  }
  attach(active,true);
 }
 const before=active.signal;
 recordSample(active,price,now);
 detectLiveTouch(active,price,now);
 if(!before&&active.signal)paintTouch(active);
}
window.__btcTerminalFirstTouch=()=>active?{base:active.strikeVerified===true?active.base:null,verified:active.strikeVerified===true,upTarget:active.strikeVerified===true?active.upTarget:null,downTarget:active.strikeVerified===true?active.downTarget:null}:null;
window.__btcTerminalOnPrice=onPriceTick;
setInterval(render,250);render();
})();