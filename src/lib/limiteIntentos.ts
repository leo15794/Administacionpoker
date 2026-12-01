// Opciones comunes para los límites de intentos (login, olvidé mi clave) -- 01/12/2026.
//
// En Vercel cada pedido llega a través de su proxy: req.ip (sin "trust proxy") no es la IP del usuario sino la del proxy,
// así que todos compartían el mismo cupo de intentos y alguien equivocándose muchas veces podía bloquear el login de todos.
// Además express-rate-limit dejaba en los logs avisos ERR_ERL_UNEXPECTED_X_FORWARDED_FOR / ERR_ERL_FORWARDED_HEADER en cada login.
// Vercel pisa x-forwarded-for / x-real-ip con la IP real del cliente (no se pueden falsificar desde afuera), así que tomamos esa.
// En local (sin esos headers) cae en req.ip.
import type { Request } from "express";
import { ipKeyGenerator } from "express-rate-limit";

function ipCliente(req: Request): string {
  const real = req.headers["x-real-ip"];
  if (typeof real === "string" && real.trim()) return real.trim();
  const xff = req.headers["x-forwarded-for"];
  const primera = (Array.isArray(xff) ? xff[0] : xff)?.split(",")[0]?.trim();
  if (primera) return primera;
  return req.ip ?? req.socket.remoteAddress ?? "desconocida";
}

export const opcionesIp = {
  keyGenerator: (req: Request) => ipKeyGenerator(ipCliente(req)),
  // Ya leemos nosotros los headers del proxy: estos chequeos solo avisan que req.ip no los usa.
  validate: { xForwardedForHeader: false, forwardedHeader: false },
};
