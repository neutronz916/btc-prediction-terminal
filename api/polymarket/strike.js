// Vercel serverless proxy for Polymarket's official BTC 5-minute strike.
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });

  const start = Number(req.query?.start);
  if (!Number.isInteger(start) || start <= 0 || start % 300 !== 0) {
    return res.status(400).json({ error: "start must be a 5-minute Unix timestamp in seconds" });
  }

  const slug = "btc-updown-5m-" + start;
  const startDate = new Date(start * 1000).toISOString();
  const endDate = new Date((start + 300) * 1000).toISOString();

  // Gamma event metadata is the market's own published priceToBeat. Prefer it.
  let gammaEvent = null;
  let gammaError = null;
  const gammaUrls = [
    "https://gamma-api.polymarket.com/events/keyset?slug=" + encodeURIComponent(slug),
    "https://gamma-api.polymarket.com/events/slug/" + encodeURIComponent(slug),
    "https://gamma-api.polymarket.com/events?slug=" + encodeURIComponent(slug)
  ];
  for (const url of gammaUrls) {
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 BTC-Prediction-Terminal/1.0" },
        signal: AbortSignal.timeout(7000)
      });
      if (!response.ok) { gammaError = "Gamma HTTP " + response.status; continue; }
      const body = await response.json();
      const event = Array.isArray(body) ? body[0] : (body?.events?.[0] || body);
      if (event && (event.slug === slug || event.eventMetadata || event.event_metadata)) {
        gammaEvent = event;
        break;
      }
    } catch (error) { gammaError = String(error?.message || error); }
  }

  function objectValue(value) {
    if (typeof value === "string") { try { return JSON.parse(value); } catch { return null; } }
    return value && typeof value === "object" ? value : null;
  }
  const market = gammaEvent?.markets?.[0] || {};
  const metadata = objectValue(gammaEvent?.eventMetadata) ||
    objectValue(gammaEvent?.event_metadata) ||
    objectValue(gammaEvent?.metadata) ||
    objectValue(market.eventMetadata) ||
    objectValue(market.event_metadata) || {};
  const gammaStrike = Number(metadata.priceToBeat ?? gammaEvent?.priceToBeat ?? market.priceToBeat);
  if (Number.isFinite(gammaStrike) && gammaStrike > 0) {
    return res.status(200).json({
      ok: true, start, end: start + 300, openPrice: gammaStrike,
      priceToBeat: gammaStrike, source: "Polymarket Gamma eventMetadata.priceToBeat",
      slug, question: gammaEvent?.title || market.question || null,
      gammaEventId: gammaEvent?.id || null, timestamp: Date.now()
    });
  }

  // Fallback to Polymarket's own crypto-price endpoint when Gamma has not published metadata.
  const params = new URLSearchParams({
    symbol: "BTC", variant: "fiveminute", eventStartTime: startDate, endDate
  });
  try {
    const upstream = await fetch("https://polymarket.com/api/crypto/crypto-price?" + params.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 BTC-Prediction-Terminal/1.0",
        Referer: "https://polymarket.com/"
      },
      signal: AbortSignal.timeout(9000)
    });
    const raw = await upstream.text();
    let data;
    try { data = JSON.parse(raw); } catch { throw new Error("Polymarket returned non-JSON (HTTP " + upstream.status + ")"); }
    if (!upstream.ok) throw new Error("Polymarket HTTP " + upstream.status);
    const openPrice = Number(data.openPrice);
    if (!Number.isFinite(openPrice) || openPrice <= 0) {
      return res.status(200).json({
        ok: false, start, slug, error: "Strike not published yet",
        gammaError, upstream: data
      });
    }
    return res.status(200).json({
      ok: true, start, end: start + 300, openPrice,
      priceToBeat: openPrice, closePrice: data.closePrice ?? null,
      completed: !!data.completed, incomplete: !!data.incomplete,
      timestamp: data.timestamp ?? Date.now(),
      source: "Polymarket crypto-price API fallback (Chainlink reference)",
      gammaError
    });
  } catch (error) {
    return res.status(502).json({
      ok: false, start, slug, gammaError,
      error: String(error?.message || error)
    });
  }
}