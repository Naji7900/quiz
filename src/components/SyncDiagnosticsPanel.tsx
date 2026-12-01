import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  WifiOff,
  XCircle
} from 'lucide-react';
import {
  ConnectionState,
  ConflictRecord,
  DEFAULT_SPREADSHEET_ID,
  GoogleSheetsService,
  PendingSyncOperation,
  SyncLogEntry
} from '../services/googleSheetsService';
import { sound } from '../services/soundService';

export interface SyncDiagnosticsPanelProps {
  connectionState?: ConnectionState;
  lastSyncedAt?: string | null;
  lastSyncError?: string | null;
  pendingQueue?: PendingSyncOperation[];
  syncLogs?: SyncLogEntry[];
  conflicts?: ConflictRecord[];
  syncIntervalSec?: number;
  isSyncingFromSheet?: boolean;
  onUpdateSyncInterval?: (sec: number) => void;
  onRetryPendingQueue?: () => void;
  onRemovePendingOp?: (id: string) => void;
  onClearPendingQueue?: () => void;
  onManualTwoWaySync?: () => void;
}

export const SyncDiagnosticsPanel: React.FC<SyncDiagnosticsPanelProps> = ({
  connectionState = 'connected',
  lastSyncedAt = null,
  lastSyncError = null,
  pendingQueue = [],
  syncLogs = [],
  conflicts = [],
  syncIntervalSec = 60,
  isSyncingFromSheet = false,
  onUpdateSyncInterval,
  onRetryPendingQueue,
  onRemovePendingOp,
  onClearPendingQueue,
  onManualTwoWaySync
}) => {
  const [proxyHealth, setProxyHealth] = useState<{
    success: boolean;
    spreadsheetId: string;
    hasSecret: boolean;
    urlValid: boolean;
    maskedUrl: string;
  } | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [activeLogTab, setActiveLogTab] = useState<'queue' | 'conflicts' | 'logs'>('queue');

  const checkHealth = async () => {
    setCheckingHealth(true);
    try {
      const h = await GoogleSheetsService.getServerHealth();
      setProxyHealth(h);
    } finally {
      setCheckingHealth(false);
    }
  };

  useEffect(() => {
    checkHealth();
  }, []);

  const stateBadge = (() => {
    switch (connectionState) {
      case 'synchronizing':
        return {
          cls: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50',
          icon: <RefreshCw className="w-3.5 h-3.5 animate-spin" />,
          label: 'Synchronizing...'
        };
      case 'connecting':
        return {
          cls: 'bg-amber-500/20 text-amber-300 border-amber-500/50',
          icon: <RefreshCw className="w-3.5 h-3.5 animate-spin" />,
          label: 'Connecting...'
        };
      case 'offline':
        return {
          cls: 'bg-slate-800 text-slate-300 border-slate-600',
          icon: <WifiOff className="w-3.5 h-3.5 text-slate-400" />,
          label: 'Offline (Queue Active)'
        };
      case 'error':
        return {
          cls: 'bg-rose-500/20 text-rose-300 border-rose-500/50',
          icon: <XCircle className="w-3.5 h-3.5 text-rose-400" />,
          label: 'Sync Error'
        };
      default:
        return {
          cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50',
          icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />,
          label: 'Connected'
        };
    }
  })();

  const spreadsheetLink = `https://docs.google.com/spreadsheets/d/${DEFAULT_SPREADSHEET_ID}/edit`;

  return (
    <div className="p-4 sm:p-5 rounded-2xl bg-[#070c18] border border-cyan-500/35 space-y-4 shadow-xl">
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Activity className="w-4 h-4 text-cyan-400" />
            <h4 className="text-sm font-bold text-white">
              Two-Way Sync & Server Proxy Diagnostics
            </h4>
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${stateBadge.cls}`}>
              {stateBadge.icon}
              <span>{stateBadge.label}</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-400">
            <span>
              Bound Sheet ID:{' '}
              <a
                href={spreadsheetLink}
                target="_blank"
                rel="noopener noreferrer"
                className="text-cyan-300 hover:underline inline-flex items-center gap-1 font-bold"
              >
                <span>{DEFAULT_SPREADSHEET_ID}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </span>
            {lastSyncedAt && (
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <Clock className="w-3 h-3" />
                <span>Last Sync: {lastSyncedAt}</span>
              </span>
            )}
          </div>
        </div>

        {/* Manual Sync + Auto-Sync Interval */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onUpdateSyncInterval && (
            <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs">
              <span className="text-slate-400 text-[11px]">Auto-Sync:</span>
              <select
                value={syncIntervalSec}
                onChange={(e) => {
                  sound.playTick();
                  onUpdateSyncInterval(Number(e.target.value));
                }}
                className="bg-transparent text-cyan-300 font-mono font-bold text-xs outline-none cursor-pointer"
              >
                <option value={30} className="bg-slate-900 text-white">Every 30s</option>
                <option value={60} className="bg-slate-900 text-white">Every 60s</option>
                <option value={300} className="bg-slate-900 text-white">Every 5m</option>
                <option value={0} className="bg-slate-900 text-white">Manual Only</option>
              </select>
            </div>
          )}

          {onManualTwoWaySync && (
            <button
              type="button"
              disabled={isSyncingFromSheet}
              onClick={() => {
                sound.playTick();
                onManualTwoWaySync();
              }}
              className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shadow-md"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingFromSheet ? 'animate-spin' : ''}`} />
              <span>{isSyncingFromSheet ? 'Syncing...' : 'Sync Two-Way Now'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Error Detail Banner */}
      {lastSyncError && (
        <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/50 text-rose-200 text-xs flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div className="flex-1">
            <span className="font-bold text-rose-300 block">Last Sync Error Details:</span>
            <span className="font-mono text-[11px]">{lastSyncError}</span>
          </div>
        </div>
      )}

      {/* Server Proxy Health Row */}
      <div className="p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 text-xs">
          <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-200">
            <Server className="w-4 h-4 text-indigo-400" />
            <span>Express Server Proxy (/api/sheets/*)</span>
            {proxyHealth ? (
              <span className={`px-2 py-0.5 rounded text-[10px] font-mono ${
                proxyHealth.success && proxyHealth.urlValid
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
              }`}>
                {proxyHealth.success && proxyHealth.urlValid ? 'PROXY ONLINE' : 'PROXY ATTENTION'}
              </span>
            ) : (
              <span className="text-[10px] text-slate-400 font-mono">Checking...</span>
            )}
          </div>
          {proxyHealth && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-400">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className={`w-3.5 h-3.5 ${proxyHealth.hasSecret ? 'text-emerald-400' : 'text-amber-400'}`} />
                <span>
                  Shared Secret:{' '}
                  <strong className={proxyHealth.hasSecret ? 'text-emerald-300' : 'text-amber-300'}>
                    {proxyHealth.hasSecret ? 'Configured on Server' : 'Not Set in Env'}
                  </strong>
                </span>
              </span>
              <span>
                Web App Endpoint:{' '}
                <strong className={proxyHealth.urlValid ? 'text-cyan-300' : 'text-rose-300'}>
                  {proxyHealth.maskedUrl}
                </strong>
              </span>
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={checkingHealth}
          onClick={checkHealth}
          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-cyan-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
          <span>Check Proxy Health</span>
        </button>
      </div>

      {/* Diagnostic Sub-tabs: Pending Retry Queue / Conflicts / SYNC LOG */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveLogTab('queue')}
              className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer transition-colors ${
                activeLogTab === 'queue'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/50'
                  : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-white'
              }`}
            >
              Pending Retry Queue ({pendingQueue.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveLogTab('conflicts')}
              className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer transition-colors ${
                activeLogTab === 'conflicts'
                  ? 'bg-rose-500/20 text-rose-200 border border-rose-500/50'
                  : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-white'
              }`}
            >
              Conflicts Resolved ({conflicts.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveLogTab('logs')}
              className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer transition-colors ${
                activeLogTab === 'logs'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/50'
                  : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-white'
              }`}
            >
              Sheet SYNC LOG ({syncLogs.length})
            </button>
          </div>

          {activeLogTab === 'queue' && pendingQueue.length > 0 && (
            <div className="flex items-center gap-2">
              {onRetryPendingQueue && (
                <button
                  type="button"
                  onClick={onRetryPendingQueue}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry All ({pendingQueue.length})</span>
                </button>
              )}
              {onClearPendingQueue && (
                <button
                  type="button"
                  onClick={onClearPendingQueue}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-slate-300 hover:text-rose-200 text-[11px] font-semibold cursor-pointer"
                >
                  Clear Queue
                </button>
              )}
            </div>
          )}
        </div>

        {/* Queue View */}
        {activeLogTab === 'queue' && (
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 max-h-48 overflow-y-auto text-xs space-y-2">
            {pendingQueue.length === 0 ? (
              <p className="text-slate-500 text-center py-2">
                No failed or offline operations waiting in queue. All changes are up to date.
              </p>
            ) : (
              pendingQueue.map(op => (
                <div
                  key={op.id}
                  className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-amber-200 truncate">
                      {op.label || op.action}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 truncate">
                      Action: {op.action} · Attempts: {op.attempts}
                      {op.lastError ? ` · Error: ${op.lastError}` : ''}
                    </div>
                  </div>
                  {onRemovePendingOp && (
                    <button
                      type="button"
                      onClick={() => onRemovePendingOp(op.id)}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/50 text-slate-400 hover:text-rose-200 cursor-pointer shrink-0"
                      title="Dismiss operation"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* Conflicts View */}
        {activeLogTab === 'conflicts' && (
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 max-h-48 overflow-y-auto text-xs space-y-2">
            {conflicts.length === 0 ? (
              <p className="text-slate-500 text-center py-2">
                No sync conflicts logged. Policy: Google Sheet wins &amp; logs discrepancies.
              </p>
            ) : (
              conflicts.slice(0, 30).map(c => (
                <div key={c.id} className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">{c.label}</span>
                    <span className="px-2 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-700/60 font-mono text-[10px]">
                      {c.resolution}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    Local: <span className="text-amber-300">{c.localSummary}</span> → Sheet:{' '}
                    <span className="text-emerald-300">{c.sheetSummary}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* SYNC LOG View */}
        {activeLogTab === 'logs' && (
          <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 max-h-48 overflow-y-auto text-xs space-y-1.5">
            {syncLogs.length === 0 ? (
              <p className="text-slate-500 text-center py-2">
                No spreadsheet SYNC LOG entries fetched yet. Run "Sync Two-Way Now" to load logs.
              </p>
            ) : (
              syncLogs.slice(0, 30).map((log, i) => (
                <div key={`${log.timestamp}-${i}`} className="p-2 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between gap-2 text-[11px] font-mono">
                  <div className="min-w-0">
                    <span className="text-cyan-300 font-bold">{log.action}</span>{' '}
                    <span className="text-slate-300">{log.summary}</span>
                  </div>
                  <span className="text-slate-500 shrink-0">
                    {log.timestamp ? new Date(log.timestamp).toLocaleTimeString() : ''}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
