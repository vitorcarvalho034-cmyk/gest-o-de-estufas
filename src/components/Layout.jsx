import { Outlet, Link, useLocation } from "react-router-dom";
import { LayoutDashboard, Warehouse, Sprout, Scissors, Trash2, CalendarClock, Menu, History, RefreshCw, ClipboardList, FileSpreadsheet, MapPinned } from "lucide-react";
import { useState } from "react";
import OfflineBanner from "./OfflineBanner";
import PwaInstallPrompt from "./PwaInstallPrompt";
import PwaUpdateBanner from "./PwaUpdateBanner";

const dashboardItem = { path: "/", label: "Dashboard", icon: LayoutDashboard };
const navGroups = [
  {
    label: "Produção",
    items: [
      { path: "/estufas", label: "Estufas", icon: Warehouse },
      { path: "/area-5", label: "Área 5", icon: MapPinned },
      { path: "/plantio", label: "Plantio", icon: Sprout },
    ],
  },
  {
    label: "Rotina",
    items: [
      { path: "/previsao", label: "Previsão", icon: CalendarClock },
      { path: "/colheita", label: "Colheita", icon: Scissors },
      { path: "/descarte", label: "Descarte", icon: Trash2 },
      { path: "/pautas", label: "Pautas", icon: ClipboardList },
    ],
  },
  {
    label: "Relatórios",
    items: [
      { path: "/dados-colheita", label: "Colheita e Produtividade", icon: FileSpreadsheet },
      { path: "/historico", label: "Histórico", icon: History },
      { path: "/ciclos", label: "Ciclos", icon: RefreshCw },
    ],
  },
];

// Itens que aparecem na barra inferior do mobile (os mais usados)
const mobileBottomItems = [
  dashboardItem,
  { path: "/estufas", label: "Estufas", icon: Warehouse },
  { path: "/plantio", label: "Plantio", icon: Sprout },
  { path: "/colheita", label: "Colheita", icon: Scissors },
  { path: "/descarte", label: "Descarte", icon: Trash2 },
];

export default function Layout() {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const renderNavItem = (item) => {
    const isActive = location.pathname === item.path;
    const Icon = item.icon;
    return (
      <Link
        key={item.path}
        to={item.path}
        aria-current={isActive ? "page" : undefined}
        onClick={() => setMobileOpen(false)}
        className={`
          flex min-h-10 items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors duration-200
          ${
            isActive
              ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-lg shadow-sidebar-primary/25"
              : "text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent"
          }
        `}
      >
        <Icon className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
        <span className="min-w-0 leading-snug">{item.label}</span>
      </Link>
    );
  };

  return (
    <div className="flex h-screen overflow-hidden">
      {/* Mobile overlay */}
      {mobileOpen && (
        <button
          type="button"
          aria-label="Fechar menu lateral"
          className="fixed inset-0 bg-black/40 z-40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar — visível apenas em desktop */}
      <aside
        aria-label="Menu lateral"
        className={`
          fixed lg:static inset-y-0 left-0 z-50 w-64 bg-sidebar text-sidebar-foreground
          flex flex-col transition-transform duration-300 ease-in-out
          ${mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}
        `}
      >
        <div className="flex items-center gap-3 px-6 py-6 border-b border-sidebar-border">
          <div className="w-14 h-14 rounded-xl bg-sidebar-primary/20 flex items-center justify-center">
            <img
              src="https://media.base44.com/images/public/69c50a8a395ae9d63dbc77c6/ec016ce01_Designsemnome2.png"
              alt="Flores da Terra"
              className="w-12 h-12 object-contain"
              onError={(e) => {
                e.target.style.display = "none";
              }}
            />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Flores da Terra</h1>
            <p className="text-xs text-sidebar-foreground/50">Gestão de Estufas</p>
          </div>
        </div>

        <nav aria-label="Navegação principal" className="flex-1 min-h-0 px-3 py-4 overflow-y-auto">
          {renderNavItem(dashboardItem)}
          {navGroups.map((group, index) => (
            <section
              key={group.label}
              aria-labelledby={`menu-grupo-${index}`}
              className="mt-4 border-t border-sidebar-border pt-3"
            >
              <h2 id={`menu-grupo-${index}`} className="mb-1 px-4 text-[10px] font-semibold uppercase tracking-widest text-sidebar-foreground/45">
                {group.label}
              </h2>
              <div className="space-y-1">{group.items.map(renderNavItem)}</div>
            </section>
          ))}
        </nav>

        <div className="px-4 py-4 border-t border-sidebar-border">
          <p className="text-[10px] text-sidebar-foreground/30 text-center">Flores da Terra</p>
        </div>
      </aside>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden">

        {/* Mobile header */}
        <header className="lg:hidden flex items-center justify-between px-4 py-3 border-b border-border bg-sidebar text-sidebar-foreground sticky top-0 z-30">
          <div className="flex items-center gap-2">
            <img
              src="https://media.base44.com/images/public/69c50a8a395ae9d63dbc77c6/ec016ce01_Designsemnome2.png"
              alt="Flores da Terra"
              className="w-8 h-8 object-contain"
              onError={(e) => { e.target.style.display = "none"; }}
            />
            <span className="font-semibold text-sm">Flores da Terra</span>
          </div>
          <button
            type="button"
            aria-label="Abrir menu lateral"
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen(true)}
            className="p-2 rounded-lg hover:bg-sidebar-accent"
          >
            <Menu className="w-5 h-5" />
          </button>
        </header>

        <OfflineBanner />
        <PwaUpdateBanner />
        <PwaInstallPrompt />

        {/* Conteúdo principal — com padding-bottom no mobile para não ficar atrás da barra inferior */}
        <main className="flex-1 overflow-y-auto bg-background pb-20 lg:pb-0">
          <Outlet />
        </main>

        {/* Barra de navegação inferior — apenas no mobile */}
        <nav aria-label="Atalhos do celular" className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-sidebar border-t border-sidebar-border flex items-center justify-around px-1 py-2 safe-area-inset-bottom">
          {mobileBottomItems.map((item) => {
            const isActive = location.pathname === item.path;
            const Icon = item.icon;
            return (
              <Link
                key={item.path}
                to={item.path}
                aria-current={isActive ? "page" : undefined}
                className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg transition-all min-w-[56px] ${
                  isActive
                    ? "text-sidebar-primary-foreground"
                    : "text-sidebar-foreground/50"
                }`}
              >
                <div className={`p-1.5 rounded-lg ${isActive ? "bg-sidebar-primary" : ""}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-medium">{item.label}</span>
              </Link>
            );
          })}
          {/* Botão "Mais" para abrir o menu completo */}
          <button
            type="button"
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen(true)}
            className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-lg text-sidebar-foreground/50 min-w-[56px]"
          >
            <div className="p-1.5 rounded-lg">
              <Menu className="w-5 h-5" />
            </div>
            <span className="text-[10px] font-medium">Mais</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
