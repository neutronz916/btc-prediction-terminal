// Return only the active round's Polymarket reference. Prefer the same first-party
// crypto-price endpoint used by Polymarket's market UI; never cache a provisional value.
export default async function handler(req,res){
 res.setHeader("Access-Control-Allow-Origin","*");
 res.setHeader("Access-Control-Allow-Methods","GET, OPTIONS");
 res.setHeader("Access-Control-Allow-Headers","Content-Type");
 res.setHeader("Cache-Control","no-store, max-age=0");
 if(req.method==="OPTIONS")return res.status(204).end();
 if(req.method!=="GET")return res.status(405).json({ok:false,error:"Method not allowed"});
 const start=Number(req.query?.start);
 if(!Number.isInteger(start)||start<=0||start%300!==0)return res.status(400).json({ok:false,error:"start must be a 5-minute Unix timestamp in seconds"});
 const slug="btc-updown-5m-"+start;
 const parse=v=>{if(typeof v==="string"){try{return JSON.parse(v)}catch{return null}}return v&&typeof v==="object"?v:null};
 const valid=v=>Number.isFinite(Number(v))&&Number(v)>0;
 const params=new URLSearchParams({symbol:"BTC",variant:"fiveminute",eventStartTime:new Date(start*1000).toISOString(),endDate:new Date((start+300)*1000).toISOString()});
 let firstPartyError=null;
 try{
  const r=await fetch("https://polymarket.com/api/crypto/crypto-price?"+params,{headers:{Accept:"application/json","User-Agent":"Mozilla/5.0 BTC-Prediction-Terminal/1.0",Referer:"https://polymarket.com/"},signal:AbortSignal.timeout(8000),cache:"no-store"});
  const data=await r.json();
  if(r.ok&&valid(data?.openPrice)){
   return res.status(200).json({ok:true,verified:true,start,slug,openPrice:Number(data.openPrice),source:"Polymarket first-party crypto-price openPrice"});
  }
  firstPartyError="Polymarket crypto-price did not return a valid openPrice (HTTP "+r.status+")";
 }catch(e){firstPartyError=String(e?.message||e)}
 // Gamma is a fallback only when it explicitly identifies this exact event.
 let gammaError=null;
 for(const url of ["https://gamma-api.polymarket.com/events/slug/"+slug,"https://gamma-api.polymarket.com/events?slug="+slug]){
  try{
   const r=await fetch(url,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(6000),cache:"no-store"});
   if(!r.ok){gammaError="Gamma HTTP "+r.status;continue}
   const body=await r.json();
   const event=Array.isArray(body)?body[0]:(body?.events?.[0]||body);
   if(!event||event.slug!==slug){gammaError="Gamma response did not match active round "+slug;continue}
   const meta=parse(event.eventMetadata)||parse(event.event_metadata)||parse(event.metadata)||{};
   const market=Array.isArray(event.markets)?event.markets[0]||{}:{};
   const strike=meta.priceToBeat??event.priceToBeat??market.priceToBeat;
   if(valid(strike))return res.status(200).json({ok:true,verified:true,start,slug,openPrice:Number(strike),source:"Polymarket Gamma active-event priceToBeat"});
   gammaError="Exact active Gamma event found, but priceToBeat is not published yet";
  }catch(e){gammaError=String(e?.message||e)}
 }
 return res.status(503).json({ok:false,verified:false,start,slug,error:"Active Polymarket strike is not confirmed yet",firstPartyError,gammaError});
}