import React from 'react';
import { Volume2, VolumeX, Database, Download, Flame, Sparkles, Wifi, WifiOff, RefreshCw, AlertTriangle } from 'lucide-react';
import { sound } from '../services/soundService';
import { ConnectionState } from '../services/googleSheetsService';

export type AppTab = 'prolist' | 'quiz' | 'photos' | 'compat' | 'pricetracker' | 'sheetdb' | 'register_company' | 'rejected';

interface TopNavProps {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  totalProductsCount: number;
  lastSyncedAt: string | null;
  connectionState?: ConnectionState;
  pendingCount?: number;
  onOpenDbModal: () => void;
  onOpenInstallModal: () => void;
  soundMuted: boolean;
  onToggleSound: () => void;
  currentStreak: number;
}

export const TopNav: React.FC<TopNavProps> = ({
  activeTab,
  setActiveTab,
  totalProductsCount,
  lastSyncedAt,
  connectionState = 'connected',
  pendingCount = 0,
  onOpenDbModal,
  onOpenInstallModal,
  soundMuted,
  onToggleSound,
  currentStreak
}) => {
  const statusMeta = (() => {
    switch (connectionState) {
      case 'connecting':
        return {
          label: 'Connecting...',
          dotClass: 'bg-sky-400 animate-pulse',
          badgeClass: 'bg-sky-950/80 border-sky-500/50 text-sky-200 hover:bg-sky-900/70',
          icon: <RefreshCw className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
        };
      case 'synchronizing':
        return {
          label: 'Syncing...',
          dotClass: 'bg-cyan-400 animate-ping',
          badgeClass: 'bg-cyan-950/80 border-cyan-500/50 text-cyan-200 hover:bg-cyan-900/70',
          icon: <RefreshCw className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" />
        };
      case 'offline':
        return {
          label: 'Offline',
          dotClass: 'bg-amber-400',
          badgeClass: 'bg-amber-950/80 border-amber-500/50 text-amber-200 hover:bg-amber-900/70',
          icon: <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        };
      case 'error':
        return {
          label: 'Sync Error',
          dotClass: 'bg-rose-400',
          badgeClass: 'bg-rose-950/80 border-rose-500/50 text-rose-200 hover:bg-rose-900/70',
          icon: <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
        };
      case 'connected':
      default:
        return {
          label: 'Connected',
          dotClass: 'bg-emerald-400',
          badgeClass: 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200 hover:bg-emerald-900/60',
          icon: <Wifi className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        };
    }
  })();

  return (
    <header className="sticky top-0 z-40 bg-[#070b14]/95 backdrop-blur-md border-b border-slate-800 w-full shadow-2xl">
      {/* Top Header Row */}
      <div className="w-full max-w-[1920px] mx-auto px-3 sm:px-5 lg:px-8 py-2 sm:py-2.5 flex items-center justify-between gap-2 sm:gap-3">
        
        {/* Brand */}
        <div 
          onClick={() => { sound.playTick(); setActiveTab('prolist'); }}
          className="flex items-center gap-2 sm:gap-3 shrink-0 cursor-pointer group min-w-0"
        >
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-gradient-to-tr from-cyan-500 via-indigo-600 to-emerald-500 flex items-center justify-center shadow-lg shadow-cyan-900/50 shrink-0 group-hover:scale-105 transition-transform">
            <Sparkles className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
          </div>
          <div className="flex flex-col min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-sm sm:text-lg lg:text-xl font-bold tracking-tight text-white uppercase font-sans whitespace-nowrap">
                DO OR DIE
              </span>
              <span className="px-1.5 py-0.5 rounded-md bg-cyan-500/20 text-cyan-300 font-mono text-[9px] sm:text-[10px] font-semibold border border-cyan-500/40 shrink-0">
                PRO
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] sm:text-xs text-slate-300 font-normal whitespace-nowrap">
              <span className="font-mono text-cyan-400 font-medium tabular-nums">{totalProductsCount} Parts</span>
              <span className="text-slate-600 hidden xs:inline">·</span>
              <span className="text-emerald-400 font-medium font-mono hidden xs:inline">1$ = 3.67 D</span>
            </div>
          </div>
        </div>

        {/* Desktop & Landscape Tablet Navigation Tabs (Visible on lg+) */}
        <nav className="hidden lg:flex items-center gap-1 xl:gap-1.5 p-1.5 bg-[#0b1120] rounded-2xl border border-cyan-800/50 shadow-inner overflow-x-auto scrollbar-none min-w-0">
          {[
            { id: 'prolist', label: 'Catalog', badge: '11 Col' },
            { id: 'quiz', label: 'Quiz' },
            { id: 'photos', label: 'Photos', badge: 'Sheet' },
            { id: 'compat', label: 'Compatible LCDs', badge: 'Sheet' },
            { id: 'pricetracker', label: 'Price Tracker', badge: 'Sheet' },
            { id: 'register_company', label: 'Register Company', badge: 'Sheet' }
          ].map(tab => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => { sound.playTick(); setActiveTab(tab.id as AppTab); }}
                className={`px-2.5 xl:px-3.5 py-2 text-xs xl:text-sm font-semibold rounded-xl transition-all whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 min-h-[38px] ${
                  isActive
                    ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-lg shadow-cyan-500/30 font-bold'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <span>{tab.label}</span>
                {tab.badge && (
                  <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded font-semibold hidden xl:inline ${
                    isActive ? 'bg-cyan-950/80 text-cyan-200 border border-cyan-400/40' : 'bg-slate-800 text-slate-400'
                  }`}>
                    {tab.badge}
                  </span>
                )}
                {tab.id === 'quiz' && currentStreak > 2 && (
                  <span className="font-mono text-[10px] font-bold px-1.5 py-0.2 bg-amber-500 text-slate-950 rounded flex items-center gap-0.5">
                    <Flame className="w-3 h-3 fill-slate-950" />
                    <span>{currentStreak}</span>
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Action Buttons */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* Google Sheets Live Connection Status & Pending Queue Badge */}
          <button
            type="button"
            onClick={() => {
              sound.playTick();
              onOpenDbModal();
            }}
            title={`Google Sheets Status: ${statusMeta.label}${lastSyncedAt ? ` · Last synced: ${lastSyncedAt}` : ''}${pendingCount > 0 ? ` · ${pendingCount} pending offline change(s)` : ''}`}
            className={`px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer min-h-[38px] sm:min-h-[40px] whitespace-nowrap ${statusMeta.badgeClass}`}
          >
            {statusMeta.icon}
            <Database className="w-3.5 h-3.5 opacity-80 hidden sm:inline shrink-0" />
            <span className="hidden md:inline font-mono">{statusMeta.label}</span>
            {pendingCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-amber-500 text-slate-950 font-mono text-[10px] font-extrabold leading-none">
                {pendingCount}
              </span>
            )}
          </button>

          {/* DOWNLOAD BUTTON (PC & Mobile QR Code) */}
          <button
            type="button"
            onClick={() => {
              sound.playTick();
              onOpenInstallModal();
            }}
            className="px-2.5 sm:px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-600 via-indigo-600 to-purple-600 hover:from-cyan-500 hover:to-indigo-500 active:scale-95 text-white font-bold text-xs sm:text-sm shadow-lg shadow-cyan-950/60 border border-cyan-400/50 flex items-center gap-1.5 sm:gap-2 transition-all cursor-pointer min-h-[38px] sm:min-h-[40px] whitespace-nowrap"
            title="DOWNLOAD (PC Desktop & Mobile QR Code)"
          >
            <Download className="w-4 h-4 text-cyan-200 shrink-0" />
            <span className="font-extrabold tracking-wide uppercase">DOWNLOAD</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950/80 text-cyan-300 border border-cyan-400/30 hidden xl:inline">
              PC &amp; Mobile QR
            </span>
          </button>

          {/* Sound Toggle */}
          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundMuted ? 'Muted' : 'Sound On'}
            title={soundMuted ? 'Muted' : 'Sound On'}
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl border border-slate-700 bg-slate-900 text-slate-300 hover:text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            {soundMuted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4 text-cyan-400" />}
          </button>
        </div>

      </div>

      {/* Sub-header Navigation Bar (Visible on mobile & portrait tablets < lg) */}
      <div className="lg:hidden px-2.5 sm:px-5 pb-2 pt-0.5 overflow-x-auto scrollbar-none">
        <nav className="flex items-center gap-1.5 p-1 bg-[#0b101e] rounded-xl border border-cyan-900/40 w-max min-w-full">
          {[
            { id: 'prolist', label: 'Catalog', badge: '11 Col' },
            { id: 'quiz', label: 'Quiz' },
            { id: 'photos', label: 'Photos', badge: 'Sheet' },
            { id: 'compat', label: 'Compatible LCDs', badge: 'Sheet' },
            { id: 'pricetracker', label: 'Price Tracker', badge: 'Sheet' },
            { id: 'register_company', label: 'Register Company', badge: 'Sheet' }
          ].map(tab => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => { sound.playTick(); setActiveTab(tab.id as AppTab); }}
                className={`py-2 px-3 text-xs sm:text-sm font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 min-h-[38px] ${
                  isActive
                    ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-md shadow-cyan-900/40 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                {tab.badge && (
                  <span className={`text-[9px] font-mono px-1 rounded hidden sm:inline ${
                    isActive ? 'bg-cyan-950 text-cyan-200' : 'bg-slate-800 text-slate-400'
                  }`}>
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
};

