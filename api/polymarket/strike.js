// Vercel serverless proxy for Polymarket's official BTC 5-minute reference price.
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

  const startDate = new Date(start * 1000).toISOString();
  const endDate = new Date((start + 300) * 1000).toISOString();
  const params = new URLSearchParams({
    symbol: "BTC", variant: "fiveminute", eventStartTime: startDate, endDate
  });
  const url = "https://polymarket.com/api/crypto/crypto-price?" + params.toString();

  try {
    const upstream = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 BTC-Prediction-Terminal/1.0" },
      signal: AbortSignal.timeout(9000)
    });
    const raw = await upstream.text();
    let data;
    try { data = JSON.parse(raw); } catch { throw new Error("Polymarket returned non-JSON (HTTP " + upstream.status + ")"); }
    if (!upstream.ok) throw new Error("Polymarket HTTP " + upstream.status);
    const openPrice = Number(data.openPrice);
    if (!Number.isFinite(openPrice) || openPrice <= 0) {
      return res.status(200).json({ ok: false, start, error: "Official strike not published yet", upstream: data });
    }
    return res.status(200).json({
      ok: true, start, end: start + 300, openPrice,
      closePrice: data.closePrice ?? null,
      completed: !!data.completed, incomplete: !!data.incomplete,
      timestamp: data.timestamp ?? Date.now(), source: "Polymarket official crypto-price API (Chainlink reference)"
    });
  } catch (error) {
    return res.status(502).json({ ok: false, start, error: String(error?.message || error) });
  }
}