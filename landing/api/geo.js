// Devuelve el pais del visitante segun su IP (header que agrega Vercel en cada request).
// Lo usa la landing para mostrar los medios de deposito de ese pais. No guarda nada.
export default function handler(req, res) {
  const country = String(req.headers['x-vercel-ip-country'] || '').toUpperCase().slice(0, 2);
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(200).json({ country: /^[A-Z]{2}$/.test(country) ? country : '' });
}
