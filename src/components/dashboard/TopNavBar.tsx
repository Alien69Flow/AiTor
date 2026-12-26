import { Button } from "@/components/ui/button";
import { Bot, Radio, Orbit, Globe, BarChart3, Gamepad2, Settings, LogOut, LogIn, Crown, Search } from "lucide-react";
import { ConnectWalletButton } from "@/components/web3/ConnectWalletButton";
import { PricingModal } from "./PricingModal";
import { useTier } from "@/hooks/useTier";
import { useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useNavigate } from "@/lib/router-compat";
import { toast } from "sonner";
import alienflowLogo from "@/assets/alienflow-logo.webp";
import type { TabId } from "@/pages/Index";

const SECTIONS: { id: TabId; label: string; icon: typeof Bot }[] = [
  { id: "agents", label: "Agents", icon: Bot },
  { id: "alien", label: "Alien", icon: Radio },
  { id: "cosmos", label: "Cosmos", icon: Orbit },
  { id: "globe", label: "Globe", icon: Globe },
  { id: "markets", label: "Markets", icon: BarChart3 },
  { id: "games", label: "Games", icon: Gamepad2 },
  { id: "system", label: "System", icon: Settings },
];

interface TopNavBarProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  /** Opens the ⌘K palette. */
  onOpenPalette?: (() => void) | undefined;
}

export function TopNavBar({ activeTab, onTabChange, onOpenPalette }: TopNavBarProps) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    const { error } = await signOut();
    if (error) toast.error("Error al cerrar sesión");
  };

  const { tier } = useTier();
  const [pricingOpen, setPricingOpen] = useState(false);

  return (
    <header className="w-full bg-card/90 backdrop-blur-xl border-b border-border/40 z-50 shrink-0">
      <div className="flex items-center justify-between px-2 md:px-4 py-1.5 gap-2">
        {/* Left: logo */}
        <div className="flex items-center gap-2 shrink-0">
          <img src={alienflowLogo} alt="AlienFlow" className="w-7 h-7 object-contain" />
          <span className="text-sm font-heading text-primary neon-text-green tracking-wider hidden sm:inline">
            ΔlieπFlΦw
          </span>
        </div>

        {/* Center: 6 section tabs (desktop only) */}
        <nav aria-label="Secciones del terminal" className="hidden md:flex min-w-0 items-center gap-0.5 overflow-x-auto no-scrollbar">
          {SECTIONS.map((section) => {
            const isActive = activeTab === section.id;
            return (
              <button
                key={section.id}
                onClick={() => onTabChange(section.id)}
                aria-current={isActive ? "page" : undefined}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2 py-1.5 rounded-md text-[10px] font-heading tracking-wider uppercase transition-all duration-200 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary/60 lg:px-3 lg:text-[11px] ${
                  isActive
                    ? "bg-primary/15 text-primary shadow-[0_0_8px_hsl(var(--primary)/0.2)]"
                    : "text-muted-foreground/60 hover:text-foreground hover:bg-muted/30"
                }`}
              >
                <section.icon className="h-3.5 w-3.5" />
                {section.label}
              </button>
            );
          })}
        </nav>

        {/* Right actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenPalette && (
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenPalette}
              aria-label="Abrir la paleta de comandos"
              title="Paleta de comandos (Ctrl/⌘ + K)"
              className="hidden h-7 items-center gap-1.5 border-border/50 px-2 font-mono text-[9px] text-muted-foreground/70 hover:text-primary sm:flex"
            >
              <Search className="h-3 w-3" />
              <kbd className="rounded-sm border border-border/60 px-1 text-[8px]">⌘K</kbd>
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPricingOpen(true)}
            aria-label="Upgrade"
            className="h-7 px-2 md:px-3 text-[10px] font-heading tracking-wider uppercase border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 hover:border-accent/60 transition-all"
          >
            <Crown className="h-3.5 w-3.5 md:mr-1" />
            <span className="hidden lg:inline">{tier === "signal" || tier === "node" ? "Upgrade" : tier}</span>
          </Button>

          <ConnectWalletButton />


          {user ? (
            <Button variant="ghost" size="icon" onClick={handleSignOut} aria-label="Cerrar sesión" className="h-7 w-7 text-muted-foreground/60 hover:text-primary" title="Cerrar sesión">
              <LogOut className="h-3.5 w-3.5" />
            </Button>
          ) : (
            <Button variant="ghost" size="icon" onClick={() => navigate("/auth")} aria-label="Iniciar sesión" className="h-7 w-7 text-muted-foreground/60 hover:text-primary" title="Iniciar sesión">
              <LogIn className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>
      <PricingModal open={pricingOpen} onClose={() => setPricingOpen(false)} currentTier={tier} />
    </header>
  );
}
