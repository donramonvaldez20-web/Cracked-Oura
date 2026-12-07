import { IS_LOCAL } from '@/lib/api';
import { AppSidebar } from "./AppSidebar";
import { Button } from "@/components/ui/button";
import { Sparkles, Calendar as CalendarIcon, ChevronLeft, ChevronRight, Home, Moon, HeartPulse, Flame, TrendingUp, LayoutDashboard, Menu, Settings } from "lucide-react";
import { useState } from "react";

const tabIcon = (name: string) => {
    const n = name.toLowerCase();
    if (n.includes("today") || n.includes("home") || n.includes("daily")) return Home;
    if (n.includes("sleep")) return Moon;
    if (n.includes("readiness")) return HeartPulse;
    if (n.includes("activ")) return Flame;
    if (n.includes("trend")) return TrendingUp;
    return LayoutDashboard;
};
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import type { Dashboard } from "@/types";
import { ModeToggle } from "@/components/mode-toggle";

interface MainLayoutProps {
    children: React.ReactNode;
    rightPanel?: React.ReactNode;
    onChatToggle?: () => void;
    isChatOpen?: boolean;
    selectedDate?: Date;
    onDateChange?: (date: Date | undefined) => void;
    onSettingsClick?: () => void;
    headerActions?: React.ReactNode;

    // Dashboard Props
    dashboards: Dashboard[];
    activeDashboardId: string;
    onDashboardSelect: (id: string) => void;
    onDashboardAdd: () => void;
    onDashboardDelete: (id: string) => void;
    onDashboardRename: (id: string, newName: string) => void;

    // Navigation
    activeView?: 'dashboard' | 'chat-page';
    onChatPageSelect?: () => void;
}

