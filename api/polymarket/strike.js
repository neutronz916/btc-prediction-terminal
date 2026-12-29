// Vercel proxy: prefer confirmed Polymarket Gamma strike, then a clearly provisional official price candidate.
export default async function handler(req,res){
 res.setHeader("Access-Control-Allow-Origin","*");res.setHeader("Access-Control-Allow-Methods","GET, OPTIONS");res.setHeader("Access-Control-Allow-Headers","Content-Type");res.setHeader("Cache-Control","no-store, max-age=0");
 if(req.method==="OPTIONS")return res.status(204).end();if(req.method!=="GET")return res.status(405).json({error:"Method not allowed"});
 const start=Number(req.query?.start);if(!Number.isInteger(start)||start<=0||start%300!==0)return res.status(400).json({error:"start must be a 5-minute Unix timestamp in seconds"});
 const obj=v=>{if(typeof v==="string"){try{return JSON.parse(v)}catch{return null}}return v&&typeof v==="object"?v:null};
 async function eventFor(ts){
  const slug="btc-updown-5m-"+ts;let error=null;
  for(const url of ["https://gamma-api.polymarket.com/events/slug/"+slug,"https://gamma-api.polymarket.com/events?slug="+slug,"https://gamma-api.polymarket.com/events/keyset?slug="+slug]){
   try{const r=await fetch(url,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(6000)});if(!r.ok){error="Gamma HTTP "+r.status;continue}const b=await r.json();const e=Array.isArray(b)?b[0]:(b?.events?.[0]||b);if(e&&(e.slug===slug||e.eventMetadata||e.event_metadata))return e}catch(e){error=String(e?.message||e)}
  }return {_error:error||"Gamma event not indexed"};
 }
 const current=await eventFor(start),cm=obj(current.eventMetadata)||obj(current.event_metadata)||obj(current.metadata)||{};
 const direct=Number(cm.priceToBeat??current.priceToBeat??current.markets?.[0]?.priceToBeat);
 if(Number.isFinite(direct)&&direct>0)return res.status(200).json({ok:true,verified:true,start,openPrice:direct,source:"Polymarket Gamma current event priceToBeat"});
 const previous=await eventFor(start-300),pm=obj(previous.eventMetadata)||obj(previous.event_metadata)||obj(previous.metadata)||{};
 const final=Number(pm.finalPrice??previous.final_price??previous.finalPrice);
 if(Number.isFinite(final)&&final>0)return res.status(200).json({ok:true,verified:true,start,openPrice:final,source:"Polymarket previous 5m event finalPrice (Chainlink reference)"});
 const params=new URLSearchParams({symbol:"BTC",variant:"fiveminute",eventStartTime:new Date(start*1000).toISOString(),endDate:new Date((start+300)*1000).toISOString()});
 try{
  const r=await fetch("https://polymarket.com/api/crypto/crypto-price?"+params,{headers:{Accept:"application/json","User-Agent":"Mozilla/5.0 BTC-Prediction-Terminal/1.0",Referer:"https://polymarket.com/"},signal:AbortSignal.timeout(8000)});
  const raw=await r.text();let data;try{data=JSON.parse(raw)}catch{throw new Error("Polymarket price endpoint non-JSON HTTP "+r.status)}
  if(!r.ok)throw new Error("Polymarket price endpoint HTTP "+r.status);
  const candidate=Number(data.openPrice);
  if(Number.isFinite(candidate)&&candidate>0)return res.status(200).json({ok:true,verified:false,provisional:true,start,openPrice:candidate,source:"Polymarket crypto-price candidate · awaiting Chainlink confirmation"});
  return res.status(200).json({ok:false,start,error:"No strike candidate published yet"});
 }catch(e){return res.status(502).json({ok:false,start,error:String(e?.message||e),gammaError:current._error||previous._error||null})}
}