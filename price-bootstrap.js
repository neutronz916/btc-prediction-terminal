(function(){
 'use strict';
 const priceEl=document.getElementById('spot');
 const tickEl=document.getElementById('lasttick');
 const statusEl=document.getElementById('wsstatus');
 let busy=false;
 async function update(){
  if(busy)return;busy=true;
  try{
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
   let response;
   try{response=await fetch('/api/market-data?type=coinbase-ticker&ts='+Date.now(),{cache:'no-store',signal:controller.signal})}
   finally{clearTimeout(timer)}
   if(!response.ok)throw new Error('HTTP '+response.status);
   const payload=await response.json();
   const value=Number(payload&&payload.data&&payload.data.price);
   if(!payload.ok||!Number.isFinite(value)||value<=0)throw new Error(payload.error||'Invalid price response');
   if(priceEl)priceEl.textContent='$'+value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
   if(tickEl)tickEl.textContent='Coinbase live · '+new Date().toLocaleTimeString();
   if(statusEl){statusEl.textContent='Coinbase live · REST backup';const dot=document.getElementById('wsdot');if(dot)dot.className='dot ok'}
   window.__btcTerminalSpot={price:value,tick:Date.now()};
   window.dispatchEvent(new CustomEvent('btc-terminal-rest-price',{detail:{price:value,tick:Date.now()}}));
  }catch(error){
   console.error('Independent Coinbase price bootstrap failed',error);
   if(statusEl)statusEl.textContent='Price proxy error · '+String(error&&error.message||error);
  }finally{busy=false}
 }
 update();
 setInterval(update,3000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)update()});
})();