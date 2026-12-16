// GET /api/reminders-config: the VAPID public key the phone subscribes with (#40, D25).
// Response: { publicKey }. 503 not_configured when VAPID_PUBLIC_KEY isn't set.
// The key is public by design; it is served rather than written into the page.

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: { code: 'method_not_allowed', message: 'Use GET.' } });
  }
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  if (!publicKey) return res.status(503).json({ error: { code: 'not_configured', message: 'Reminders are not set up on this server.' } });
  return res.status(200).json({ publicKey });
}
