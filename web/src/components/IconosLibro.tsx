// Íconos del menú para la interfaz contable (22/12/2026): mismo trazo y mismas claves que IconosPoker.tsx, sin la temática de póker.
import type { ReactNode } from "react";
import type { iconosPoker } from "./IconosPoker";

const S = ({ children }: { children: ReactNode }) => (
  <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);

export const iconosLibro: Partial<Record<keyof typeof iconosPoker, ReactNode>> = {
  resumen: <S><path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 7h6V4h-6z" /></S>,
  agentes: <S><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.5 2.6-6 6-6s6 2.5 6 6M16 5.2a3 3 0 0 1 0 5.6M18 14.5c1.9.8 3 2.8 3 5.5" /></S>,
  cierres: <S><rect x="4" y="5" width="16" height="16" rx="2" /><path d="M4 10h16M8 3v4M16 3v4M9 15.5l2 2 4-4" /></S>,
  jugadoresBancados: <S><ellipse cx="12" cy="7" rx="7" ry="3" /><path d="M5 7v10c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" /></S>,
  wallet: <S><rect x="3" y="6" width="18" height="14" rx="2" /><path d="M3 10h18M16 15h2" /></S>,
  garantias: <S><path d="M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6zM9 12l2 2 4-4" /></S>,
};
