import { useEffect, useRef } from "react";
import { NavLink, useLocation } from "react-router-dom";

/** One sub-navigation for every money screen, so moving between them never loses it. */
export const moneyTabs = [
  { to: "/finance", label: "Ringkasan", match: (p: string) => p === "/finance" || p.startsWith("/finance/new") },
  { to: "/debts", label: "Utang", match: (p: string) => p.startsWith("/debts") },
  { to: "/finance/plans", label: "Rencana", match: (p: string) => p.startsWith("/finance/plans") },
  { to: "/records/budgets", label: "Anggaran", match: (p: string) => p.startsWith("/records/budgets") },
  { to: "/bills", label: "Langganan", match: (p: string) => p.startsWith("/bills") || p.startsWith("/records/bills") },
  { to: "/records/savings", label: "Tabungan", match: (p: string) => p.startsWith("/records/savings") },
  { to: "/records/assets", label: "Aset", match: (p: string) => p.startsWith("/records/assets") },
  { to: "/records/categories", label: "Kategori", match: (p: string) => p.startsWith("/records/categories") },
];
export const moneyKinds = ["budgets", "savings", "assets", "categories"];
export const isMoneyPath = (p: string) => moneyTabs.some((t) => t.match(p));

export function MoneyNav() {
  const { pathname } = useLocation();
  const nav = useRef<HTMLElement>(null);
  // Centre the active tab by scrolling the row sideways only, once per page. scrollIntoView on this sticky bar
  // also moved the page vertically and ran on every re-render (which happens while scrolling), so the page jittered.
  useEffect(() => {
    const row = nav.current, on = row?.querySelector<HTMLElement>("a.on");
    if (row && on) row.scrollLeft += on.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - on.offsetWidth) / 2;
  }, [pathname]);
  return (
    // The bar is a full-width, opaque strip so scrolled content never shows around the rounded pill row.
    <div className="o-money-bar">
    <nav ref={nav} className="o-seg o-money-nav" aria-label="Menu uang">
      {moneyTabs.map((t) => (
        <NavLink key={t.to} to={t.to} role="tab" aria-selected={t.match(pathname)} className={t.match(pathname) ? "on" : ""}>
          {t.label}
        </NavLink>
      ))}
    </nav>
    </div>
  );
}
