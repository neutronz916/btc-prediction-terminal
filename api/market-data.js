export default async function handler(req,res){
 res.setHeader("Access-Control-Allow-Origin","*");
 res.setHeader("Access-Control-Allow-Methods","GET, OPTIONS");
 res.setHeader("Access-Control-Allow-Headers","Content-Type");
 res.setHeader("Cache-Control","no-store, max-age=0");
 if(req.method==="OPTIONS")return res.status(204).end();
 if(req.method!=="GET")return res.status(405).json({error:"Method not allowed"});
 const type=String(req.query?.type||"");
 const routes={
  "coinbase-ticker":["https://api.exchange.coinbase.com/products/BTC-USD/ticker","https://api.coinbase.com/v2/prices/BTC-USD/spot"],
  "binance-klines":["https://api.binance.us/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=1000","https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=1000"],
  "binance-recent-klines":["https://api.binance.us/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=3","https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=3"],
  "binance-ticker":["https://api.binance.us/api/v3/ticker/24hr?symbol=BTCUSDT","https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT"],
  "binance-depth":["https://api.binance.us/api/v3/depth?symbol=BTCUSDT&limit=5","https://api.binance.com/api/v3/depth?symbol=BTCUSDT&limit=5"],
  "binance-trades":["https://api.binance.us/api/v3/trades?symbol=BTCUSDT&limit=500","https://api.binance.com/api/v3/trades?symbol=BTCUSDT&limit=500"]
 };
 const urls=routes[type];
 if(!urls)return res.status(400).json({error:"Unsupported market data type"});
 let lastError="No upstream available";
 for(const url of urls){
  try{
   const upstream=await fetch(url,{headers:{Accept:"application/json","User-Agent":"BTC-Prediction-Terminal/1.0"},signal:AbortSignal.timeout(7000)});
   if(!upstream.ok){lastError="Upstream HTTP "+upstream.status;continue}
   const data=await upstream.json();
   return res.status(200).json({ok:true,source:url.includes("binance.us")?"Binance.US":url.includes("binance.com")?"Binance":"Coinbase",data});
  }catch(e){lastError=String(e?.message||e)}
 }
 return res.status(502).json({ok:false,error:lastError});
}
