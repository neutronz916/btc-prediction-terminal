// Vercel serverless proxy for Polymarket's BTC 5-minute Chainlink strike.
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  const start = Number(req.query?.start);
  if (!Number.isInteger(start) || start <= 0 || start % 300 !== 0)
    return res.status(400).json({ error: "start must be a 5-minute Unix timestamp in seconds" });

  function obj(v) {
    if (typeof v === "string") { try { return JSON.parse(v); } catch { return null; } }
    return v && typeof v === "object" ? v : null;
  }
  async function eventFor(ts) {
    const slug = "btc-updown-5m-" + ts;
    const urls = [
      "https://gamma-api.polymarket.com/events/keyset?slug=" + slug,
      "https://gamma-api.polymarket.com/events?slug=" + slug,
      "https://gamma-api.polymarket.com/events/slug/" + slug
    ];
    let error = null;
    for (const url of urls) {
      try {
        const response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(7000) });
        if (!response.ok) { error = "Gamma HTTP " + response.status; continue; }
        const body = await response.json();
        const event = Array.isArray(body) ? body[0] : (body?.events?.[0] || body);
        if (event && (event.slug === slug || event.eventMetadata || event.event_metadata)) return event;
      } catch (e) { error = String(e?.message || e); }
    }
    return { _error: error || "Gamma event not indexed" };
  }

  const current = await eventFor(start);
  const cm = obj(current.eventMetadata) || obj(current.event_metadata) || obj(current.metadata) || {};
  const direct = Number(cm.priceToBeat ?? current.priceToBeat ?? current.markets?.[0]?.priceToBeat);
  if (Number.isFinite(direct) && direct > 0) return res.status(200).json({
    ok: true, start, openPrice: direct, priceToBeat: direct,
    source: "Polymarket Gamma current event priceToBeat", timestamp: Date.now()
  });

  // The next window's strike equals the prior window's Chainlink finalPrice.
  // Do not substitute crypto-price.openPrice: it can disagree with the market UI.
  const previous = await eventFor(start - 300);
  const pm = obj(previous.eventMetadata) || obj(previous.event_metadata) || obj(previous.metadata) || {};
  const priorFinal = Number(pm.finalPrice ?? previous.final_price ?? previous.finalPrice);
  if (Number.isFinite(priorFinal) && priorFinal > 0) return res.status(200).json({
    ok: true, start, openPrice: priorFinal, priceToBeat: priorFinal,
    source: "Polymarket previous 5m event finalPrice (Chainlink reference)",
    previousSlug: "btc-updown-5m-" + (start - 300), timestamp: Date.now()
  });

  return res.status(200).json({
    ok: false, start, slug: "btc-updown-5m-" + start,
    error: "Official Chainlink strike unavailable; no substitute price used",
    currentEventError: current._error || null, previousEventError: previous._error || null,
    currentMetadataKeys: Object.keys(cm), previousMetadataKeys: Object.keys(pm)
  });
}