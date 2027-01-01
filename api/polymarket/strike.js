// Polymarket's first-party crypto-price endpoint is the live source for the 5m strike.
// Use a cache-buster and reject stale CDN responses; never substitute Coinbase/Binance spot.
export default async function handler(req,res){
 res.setHeader("Access-Control-Allow-Origin","*");
 res.setHeader("Access-Control-Allow-Methods","GET, OPTIONS");
 res.setHeader("Access-Control-Allow-Headers","Content-Type");
 res.setHeader("Cache-Control","no-store, max-age=0");
 if(req.method==="OPTIONS")return res.status(204).end();
 if(req.method!=="GET")return res.status(405).json({ok:false,verified:false,error:"Method not allowed"});
 const start=Number(req.query?.start);
 if(!Number.isInteger(start)||start<=0||start%300!==0)return res.status(400).json({ok:false,verified:false,error:"start must be a 5-minute Unix timestamp in seconds"});
 const slug="btc-updown-5m-"+start,now=Date.now();
 const valid=v=>Number.isFinite(Number(v))&&Number(v)>0;
 const params=new URLSearchParams({
  symbol:"BTC",variant:"fiveminute",
  eventStartTime:new Date(start*1000).toISOString(),
  endDate:new Date((start+300)*1000).toISOString(),
  _t:String(now)
 });
 let firstPartyError=null;
 try{
  const r=await fetch("https://polymarket.com/api/crypto/crypto-price?"+params,{
   headers:{Accept:"application/json","User-Agent":"Mozilla/5.0 BTC-Prediction-Terminal/1.0",Referer:"https://polymarket.com/"},
   signal:AbortSignal.timeout(8000),cache:"no-store"
  });
  const data=await r.json();
  const priceTimestamp=Number(data?.timestamp),age=Date.now()-priceTimestamp;
  if(r.ok&&valid(data?.openPrice)&&Number.isFinite(priceTimestamp)&&age>=-5000&&age<=15000&&data.completed!==true){
   return res.status(200).json({
    ok:true,verified:true,fresh:true,start,slug,openPrice:Number(data.openPrice),
    priceTimestamp,ageMs:age,cached:data.cached===true,
    source:"Polymarket first-party crypto-price · Chainlink reference"
   });
  }
  firstPartyError=!r.ok?"Polymarket crypto-price HTTP "+r.status:
   !valid(data?.openPrice)?"Polymarket crypto-price has no valid openPrice":
   !Number.isFinite(priceTimestamp)?"Polymarket response omitted its timestamp":
   age>15000?"Polymarket response is stale ("+age+"ms)":
   age< -5000?"Polymarket response timestamp is in the future":
   "Polymarket returned a completed window for the active round";
 }catch(e){firstPartyError=String(e?.message||e)}
 // Gamma metadata is useful for later verification, but is not a live fallback
 // for a current round because its priceToBeat can be published after close.
 return res.status(503).json({ok:false,verified:false,fresh:false,start,slug,error:"Waiting for a fresh Polymarket strike",firstPartyError});
}