export function MainLayout({
    children,
    rightPanel,
    onChatToggle,
    isChatOpen,
    selectedDate = new Date(),
    onDateChange,
    onSettingsClick,
    headerActions,
    dashboards,
    activeDashboardId,
    onDashboardSelect,
    onDashboardAdd,
    onDashboardDelete,
    onDashboardRename,
    activeView,
    onChatPageSelect
}: MainLayoutProps) {
    const activeDashboardName = dashboards.find(d => d.id === activeDashboardId)?.name || "Dashboard";
    const [drawerOpen, setDrawerOpen] = useState(false);
    const sidebarProps = {
        onSettingsClick, dashboards, activeDashboardId, onDashboardAdd, onDashboardDelete, onDashboardRename, activeView, onChatPageSelect,
    };

    return (
        <div className="flex h-screen w-full bg-background text-foreground overflow-hidden">
            {/* Phone: full sidebar as a drawer (manage dashboards) */}
            {drawerOpen && (
                <div className="fixed inset-0 z-50 flex md:hidden" onClick={() => setDrawerOpen(false)}>
                    <div onClick={e => e.stopPropagation()} className="h-full">
                        <AppSidebar
                            {...sidebarProps}
                            defaultCollapsed={false}
                            className="h-full"
                            onDashboardSelect={(id) => { onDashboardSelect(id); setDrawerOpen(false); }}
                            onSettingsClick={() => { setDrawerOpen(false); onSettingsClick?.(); }}
                        />
                    </div>
                    <div className="flex-1 bg-black/60" />
                </div>
            )}

            {/* Left Sidebar (tablet/desktop) */}
            <AppSidebar
                className="hidden md:flex"
                onSettingsClick={onSettingsClick}
                dashboards={dashboards}
                activeDashboardId={activeDashboardId}
                onDashboardSelect={onDashboardSelect}
                onDashboardAdd={onDashboardAdd}
                onDashboardDelete={onDashboardDelete}
                onDashboardRename={onDashboardRename}
                activeView={activeView}
                onChatPageSelect={onChatPageSelect}
            />

            {/* Main Content Area */}
            <div className="flex-1 flex flex-col min-w-0">
                {/* Header */}
                <header className="min-h-16 py-2 md:py-0 border-b flex flex-wrap gap-y-2 items-center justify-between px-3 md:px-6 bg-card/50 backdrop-blur supports-[backdrop-filter]:bg-card/50">
                    <div className="flex items-center gap-2 md:gap-4 order-2 md:order-none w-full md:w-auto">
                        <h1 className="hidden md:block text-xl font-semibold">{activeDashboardName}</h1>
                        <div className="hidden md:block h-6 w-px bg-border" />

                        <div className="flex flex-1 md:flex-none items-center gap-1">
                            <Button
                                variant="outline"
                                size="icon"
                                className="h-9 w-9"
                                onClick={() => {
                                    if (onDateChange && selectedDate) {
                                        const prevDay = new Date(selectedDate);
                                        prevDay.setDate(prevDay.getDate() - 1);
                                        onDateChange(prevDay);
                                    }
                                }}
                            >
                                <ChevronLeft className="h-4 w-4" />
                            </Button>

                            <Popover>
                                <PopoverTrigger asChild>
                                    <Button
                                        variant={"outline"}
                                        className={cn(
                                            "flex-1 md:flex-none md:w-[240px] h-9 justify-start text-left font-normal",
                                            !selectedDate && "text-muted-foreground"
                                        )}
                                    >
                                        <CalendarIcon className="mr-2 h-4 w-4" />
                                        {selectedDate ? format(selectedDate, "PPP") : <span>Pick a date</span>}
                                    </Button>
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-0" align="start">
                                    <Calendar
                                        mode="single"
                                        selected={selectedDate}
                                        onSelect={onDateChange}
                                        initialFocus
                                    />
                                </PopoverContent>
                            </Popover>

                            <Button
                                variant="outline"
                                size="icon"
                                className="h-9 w-9"
                                onClick={() => {
                                    if (onDateChange && selectedDate) {
                                        const nextDay = new Date(selectedDate);
                                        nextDay.setDate(nextDay.getDate() + 1);
                                        onDateChange(nextDay);
                                    }
                                }}
                            >
                                <ChevronRight className="h-4 w-4" />
                            </Button>
                        </div>
                    </div>

                    <h1 className="md:hidden text-lg font-semibold truncate order-1">{activeDashboardName}</h1>
                    <div className="flex items-center gap-2 order-1 md:order-none">
                        {headerActions}
                        <ModeToggle />
                        {!IS_LOCAL && <Button
                            variant={isChatOpen ? "secondary" : "outline"}
                            size="sm"
                            onClick={onChatToggle}
                        >
                            <Sparkles className="h-4 w-4 mr-2" />
                            Ask AI
                        </Button>}
                    </div>
                </header>

                {/* Dashboard Content */}
                <div className="flex-1 flex overflow-hidden">
                    <main className="flex-1 overflow-auto p-3 md:p-6 relative isolate">
                        {children}
                    </main>

                    {/* Persistent Right Panel */}
                    {rightPanel}
                </div>

                {/* Phone: bottom tab bar */}
                <nav className="md:hidden flex border-t bg-card pb-[env(safe-area-inset-bottom)]" aria-label="Dashboards">
                    <div className="flex flex-1 overflow-x-auto">
                        {dashboards.map(d => {
                            const Icon = tabIcon(d.name);
                            const active = d.id === activeDashboardId && activeView !== 'chat-page';
                            return (
                                <button key={d.id} onClick={() => onDashboardSelect(d.id)}
                                    className={cn("flex min-w-[64px] flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[11px]",
                                        active ? "text-foreground" : "text-muted-foreground")}
                                    aria-current={active ? "page" : undefined}>
                                    <Icon className="h-5 w-5" />
                                    <span className="max-w-[72px] truncate">{d.name}</span>
                                </button>
                            );
                        })}
                    </div>
                    <button onClick={onSettingsClick} className="flex w-14 flex-col items-center gap-0.5 py-2 text-[11px] text-muted-foreground" aria-label="Settings">
                        <Settings className="h-5 w-5" /><span>Settings</span>
                    </button>
                    <button onClick={() => setDrawerOpen(true)} className="flex w-12 flex-col items-center gap-0.5 py-2 text-[11px] text-muted-foreground" aria-label="More">
                        <Menu className="h-5 w-5" /><span>More</span>
                    </button>
                </nav>
            </div>
        </div>
    );
}
