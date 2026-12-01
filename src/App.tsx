/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { WifiOff, Download, Database, BookOpen, Layers, RefreshCw, ExternalLink, CheckCircle2, CloudUpload, Check, Upload, Trash2, Code2, AlertCircle, Lock, ShieldCheck, Eye, EyeOff } from 'lucide-react';
import { TopNav, AppTab } from './components/TopNav';
import { ProListView } from './components/ProListView';
import { QuizView } from './components/QuizView';
import { PhotosView } from './components/PhotosView';
import { CompatView } from './components/CompatView';
import { PriceTrackerView } from './components/PriceTrackerView';
import { SheetsDatabaseView } from './components/SheetsDatabaseView';
import { RegisterCompanyView } from './components/RegisterCompanyView';
import { GoogleSheetModal } from './components/GoogleSheetModal';
import { InstallModal } from './components/InstallModal';
import { Upload11ColumnsModal } from './components/Upload11ColumnsModal';
import { FormatAllModal } from './components/FormatAllModal';
import { AppsScriptCodeModal } from './components/AppsScriptCodeModal';
import type { BulkSaveRowResult, BulkCommittedEntry } from './components/BulkAddPartsModal';
import { 
  INITIAL_DATA, 
  INITIAL_COMPAT, 
  INITIAL_CHANGES, 
  INITIAL_PHOTOS,
  INITIAL_PRICE_CHANGES,
  INITIAL_COMPARE_ITEMS,
  getAllFlattenedParts, 
  SparePartItem, 
  CompatItem, 
  PhotoItem,
  PriceChangeRecord,
  CompareItem, 
  ChangeItem,
  RegisteredCompany,
  INITIAL_REGISTERED_COMPANIES,
  getNextSequentialDxId,
  detectOriginFromCompany,
  dedupeSpareParts,
  normalizeProductKey,
  normalizeCargoKey
} from './data/initialData';
import { getNajiHassanCatalog } from './data/najiHassanCatalog';
import {
  GoogleSheetsService,
  CompleteSuiteRestoreResult,
  DEFAULT_WEB_APP_URL,
  DEFAULT_SPREADSHEET_ID,
  ConnectionState,
  PendingSyncOperation,
  SyncLogEntry,
  ConflictRecord,
  QuizHistoryRecord,
  QuizProgressRecord
} from './services/googleSheetsService';
import { sound } from './services/soundService';
import { useOnlineStatus } from './hooks/useOnlineStatus';

const STORAGE_KEY_PHOTOS = 'spareparts_photos_v2';
const STORAGE_KEY_COMPAT = 'spareparts_compat_v2';
const STORAGE_KEY_PRICE_CHANGES = 'spareparts_price_changes_v2';
const STORAGE_KEY_REGISTERED_COMPANIES = 'spareparts_registered_companies_v4';
const STORAGE_KEY_REJECTED_COMPANIES = 'spareparts_rejected_companies_v1';
const STORAGE_KEY_DELETED_COMPANIES = 'spareparts_deleted_companies_v1';
const STORAGE_KEY_YUAN_RATE = 'spareparts_yuan_rate_v2';
const STORAGE_KEY_EXPENSE_RATE = 'spareparts_saved_expense_rate_v1';
const STORAGE_KEY_AIR_CARGO_RATE = 'spareparts_air_cargo_rate_v1';
const STORAGE_KEY_SEA_CARGO_RATE = 'spareparts_sea_cargo_rate_v1';
const STORAGE_KEY_ARCHIVED_PARTS = 'spareparts_archived_parts_v1';
const STORAGE_KEY_SYNC_LOGS = 'spareparts_sync_logs_v1';
const STORAGE_KEY_CONFLICTS = 'spareparts_conflicts_v1';
const STORAGE_KEY_QUIZ_HISTORY = 'spareparts_quiz_history_v1';
const STORAGE_KEY_QUIZ_PROGRESS = 'spareparts_quiz_progress_v1';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('prolist');
  const [isDbModalOpen, setIsDbModalOpen] = useState(false);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isFormatModalOpen, setIsFormatModalOpen] = useState(false);
  const [isAppsScriptModalOpen, setIsAppsScriptModalOpen] = useState(false);
  const [soundMuted, setSoundMuted] = useState(() => sound.getMuted());
  const [currentStreak, setCurrentStreak] = useState(0);

  const isOnline = useOnlineStatus();

  // User configurable Google Apps Script Web App URL ("MEEL AAN GALIYO")
  const [appsScriptUrl, setAppsScriptUrl] = useState<string>(() => {
    return GoogleSheetsService.getSavedConfig().webAppUrl || DEFAULT_WEB_APP_URL;
  });
  const [isUrlSaved, setIsUrlSaved] = useState(false);

  const handleUpdateAppsScriptUrl = (newUrl: string) => {
    setAppsScriptUrl(newUrl);
    const trimmed = newUrl.trim();
    if (trimmed) {
      GoogleSheetsService.saveConfig({ webAppUrl: trimmed });
    }
    setIsUrlSaved(true);
    setTimeout(() => setIsUrlSaved(false), 2500);
  };

  const [isTestingUrl, setIsTestingUrl] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'connecting'
  );
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [pendingQueue, setPendingQueue] = useState<PendingSyncOperation[]>(() =>
    GoogleSheetsService.getPendingQueue()
  );
  const [syncIntervalSec, setSyncIntervalSec] = useState<number>(() =>
    GoogleSheetsService.getSavedConfig().syncIntervalSec ?? 60
  );
  const [proxyAuthState, setProxyAuthState] = useState<{
    checking: boolean;
    authenticated: boolean;
    setupRequired: boolean;
    mode: string;
  }>({
    checking: true,
    authenticated: false,
    setupRequired: false,
    mode: 'checking'
  });
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [authPasscodeInput, setAuthPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);

  const [archivedParts, setArchivedParts] = useState<SparePartItem[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_ARCHIVED_PARTS);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_SYNC_LOGS);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [conflicts, setConflicts] = useState<ConflictRecord[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_CONFLICTS);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [quizHistory, setQuizHistory] = useState<QuizHistoryRecord[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_QUIZ_HISTORY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [quizProgress, setQuizProgress] = useState<QuizProgressRecord | null>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_QUIZ_PROGRESS);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch {}
    return null;
  });

  const refreshPendingQueue = useCallback(() => {
    setPendingQueue(GoogleSheetsService.getPendingQueue());
  }, []);

  const handleTestConnection = async () => {
    const url = appsScriptUrl.trim();
    if (!url) {
      sound.playWrong();
      setTestResult({ ok: false, message: 'Please enter the Apps Script Web App URL (/exec)' });
      setTimeout(() => setTestResult(null), 4000);
      return;
    }
    setIsTestingUrl(true);
    setTestResult(null);
    sound.playTick();
    try {
      const res = await GoogleSheetsService.testConnection(url);
      if (res.success) {
        sound.playVictory();
        setConnectionState('connected');
        setLastSyncError(null);
        setTestResult({ ok: true, message: `100% OK: Connected to "${res.sheetName || 'Google Sheet'}"!` });
      } else {
        sound.playWrong();
        setConnectionState('error');
        setLastSyncError(res.message);
        setTestResult({ ok: false, message: res.message });
      }
    } catch (e: any) {
      sound.playWrong();
      setConnectionState('error');
      setLastSyncError(e.message || 'Connection failed');
      setTestResult({ ok: false, message: e.message || 'Connection failed' });
    } finally {
      setIsTestingUrl(false);
      setTimeout(() => setTestResult(null), 6000);
    }
  };

  // Saved Optional Expense $ (Shipping / Customs) Rate (Requirement 1: User editable & always added to USD+)
  const [expenseRate, setExpenseRate] = useState<number>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_EXPENSE_RATE);
      if (stored !== null) {
        const parsed = parseFloat(stored);
        if (!isNaN(parsed) && parsed >= 0) return parsed;
      }
    } catch {}
    return 0;
  });

  // Saved Default Cargo & Shipping Rates (By Air = $0.65, By Sea = $0.20)
  const [airCargoRate, setAirCargoRate] = useState<number>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_AIR_CARGO_RATE);
      if (stored !== null) {
        const parsed = parseFloat(stored);
        if (!isNaN(parsed) && parsed >= 0) return parsed;
      }
    } catch {}
    return 0.65;
  });

  const [seaCargoRate, setSeaCargoRate] = useState<number>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_SEA_CARGO_RATE);
      if (stored !== null) {
        const parsed = parseFloat(stored);
        if (!isNaN(parsed) && parsed >= 0) return parsed;
      }
    } catch {}
    return 0.2;
  });

  const handleUpdateAirCargoRate = (newRate: number) => {
    if (isNaN(newRate) || newRate < 0) return;
    const cleanRate = Number(newRate.toFixed(2));
    setAirCargoRate(cleanRate);
    try {
      localStorage.setItem(STORAGE_KEY_AIR_CARGO_RATE, String(cleanRate));
    } catch {}
    const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || appsScriptUrl.trim();
    GoogleSheetsService.updateSettings({ air_cargo_rate: cleanRate }, endpoint).then(() => refreshPendingQueue());
  };

  const handleUpdateSeaCargoRate = (newRate: number) => {
    if (isNaN(newRate) || newRate < 0) return;
    const cleanRate = Number(newRate.toFixed(2));
    setSeaCargoRate(cleanRate);
    try {
      localStorage.setItem(STORAGE_KEY_SEA_CARGO_RATE, String(cleanRate));
    } catch {}
    const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || appsScriptUrl.trim();
    GoogleSheetsService.updateSettings({ sea_cargo_rate: cleanRate }, endpoint).then(() => refreshPendingQueue());
  };

  const handleUpdateExpenseRate = (newRate: number, applyToAll: boolean = false) => {
    if (isNaN(newRate) || newRate < 0) return;
    const cleanRate = Number(newRate.toFixed(2));
    setExpenseRate(cleanRate);
    try {
      localStorage.setItem(STORAGE_KEY_EXPENSE_RATE, String(cleanRate));
    } catch {}

    const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || appsScriptUrl.trim();
    GoogleSheetsService.updateSettings({ expense_rate: cleanRate }, endpoint).then(() => refreshPendingQueue());

    if (applyToAll) {
      setParts(prevParts => {
        const updated = prevParts.map(p => {
          const newUsd = Number(((p.d / 3.67) + cleanRate).toFixed(2));
          return {
            ...p,
            expense: cleanRate,
            usd: newUsd,
            salesPrice: p.salesPrice && Math.abs(p.salesPrice - p.usd) < 0.05 ? newUsd : (p.salesPrice || newUsd)
          };
        });
        GoogleSheetsService.saveCustomParts(updated);
        return updated;
      });
    }
  };

  // Manual Yuan-to-USD exchange rate state (Requirement 1: Manual input for Yuan, Dirham auto 3.67)
  const [yuanRate, setYuanRate] = useState<number>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_YUAN_RATE);
      if (stored) {
        const parsed = parseFloat(stored);
        if (!isNaN(parsed) && parsed > 0) return parsed;
      }
    } catch {}
    return 7.23;
  });

  const handleUpdateYuanRate = (newRate: number) => {
    if (isNaN(newRate) || newRate <= 0) return;
    const cleanRate = Number(newRate.toFixed(4));
    setYuanRate(cleanRate);
    try {
      localStorage.setItem(STORAGE_KEY_YUAN_RATE, String(cleanRate));
    } catch {}
    const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || appsScriptUrl.trim();
    GoogleSheetsService.updateSettings({ yuan_rate: cleanRate }, endpoint).then(() => refreshPendingQueue());

    // Recalculate Yuan value for standard products using the manual rate, preserving custom parts
    setParts(prevParts => {
      const updated = prevParts.map(p => {
        if (p.isCustom) return p;
        return {
          ...p,
          yuan: Number(((p.d / 3.67) * cleanRate).toFixed(2))
        };
      });
      GoogleSheetsService.saveCustomParts(updated);
      return updated;
    });
  };

  // 1. Catalog Parts State - Default to the user's authentic 584-product NAJI HASSAN catalog
  const [parts, setParts] = useState<SparePartItem[]>(() => {
    if (GoogleSheetsService.isFormattedEmpty()) {
      return [];
    }
    const custom = GoogleSheetsService.getCustomParts();
    const sourceParts = custom.length >= 300 ? custom : getNajiHassanCatalog();
    const mapped = sourceParts.map((p, idx) => {
      const isOld13 = p.salesPrice && p.usd && Math.abs(p.salesPrice - Number((p.usd * 1.3).toFixed(2))) < 0.05;
      const salesPrice = isOld13 || !p.salesPrice ? p.usd : p.salesPrice;

      return {
        ...p,
        companyName: p.companyName,
        salesPrice,
        salesPriceD: Number((salesPrice * 3.67).toFixed(1)),
        quantity: p.quantity || (idx % 7 === 0 ? 10 : idx % 5 === 0 ? 5 : idx % 3 === 0 ? 3 : idx % 2 === 0 ? 2 : 1),
        purchaseDate: p.purchaseDate || (idx % 4 === 0 ? "2026-11-04" : idx % 3 === 0 ? "2026-11-02" : idx % 2 === 0 ? "2026-10-28" : "2026-10-15")
      };
    });
    const deduped = dedupeSpareParts(mapped);
    if (custom.length > 0 && deduped.length !== mapped.length) {
      GoogleSheetsService.saveCustomParts(deduped);
    }
    return deduped;
  });

  // 2. Compatible LCDs State
  const [compatList, setCompatList] = useState<CompatItem[]>(() => {
    if (GoogleSheetsService.isFormattedEmpty()) return [];
    try {
      const stored = localStorage.getItem(STORAGE_KEY_COMPAT);
      if (stored) return JSON.parse(stored);
    } catch {}
    return INITIAL_COMPAT;
  });

  // 3. Photos State (Image upload, name, link, short description)
  const [photosList, setPhotosList] = useState<PhotoItem[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_PHOTOS);
      if (stored) return JSON.parse(stored);
    } catch {}
    return INITIAL_PHOTOS;
  });

  // 4. Product Price Changes State (Price Decrease & Price Increase)
  const [priceChanges, setPriceChanges] = useState<PriceChangeRecord[]>(() => {
    if (GoogleSheetsService.isFormattedEmpty()) return [];
    try {
      const stored = localStorage.getItem(STORAGE_KEY_PRICE_CHANGES);
      if (stored) return JSON.parse(stored);
    } catch {}
    return INITIAL_PRICE_CHANGES;
  });

  // 5. Register Company State (Synchronized with Google Sheets)
  const [registeredCompanies, setRegisteredCompanies] = useState<RegisteredCompany[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_REGISTERED_COMPANIES);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return INITIAL_REGISTERED_COMPANIES;
  });

  const [deletedCompanies, setDeletedCompanies] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_DELETED_COMPANIES);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [catalogCompanyFilter, setCatalogCompanyFilter] = useState<string>('__all__');

  const unmarkCompanyDeleted = (name: string) => {
    const cleanLower = name.trim().toLowerCase();
    if (!cleanLower) return;
    setDeletedCompanies(prev => {
      if (!prev.includes(cleanLower)) return prev;
      const next = prev.filter(n => n !== cleanLower);
      try {
        localStorage.setItem(STORAGE_KEY_DELETED_COMPANIES, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const handleAddRegisteredCompany = (comp: Omit<RegisteredCompany, 'id'>) => {
    unmarkCompanyDeleted(comp.name);
    const newComp: RegisteredCompany = {
      ...comp,
      id: `comp-${Date.now()}`
    };
    setRegisteredCompanies(prev => {
      const exists = prev.some(c => c.name.toLowerCase() === comp.name.toLowerCase());
      const next = exists
        ? prev.map(c => c.name.toLowerCase() === comp.name.toLowerCase() ? { ...c, ...comp } : c)
        : [newComp, ...prev];
      try {
        localStorage.setItem(STORAGE_KEY_REGISTERED_COMPANIES, JSON.stringify(next));
      } catch {}
      return next;
    });

    // Auto-sync to Google Sheet tab "REGISTERED COMPANIES"
    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || appsScriptUrl.trim();
    if (endpoint) {
      GoogleSheetsService.syncCompanyToGoogleSheet(endpoint, newComp, 'add').then(res => {
        refreshPendingQueue();
        if (!res.success) {
          showToast(
            res.queued ? `Offline/Queue: Company "${newComp.name}" queued for sync.` : `⚠️ Sheet sync error: ${res.message}`,
            res.queued ? 'info' : 'error'
          );
        }
      });
    }
  };

  // Automatic company registration when a new company is entered in Add Part or catalog
  const handleRegisterCompanyName = (companyName: string) => {
    if (!companyName.trim()) return;
    const cleanName = companyName.trim();
    unmarkCompanyDeleted(cleanName);
    const newComp: RegisteredCompany = {
      id: `comp-${Date.now()}`,
      name: cleanName,
      phoneNo: '+971 50 000 0000',
      location: 'Dubai / China Market',
      note: `Registered automatically from Catalog: ${cleanName}`,
      createdAt: new Date().toISOString().split('T')[0],
      status: 'preferred',
      category: 'Spare Parts Supplier'
    };
    let didCreate = false;
    setRegisteredCompanies(prev => {
      const existing = prev.find(c => c.name.toLowerCase() === cleanName.toLowerCase());
      if (existing) {
        if (existing.status === 'archived') {
          const next = prev.map(c => c.id === existing.id ? { ...c, status: 'active' as const } : c);
          try {
            localStorage.setItem(STORAGE_KEY_REGISTERED_COMPANIES, JSON.stringify(next));
          } catch {}
          return next;
        }
        return prev;
      }
      didCreate = true;
      const next = [newComp, ...prev];
      try {
        localStorage.setItem(STORAGE_KEY_REGISTERED_COMPANIES, JSON.stringify(next));
      } catch {}
      return next;
    });
    if (didCreate) {
      const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || appsScriptUrl.trim();
      if (endpoint) {
        GoogleSheetsService.syncCompanyToGoogleSheet(endpoint, newComp, 'add').then(() => refreshPendingQueue());
      }
    }
  };

  // Archive a company name cleanly (Registered directory, preset dropdown filter) without destroying historical Sheet data
  const handleDeleteCompanyName = (companyName: string) => {
    const clean = companyName.trim();
    const cleanLower = clean.toLowerCase();
    if (!cleanLower) return;

    setDeletedCompanies(prev => {
      if (prev.includes(cleanLower)) return prev;
      const next = [...prev, cleanLower];
      try {
        localStorage.setItem(STORAGE_KEY_DELETED_COMPANIES, JSON.stringify(next));
      } catch {}
      return next;
    });

    const matchingComp = registeredCompanies.find(c => c.name.trim().toLowerCase() === cleanLower);
    setRegisteredCompanies(prev => {
      const next = prev.map(c =>
        c.name.trim().toLowerCase() === cleanLower ? { ...c, status: 'archived' as const } : c
      );
      try {
        localStorage.setItem(STORAGE_KEY_REGISTERED_COMPANIES, JSON.stringify(next));
      } catch {}
      return next;
    });

    if (catalogCompanyFilter.trim().toLowerCase() === cleanLower) {
      setCatalogCompanyFilter('__all__');
    }

    const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || GoogleSheetsService.getSavedConfig().sheetUrl || appsScriptUrl.trim();
    if (endpoint && matchingComp) {
      GoogleSheetsService.syncCompanyToGoogleSheet(endpoint, { ...matchingComp, status: 'archived' }, 'archive').then(res => {
        refreshPendingQueue();
        if (!res.success && !res.queued) {
          showToast(`⚠️ Failed to archive company in Sheet: ${res.message}`, 'error');
        }
      });
    }
  };

  const handleUpdateRegisteredCompany = (id: string, updated: Partial<RegisteredCompany>) => {
    const existing = registeredCompanies.find(c => c.id === id);
    const finalComp: RegisteredCompany | undefined = existing ? { ...existing, ...updated } : undefined;
    setRegisteredCompanies(prev => {
      const next = prev.map(c => (c.id === id ? { ...c, ...updated } : c));
      try {
        localStorage.setItem(STORAGE_KEY_REGISTERED_COMPANIES, JSON.stringify(next));
      } catch {}
      return next;
    });

    // Auto-sync to Google Sheet tab "REGISTERED COMPANIES"
    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || appsScriptUrl.trim();
    if (endpoint && finalComp) {
      GoogleSheetsService.syncCompanyToGoogleSheet(endpoint, finalComp, 'update', existing?.name).then(res => {
        refreshPendingQueue();
        if (!res.success) {
          showToast(
            res.queued ? `Offline/Queue: Update to "${finalComp.name}" queued.` : `⚠️ Sheet update failed: ${res.message}`,
            res.queued ? 'info' : 'error'
          );
        }
      });
    }
  };

  const handleDeleteRegisteredCompany = (id: string) => {
    const toArchive = registeredCompanies.find(c => c.id === id);
    if (!toArchive) return;
    const archivedComp: RegisteredCompany = { ...toArchive, status: 'archived' };
    setRegisteredCompanies(prev => {
      const next = prev.map(c => (c.id === id ? archivedComp : c));
      try {
        localStorage.setItem(STORAGE_KEY_REGISTERED_COMPANIES, JSON.stringify(next));
      } catch {}
      return next;
    });

    // Auto-sync archive status to Google Sheet (archive, never destroy)
    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || appsScriptUrl.trim();
    if (endpoint) {
      GoogleSheetsService.syncCompanyToGoogleSheet(endpoint, archivedComp, 'archive').then(res => {
        refreshPendingQueue();
        if (res.success) {
          showToast(`📦 Company "${archivedComp.name}" archived in Google Sheet.`, 'info');
        } else {
          showToast(
            res.queued ? `Company "${archivedComp.name}" archived locally & queued for Sheet.` : `⚠️ Sheet archive failed: ${res.message}`,
            res.queued ? 'info' : 'error'
          );
        }
      });
    }
  };

  const handleRestoreRegisteredCompany = (id: string) => {
    const target = registeredCompanies.find(c => c.id === id);
    if (!target) return;
    unmarkCompanyDeleted(target.name);
    const restoredComp: RegisteredCompany = { ...target, status: 'active' };
    setRegisteredCompanies(prev => {
      const next = prev.map(c => (c.id === id ? restoredComp : c));
      try {
        localStorage.setItem(STORAGE_KEY_REGISTERED_COMPANIES, JSON.stringify(next));
      } catch {}
      return next;
    });

    const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || appsScriptUrl.trim();
    if (endpoint) {
      GoogleSheetsService.syncCompanyToGoogleSheet(endpoint, restoredComp, 'update', target.name).then(res => {
        refreshPendingQueue();
        if (res.success) {
          showToast(`✅ Company "${restoredComp.name}" restored to Active in Google Sheet.`, 'success');
        } else {
          showToast(
            res.queued ? `Company "${restoredComp.name}" restored locally & queued.` : `⚠️ Failed to restore company in Sheet: ${res.message}`,
            res.queued ? 'info' : 'error'
          );
        }
      });
    }
  };

  const handleClearAllCompanies = () => {
    setRegisteredCompanies([]);
    try {
      localStorage.setItem(STORAGE_KEY_REGISTERED_COMPANIES, JSON.stringify([]));
      localStorage.removeItem('spareparts_registered_companies_v2');
      localStorage.removeItem('spareparts_registered_companies_v3');
      localStorage.removeItem('spareparts_rejected_companies_v1');
    } catch {}
    setParts(prev => {
      const next = prev.map(p => ({ ...p, companyName: undefined }));
      GoogleSheetsService.saveCustomParts(next);
      return next;
    });
  };

  const handleSelectCompanyForCatalog = (companyName: string) => {
    setCatalogCompanyFilter(companyName);
    setActiveTab('prolist');
  };

  const handleAssignCompanyToParts = (companyName: string, partIds: string[]) => {
    if (!partIds.length || !companyName.trim()) return;
    const cleanComp = companyName.trim();
    handleRegisterCompanyName(cleanComp);
    const detectedOrigin = detectOriginFromCompany(registeredCompanies, cleanComp);
    const idSet = new Set(partIds);
    const updatedParts: SparePartItem[] = [];
    setParts(prev => {
      const next = dedupeSpareParts(prev.map(p => {
        if (idSet.has(p.id)) {
          const item: SparePartItem = {
            ...p,
            companyName: cleanComp,
            ...(detectedOrigin ? { origin: detectedOrigin } : {})
          };
          updatedParts.push(item);
          return item;
        }
        return p;
      }));
      GoogleSheetsService.saveCustomParts(next);
      return next;
    });
    const originTag = detectedOrigin ? ` (${detectedOrigin === 'China' ? '🇨🇳 China' : '🇦🇪 Dubai'})` : '';
    setBackupSuccessToast(`✅ Company "${cleanComp}"${originTag} assigned to ${partIds.length} product(s)!`);
    setTimeout(() => setBackupSuccessToast(null), 4000);
  };

  // Batch update Origin, Cargo/Shipping, and/or Company across selected or filtered catalog parts
  const handleBulkUpdateParts = (
    partIds: string[],
    updates: {
      origin?: 'Dubai' | 'China';
      shippingMethod?: 'air' | 'sea';
      companyName?: string;
    }
  ) => {
    if (!partIds.length) return;
    const cleanCompany = updates.companyName?.trim();
    if (cleanCompany) {
      handleRegisterCompanyName(cleanCompany);
    }
    const autoOrigin = !updates.origin && cleanCompany
      ? detectOriginFromCompany(registeredCompanies, cleanCompany)
      : undefined;
    const resolvedOrigin = updates.origin || autoOrigin;

    const idSet = new Set(partIds);
    const nextAirRate = typeof airCargoRate === 'number' && !isNaN(airCargoRate) && airCargoRate >= 0 ? airCargoRate : 0.65;
    const nextSeaRate = typeof seaCargoRate === 'number' && !isNaN(seaCargoRate) && seaCargoRate >= 0 ? seaCargoRate : 0.2;
    const activeYuanRate = typeof yuanRate === 'number' && !isNaN(yuanRate) && yuanRate > 0 ? yuanRate : 7.23;

    const updatedOriginals: SparePartItem[] = [];
    const updatedFinals: SparePartItem[] = [];
    const mapped = parts.map(p => {
      if (!idSet.has(p.id)) return p;
      updatedOriginals.push(p);
      const nextItem: SparePartItem = { ...p };

      if (cleanCompany) {
        nextItem.companyName = cleanCompany;
      }
      if (resolvedOrigin) {
        nextItem.origin = resolvedOrigin;
      }
      if (updates.shippingMethod) {
        const prevExp = typeof p.expense === 'number' && !isNaN(p.expense) ? p.expense : 0;
        const nextExp = updates.shippingMethod === 'sea' ? nextSeaRate : nextAirRate;
        nextItem.shippingMethod = updates.shippingMethod;
        nextItem.expense = nextExp;
        if (p.d > 0) {
          nextItem.usd = Number(((p.d / 3.67) + nextExp).toFixed(2));
        } else if (p.yuan && p.yuan > 0) {
          nextItem.usd = Number(((p.yuan / activeYuanRate) + nextExp).toFixed(2));
        } else {
          nextItem.usd = Number(Math.max(0, (p.usd - prevExp) + nextExp).toFixed(2));
        }
      }
      updatedFinals.push(nextItem);
      return nextItem;
    });
    const deduped = dedupeSpareParts(mapped);
    setParts(deduped);
    GoogleSheetsService.saveCustomParts(deduped);

    const summaryParts: string[] = [];
    if (resolvedOrigin) summaryParts.push(`Origin: ${resolvedOrigin}`);
    if (updates.shippingMethod) summaryParts.push(`Cargo: ${updates.shippingMethod === 'sea' ? 'By Sea' : 'By Air'}`);
    if (cleanCompany) summaryParts.push(`Company: ${cleanCompany}`);

    sound.playVictory();
    showToast(
      `✅ Updated ${updatedFinals.length || partIds.length} product(s)${summaryParts.length ? ` (${summaryParts.join(' · ')})` : ''}!`,
      'success',
      4500
    );

    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || DEFAULT_WEB_APP_URL;
    if (endpoint && updatedFinals.length > 0) {
      const syncOp =
        updatedFinals.length === 1 && updatedOriginals[0]
          ? GoogleSheetsService.updateInGoogleSheet(
              endpoint,
              updatedOriginals[0].name,
              updatedFinals[0],
              updatedOriginals[0].companyName,
              updatedOriginals[0].shippingMethod
            )
          : GoogleSheetsService.bulkUpdateInGoogleSheet(endpoint, updatedFinals);

      syncOp.then(res => {
        refreshPendingQueue();
        if (res.success) {
          markSyncedNow();
        } else {
          setConnectionState(res.queued ? 'offline' : 'error');
          setLastSyncError(res.message);
          showToast(
            res.queued
              ? `⏳ Bulk update (${updatedFinals.length}) queued for Google Sheet.`
              : `⚠️ Bulk update Sheet sync failed: ${res.message}`,
            res.queued ? 'info' : 'error',
            5000
          );
        }
      });
    }
  };

  // Price Tracker deep link filter & modal triggers
  const [priceTrackerFilter, setPriceTrackerFilter] = useState<'all' | 'decrease' | 'increase' | 'new'>('all');
  const [priceTrackerOpenModal, setPriceTrackerOpenModal] = useState<'change' | 'new_product' | null>(null);

  const handleNavigateToPriceTracker = (
    filter: 'all' | 'increase' | 'decrease' | 'new' = 'all',
    openModal?: 'change' | 'new_product' | null
  ) => {
    sound.playTick();
    setPriceTrackerFilter(filter);
    setPriceTrackerOpenModal(openModal || null);
    setActiveTab('pricetracker');
  };

  const [changesList, setChangesList] = useState<ChangeItem[]>(() => {
    if (GoogleSheetsService.isFormattedEmpty()) return [];
    return INITIAL_CHANGES;
  });

  const [compareItems, setCompareItems] = useState<CompareItem[]>(() => {
    if (GoogleSheetsService.isFormattedEmpty()) return [];
    const config = GoogleSheetsService.getSavedConfig();
    return config.liveCompareItems.length > 0 ? config.liveCompareItems : INITIAL_COMPARE_ITEMS;
  });

  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => {
    return GoogleSheetsService.getSavedConfig().lastSyncedAt;
  });

  const [isSyncingFromSheet, setIsSyncingFromSheet] = useState(false);
  const [isBackingUpSuite, setIsBackingUpSuite] = useState(false);
  const [backupSuccessToast, setBackupSuccessToast] = useState<string | null>(null);
  const [toastVariant, setToastVariant] = useState<'success' | 'error' | 'info'>('success');
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (msg: string, variant: 'success' | 'error' | 'info' = 'success', duration: number = 4500) => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToastVariant(variant);
      setBackupSuccessToast(msg);
      toastTimerRef.current = setTimeout(() => setBackupSuccessToast(null), duration);
    },
    []
  );

  const markSyncedNow = useCallback(() => {
    const syncedTime = new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    setLastSyncedAt(syncedTime);
    setConnectionState('connected');
    setLastSyncError(null);
    GoogleSheetsService.saveConfig({
      lastSyncedAt: syncedTime,
      isFormattedEmpty: false
    });
  }, []);

  // Refs for stable conflict detection inside focus/interval/online two-way sync
  const partsRef = useRef(parts);
  partsRef.current = parts;
  const companiesRef = useRef(registeredCompanies);
  companiesRef.current = registeredCompanies;
  const syncInFlightRef = useRef(false);
  const syncPromiseRef = useRef<Promise<void> | null>(null);
  const lastSyncTimestampRef = useRef(0);

  // Conflict detection & Sheet-wins hydration helper
  const applyCompleteSuiteData = useCallback((data: CompleteSuiteRestoreResult, playSoundEffect = false) => {
    if (playSoundEffect) {
      sound.playVictory();
    }

    // 1. Detect local vs Sheet conflicts using (Product Name + Company + Shipment)
    const detectedConflicts: ConflictRecord[] = [];
    const nowIso = new Date().toISOString();
    const localParts = partsRef.current;
    if (localParts.length > 0 && data.parts && data.parts.length > 0) {
      const localMap = new Map<string, SparePartItem>();
      localParts.forEach(lp => {
        const k = `${normalizeProductKey(lp.name)}|${normalizeProductKey(lp.companyName)}|${normalizeCargoKey(lp.shippingMethod)}`;
        localMap.set(k, lp);
      });
      data.parts.forEach(sp => {
        const k = `${normalizeProductKey(sp.name)}|${normalizeProductKey(sp.companyName)}|${normalizeCargoKey(sp.shippingMethod)}`;
        const lp = localMap.get(k);
        if (lp) {
          const priceDiff = Math.abs((lp.d || 0) - (sp.d || 0)) >= 0.05;
          const salesDiff = Math.abs((lp.salesPrice || 0) - (sp.salesPrice || 0)) >= 0.05;
          const catDiff = (lp.cat || '').trim() !== (sp.cat || '').trim();
          const originDiff = (lp.origin || '').trim() !== (sp.origin || '').trim();
          if (priceDiff || salesDiff || catDiff || originDiff) {
            detectedConflicts.push({
              id: `conf-${sp.id}-${Date.now()}`,
              itemType: 'product',
              key: sp.id || k,
              label: `${sp.name} (${sp.companyName || 'Default'} · ${sp.shippingMethod === 'sea' ? 'By Sea' : 'By Air'})`,
              localSummary: `${lp.d} D / $${lp.salesPrice} (${lp.cat})`,
              sheetSummary: `${sp.d} D / $${sp.salesPrice} (${sp.cat})`,
              resolution: 'sheet_wins',
              detectedAt: nowIso
            });
          }
        }
      });
    }

    const localCompanies = companiesRef.current;
    if (localCompanies.length > 0 && data.companies && data.companies.length > 0) {
      const localCompMap = new Map<string, RegisteredCompany>();
      localCompanies.forEach(lc => localCompMap.set(lc.name.trim().toLowerCase(), lc));
      data.companies.forEach(sc => {
        const lc = localCompMap.get(sc.name.trim().toLowerCase());
        if (lc && (lc.phoneNo !== sc.phoneNo || (lc.status || 'active') !== (sc.status || 'active'))) {
          detectedConflicts.push({
            id: `conf-comp-${sc.id}-${Date.now()}`,
            itemType: 'company',
            key: sc.name,
            label: `Company: ${sc.name}`,
            localSummary: `${lc.phoneNo} (${lc.status || 'active'})`,
            sheetSummary: `${sc.phoneNo} (${sc.status || 'active'})`,
            resolution: 'sheet_wins',
            detectedAt: nowIso
          });
        }
      });
    }

    if (detectedConflicts.length > 0) {
      setConflicts(prev => {
        const next = [...detectedConflicts, ...prev].slice(0, 100);
        try {
          localStorage.setItem(STORAGE_KEY_CONFLICTS, JSON.stringify(next));
        } catch {}
        return next;
      });
    }

    // 2. Hydrate authoritative Google Sheet state (protecting unconfirmed local catalog mutations if any remain queued)
    const pendingOps = GoogleSheetsService.getPendingQueue();
    const hasPendingCatalogOps = pendingOps.some(op =>
      ['add_product', 'update_product', 'archive_product', 'bulk_delete_products', 'restore_product', 'batch_backup_all', 'backup_complete'].includes(op.action)
    );
    const sheetHasInitializedCatalog =
      (data.parts && data.parts.length > 0) ||
      (data.archivedParts && data.archivedParts.length > 0);
    if (!hasPendingCatalogOps && sheetHasInitializedCatalog && data.parts) {
      const cleanParts = dedupeSpareParts(data.parts);
      setParts(cleanParts);
      GoogleSheetsService.saveCustomParts(cleanParts);
    }

    if (!hasPendingCatalogOps && Array.isArray(data.archivedParts)) {
      setArchivedParts(data.archivedParts);
      try {
        localStorage.setItem(STORAGE_KEY_ARCHIVED_PARTS, JSON.stringify(data.archivedParts));
      } catch {}
    }

    if (data.companies && data.companies.length > 0) {
      setRegisteredCompanies(data.companies);
      try {
        localStorage.setItem(STORAGE_KEY_REGISTERED_COMPANIES, JSON.stringify(data.companies));
      } catch {}
    }

    if (data.priceChanges && data.priceChanges.length > 0) {
      setPriceChanges(data.priceChanges);
      try {
        localStorage.setItem(STORAGE_KEY_PRICE_CHANGES, JSON.stringify(data.priceChanges));
      } catch {}
    }

    if (data.photos && data.photos.length > 0) {
      setPhotosList(data.photos);
      try {
        localStorage.setItem(STORAGE_KEY_PHOTOS, JSON.stringify(data.photos));
      } catch {}
    }

    if (data.compat && data.compat.length > 0) {
      setCompatList(data.compat);
      try {
        localStorage.setItem(STORAGE_KEY_COMPAT, JSON.stringify(data.compat));
      } catch {}
    }

    if (Array.isArray(data.quizHistory) && data.quizHistory.length > 0) {
      setQuizHistory(data.quizHistory);
      try {
        localStorage.setItem(STORAGE_KEY_QUIZ_HISTORY, JSON.stringify(data.quizHistory));
      } catch {}
    }

    if (data.quizProgress !== undefined && data.quizProgress !== null) {
      setQuizProgress(data.quizProgress);
      try {
        localStorage.setItem(STORAGE_KEY_QUIZ_PROGRESS, JSON.stringify(data.quizProgress));
      } catch {}
    }

    if (Array.isArray(data.syncLogs) && data.syncLogs.length > 0) {
      setSyncLogs(data.syncLogs);
      try {
        localStorage.setItem(STORAGE_KEY_SYNC_LOGS, JSON.stringify(data.syncLogs));
      } catch {}
    }

    if (data.settings) {
      const s = data.settings;
      if (s.yuan_rate && !isNaN(Number(s.yuan_rate)) && Number(s.yuan_rate) > 0) {
        const yr = Number(Number(s.yuan_rate).toFixed(4));
        setYuanRate(yr);
        try { localStorage.setItem(STORAGE_KEY_YUAN_RATE, String(yr)); } catch {}
      }
      if (s.air_cargo_rate && !isNaN(Number(s.air_cargo_rate)) && Number(s.air_cargo_rate) >= 0) {
        const ar = Number(Number(s.air_cargo_rate).toFixed(2));
        setAirCargoRate(ar);
        try { localStorage.setItem(STORAGE_KEY_AIR_CARGO_RATE, String(ar)); } catch {}
      }
      if (s.sea_cargo_rate && !isNaN(Number(s.sea_cargo_rate)) && Number(s.sea_cargo_rate) >= 0) {
        const sr = Number(Number(s.sea_cargo_rate).toFixed(2));
        setSeaCargoRate(sr);
        try { localStorage.setItem(STORAGE_KEY_SEA_CARGO_RATE, String(sr)); } catch {}
      }
      if (s.expense_rate && !isNaN(Number(s.expense_rate)) && Number(s.expense_rate) >= 0) {
        const er = Number(Number(s.expense_rate).toFixed(2));
        setExpenseRate(er);
        try { localStorage.setItem(STORAGE_KEY_EXPENSE_RATE, String(er)); } catch {}
      }
      if (s.sync_interval_sec && !isNaN(Number(s.sync_interval_sec)) && Number(s.sync_interval_sec) >= 0) {
        const si = Math.round(Number(s.sync_interval_sec));
        setSyncIntervalSec(si);
        GoogleSheetsService.saveConfig({ syncIntervalSec: si });
      }
    }

    markSyncedNow();
    refreshPendingQueue();
  }, [markSyncedNow, refreshPendingQueue]);

  // Two-Way Sync Runner (flushes queued offline mutations, then pulls Sheet state, preventing overlapping runs)
  const performFullSync = useCallback(async (
    mode: 'get_all_data' | 'sync_data' = 'sync_data',
    silent: boolean = false
  ) => {
    if (syncInFlightRef.current) {
      if (!silent && syncPromiseRef.current) {
        await syncPromiseRef.current;
      }
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setConnectionState('offline');
      if (!silent) {
        showToast('Device is offline. Changes will sync automatically when reconnected.', 'info');
      }
      return;
    }

    const config = GoogleSheetsService.getSavedConfig();
    const targetUrl = appsScriptUrl.trim() || config.webAppUrl || config.sheetUrl || DEFAULT_WEB_APP_URL;
    if (!targetUrl) {
      setConnectionState('error');
      setLastSyncError('No Google Apps Script Web App URL configured.');
      return;
    }

    if (GoogleSheetsService.isWebAppUrl(targetUrl) && !GoogleSheetsService.hasAuthToken()) {
      setConnectionState('connecting');
      setProxyAuthState(prev => ({ ...prev, authenticated: false }));
      return;
    }

    // Never bypass pending local edits with a pure read on startup
    const effectiveMode: 'get_all_data' | 'sync_data' =
      mode === 'get_all_data' && GoogleSheetsService.getPendingQueue().length > 0
        ? 'sync_data'
        : mode;

    syncInFlightRef.current = true;
    setIsSyncingFromSheet(true);
    setConnectionState('synchronizing');

    const run = (async () => {
      try {
        if (GoogleSheetsService.isWebAppUrl(targetUrl)) {
          const { queueResult, suite } =
            effectiveMode === 'sync_data'
              ? await GoogleSheetsService.syncDataNow(targetUrl)
              : {
                  queueResult: { processed: 0, succeeded: 0, failed: 0, remaining: GoogleSheetsService.getPendingQueue().length },
                  suite: await GoogleSheetsService.restoreCompleteSuite(targetUrl, 'get_all_data')
                };

          lastSyncTimestampRef.current = Date.now();
          applyCompleteSuiteData(suite, !silent);
          refreshPendingQueue();
          if (!silent) {
            const flushedMsg = queueResult.succeeded > 0 ? ` · Flushed ${queueResult.succeeded} queued change(s)` : '';
            showToast(
              `✅ Synced ${suite.partsCount} products, ${suite.companiesCount} companies, ${suite.archivedCount ?? 0} archived${flushedMsg}`,
              'success'
            );
          }
        } else {
          const { parts: syncedParts, photos: syncedPhotos, compat: syncedCompat, compareItems: syncedCompare } =
            await GoogleSheetsService.syncFromSheet(targetUrl);
          lastSyncTimestampRef.current = Date.now();
          if (syncedParts.length > 0) {
            handleDataSynced(syncedParts, syncedCompare, syncedPhotos, syncedCompat);
          }
          markSyncedNow();
          if (!silent) {
            showToast(`✅ Loaded ${syncedParts.length} products from Google Sheet!`, 'success');
          }
        }
      } catch (err: any) {
        const msg = err?.message || 'Google Sheets sync failed.';
        setConnectionState(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error');
        setLastSyncError(msg);
        refreshPendingQueue();
        if (!silent) {
          sound.playWrong();
          showToast(`⚠️ Sync error: ${msg}`, 'error', 6000);
        } else {
          console.warn('Background Google Sheet sync notice:', msg);
        }
      } finally {
        syncInFlightRef.current = false;
        syncPromiseRef.current = null;
        setIsSyncingFromSheet(false);
      }
    })();

    syncPromiseRef.current = run;
    await run;
  }, [appsScriptUrl, applyCompleteSuiteData, markSyncedNow, refreshPendingQueue, showToast]);

  const handleSubmitProxyAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPasscode = authPasscodeInput.trim();
    if (!cleanPasscode) {
      setAuthError('Enter your access passcode.');
      return;
    }
    if (proxyAuthState.setupRequired && cleanPasscode.length < 6) {
      setAuthError('Access passcode must be at least 6 characters.');
      return;
    }
    setIsSubmittingAuth(true);
    setAuthError(null);
    sound.playTick();
    try {
      const res = proxyAuthState.setupRequired
        ? await GoogleSheetsService.setupProxyPasscode(cleanPasscode)
        : await GoogleSheetsService.loginProxy(cleanPasscode);

      if (!res.success) {
        sound.playWrong();
        setAuthError(res.message);
        if ('setupRequired' in res && res.setupRequired) {
          setProxyAuthState(prev => ({ ...prev, setupRequired: true }));
        }
        return;
      }

      sound.playVictory();
      setProxyAuthState(prev => ({
        ...prev,
        checking: false,
        authenticated: true,
        setupRequired: false
      }));
      setAuthPasscodeInput('');
      setShowAuthPassword(false);
      await performFullSync('sync_data', false);
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const handleLockProxySession = async () => {
    sound.playTick();
    await GoogleSheetsService.logoutProxy();
    setAuthPasscodeInput('');
    setAuthError(null);
    setShowAuthPassword(false);
    setProxyAuthState(prev => ({ ...prev, authenticated: false }));
    setConnectionState('connecting');
  };

  // Startup auth check, Online/Offline, Window Focus/Visibility, and Configurable Interval Two-Way Sync
  useEffect(() => {
    let active = true;
    const unsubscribe = GoogleSheetsService.onAuthRequired(({ setupRequired, reason }) => {
      if (!active) return;
      setAuthError(reason || 'Session locked. Enter your password to unlock the application.');
      setProxyAuthState(prev => ({
        ...prev,
        checking: false,
        authenticated: false,
        setupRequired
      }));
    });

    GoogleSheetsService.getAuthStatus().then(status => {
      if (!active) return;
      setProxyAuthState({ checking: false, ...status });
      if (status.authenticated) {
        const hasPending = GoogleSheetsService.getPendingQueue().length > 0;
        performFullSync(hasPending ? 'sync_data' : 'get_all_data', true);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      if (!proxyAuthState.authenticated) return;
      setConnectionState('synchronizing');
      performFullSync('sync_data', true);
    };
    const handleOffline = () => {
      setConnectionState('offline');
    };
    const handleFocusOrVisible = () => {
      if (!proxyAuthState.authenticated) return;
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      if (Date.now() - lastSyncTimestampRef.current < 15000) return;
      performFullSync('sync_data', true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleFocusOrVisible);
    window.addEventListener('pageshow', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleFocusOrVisible);
      window.removeEventListener('pageshow', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [performFullSync, proxyAuthState.authenticated]);

  useEffect(() => {
    if (!syncIntervalSec || syncIntervalSec <= 0 || !proxyAuthState.authenticated) return;
    const timer = setInterval(() => {
      performFullSync('sync_data', true);
    }, syncIntervalSec * 1000);
    return () => clearInterval(timer);
  }, [syncIntervalSec, performFullSync, proxyAuthState.authenticated]);

  const handleUpdateSyncInterval = (sec: number) => {
    const clean = Math.max(0, Math.round(sec));
    setSyncIntervalSec(clean);
    GoogleSheetsService.saveConfig({ syncIntervalSec: clean });
    const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || appsScriptUrl.trim();
    GoogleSheetsService.updateSettings({ sync_interval_sec: clean }, endpoint).then(() => refreshPendingQueue());
  };

  const handleRetryPendingQueue = async () => {
    const endpoint = appsScriptUrl.trim() || GoogleSheetsService.getSavedConfig().webAppUrl || DEFAULT_WEB_APP_URL;
    sound.playTick();
    setConnectionState('synchronizing');
    const result = await GoogleSheetsService.retryPendingQueue(endpoint);
    refreshPendingQueue();
    if (result.succeeded > 0) {
      sound.playVictory();
      showToast(`✅ Retried queue: ${result.succeeded} synced, ${result.remaining} remaining.`, 'success');
      await performFullSync('sync_data', true);
    } else if (result.failed > 0) {
      sound.playWrong();
      setConnectionState('error');
      setLastSyncError(result.lastError || 'Retry failed');
      showToast(`⚠️ Queue retry failed: ${result.lastError || 'Check connection'}`, 'error');
    } else {
      setConnectionState('connected');
    }
  };

  const handleRemovePendingOp = (id: string) => {
    setPendingQueue(GoogleSheetsService.removePendingOp(id));
  };

  const handleClearPendingQueue = () => {
    GoogleSheetsService.clearPendingQueue();
    setPendingQueue([]);
  };

  // Easy 1-click backup of everything in the app to Google Sheet
  const handleBackupCompleteSuiteNow = async () => {
    const config = GoogleSheetsService.getSavedConfig();
    const targetUrl = appsScriptUrl.trim() || config.webAppUrl || config.sheetUrl || DEFAULT_WEB_APP_URL;
    if (!targetUrl) {
      setIsDbModalOpen(true);
      return;
    }
    setIsBackingUpSuite(true);
    setConnectionState('synchronizing');
    sound.playTick();
    try {
      const res = await GoogleSheetsService.backupCompleteSuite(targetUrl, {
        parts,
        companies: registeredCompanies,
        priceChanges,
        photos: photosList,
        compat: compatList
      });
      refreshPendingQueue();
      if (res && res.success) {
        sound.playVictory();
        markSyncedNow();
        showToast(
          `✅ 100% WORKING: All collections (${parts.length} Parts 11-Columns, ${registeredCompanies.length} Companies, ${priceChanges.length} Price Movements, ${photosList.length} Photos, ${compatList.length} Compatible LCDs) synced non-destructively to Google Sheet!`,
          'success',
          7000
        );
      } else {
        sound.playWrong();
        setConnectionState(res.queued ? 'offline' : 'error');
        setLastSyncError(res.message);
        showToast(
          res.queued ? `⏳ Queued backup offline: ${res.message}` : `⚠️ Backup failed: ${res.message}`,
          res.queued ? 'info' : 'error',
          6000
        );
      }
    } catch (e: any) {
      sound.playWrong();
      setConnectionState('error');
      setLastSyncError(e.message);
      showToast(`⚠️ Backup error: ${e.message}`, 'error', 6000);
    } finally {
      setIsBackingUpSuite(false);
    }
  };

  // Safe Format Local Cache Only (never destroys live Google Sheet)
  const handleFormatAllConfirm = () => {
    sound.playTick();
    setParts([]);
    GoogleSheetsService.formatAllData();
    showToast('🗑️ Local app catalog cleared (live Google Sheet records untouched). Click Sync Anytime to reload from Sheet.', 'info', 5500);
  };

  // Handle Upload 11 Columns Completion
  const handleUploadComplete = (updatedParts: SparePartItem[], message: string) => {
    const cleanParts = dedupeSpareParts(updatedParts);
    setParts(cleanParts);
    GoogleSheetsService.saveCustomParts(cleanParts);
    sound.playVictory();
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setLastSyncedAt(timeStr);
    showToast(`📥 ${message}`, 'success', 5000);
  };

  // Quick 1-click sync from Google Sheet
  const handleQuickSync = async () => {
    sound.playTick();
    await performFullSync('sync_data', false);
  };

  // Sound toggle handler
  const handleToggleSound = () => {
    const next = sound.toggleMute();
    setSoundMuted(next);
  };

  const normMatchKey = normalizeProductKey;
  const normShipKey = normalizeCargoKey;

  // Add new catalog part (Smart Product Matching: Name + Company + Cargo/Shipping) & auto-sync to Google Sheets
  const handleAddPart = (newPartData: Omit<SparePartItem, 'id'> & { id?: string }, skipPriceTracker: boolean = false) => {
    const targetProdKey = normMatchKey(newPartData.name);
    const targetCompKey = normMatchKey(newPartData.companyName);
    const targetShipKey = normShipKey(newPartData.shippingMethod);

    // Search using normalized (Product Name + Company Name + Cargo/Shipping) as the 3-field matching key
    const smartMatches = parts.filter(
      p =>
        normMatchKey(p.name) === targetProdKey &&
        normMatchKey(p.companyName) === targetCompKey &&
        normShipKey(p.shippingMethod) === targetShipKey
    );

    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || DEFAULT_WEB_APP_URL;

    // SAME PRODUCT + SAME COMPANY + SAME CARGO/SHIPPING -> ONLY UPDATE existing row (never duplicate!)
    if (smartMatches.length >= 1) {
      const existing = smartMatches[0];
      const duplicateIdsToPrune = new Set(smartMatches.slice(1).map(m => m.id));
      const updatedPart: SparePartItem = {
        ...existing,
        ...newPartData,
        id: existing.id,
        purchaseDate: existing.purchaseDate || (newPartData as any).purchaseDate || new Date().toISOString().split('T')[0]
      };
      const updatedList = parts
        .filter(p => !duplicateIdsToPrune.has(p.id))
        .map(p => (p.id === existing.id ? updatedPart : p));
      setParts(updatedList);
      GoogleSheetsService.saveCustomParts(updatedList);

      if (updatedPart.companyName && updatedPart.companyName.trim()) {
        handleRegisterCompanyName(updatedPart.companyName.trim());
      }

      if (!skipPriceTracker && updatedPart.d !== existing.d) {
        const deltaD = Math.round((updatedPart.d - existing.d) * 100) / 100;
        const percentage = existing.d > 0 ? Math.round(((updatedPart.d - existing.d) / existing.d) * 1000) / 10 : 0;
        const recType: 'increase' | 'decrease' = updatedPart.d >= existing.d ? 'increase' : 'decrease';
        const today = new Date().toISOString().split('T')[0];
        const newRec: PriceChangeRecord = {
          id: `pc-${Date.now()}`,
          name: updatedPart.name,
          cat: updatedPart.cat,
          oldD: existing.d,
          newD: updatedPart.d,
          oldUsd: existing.usd || Number((existing.d / 3.67).toFixed(2)),
          newUsd: updatedPart.usd || Number((updatedPart.d / 3.67).toFixed(2)),
          type: recType,
          deltaD,
          percentage,
          date: today,
          note: `Smart Match In-Place Update (${updatedPart.companyName || 'Supplier'} · ${targetShipKey === 'by sea' ? 'By Sea' : 'By Air'})`
        };
        setPriceChanges(prev => {
          const next = [newRec, ...prev];
          localStorage.setItem(STORAGE_KEY_PRICE_CHANGES, JSON.stringify(next));
          return next;
        });
      }

      if (endpoint) {
        GoogleSheetsService.updateInGoogleSheet(endpoint, existing.name, updatedPart, existing.companyName, existing.shippingMethod).then(res => {
          refreshPendingQueue();
          if (res.success) {
            markSyncedNow();
            showToast(`✅ Updated existing "${updatedPart.name}" (${updatedPart.companyName || 'Supplier'} · ${targetShipKey === 'by sea' ? 'By Sea' : 'By Air'}) [ID: ${existing.id}] in Google Sheet!`, 'success', 4000);
          } else {
            setConnectionState(res.queued ? 'offline' : 'error');
            setLastSyncError(res.message);
            showToast(
              res.queued ? `⏳ Update to "${updatedPart.name}" queued for sync.` : `⚠️ Google Sheet update failed: ${res.message}`,
              res.queued ? 'info' : 'error',
              5000
            );
          }
        });
      }
      return;
    }

    // RULE 2: SAME PRODUCT + DIFFERENT COMPANY (or brand new product) = ADD NEW ROW with unique Product ID
    const allKnownForIds = [...parts, ...archivedParts];
    const nextDx = getNextSequentialDxId(allKnownForIds, 'DX-000001');
    const requestedId = (newPartData as any).id && String((newPartData as any).id).trim()
      ? String((newPartData as any).id).trim()
      : '';
    const idAlreadyUsed = requestedId
      ? allKnownForIds.some(p => p.id.trim().toLowerCase() === requestedId.toLowerCase())
      : false;
    const resolvedId = requestedId && !idAlreadyUsed ? requestedId : nextDx;

    const newPart: SparePartItem = {
      ...newPartData,
      id: resolvedId,
      purchaseDate: (newPartData as any).purchaseDate || new Date().toISOString().split('T')[0]
    };
    const updated = [newPart, ...parts];
    setParts(updated);
    GoogleSheetsService.saveCustomParts(updated);

    // Automatically connect with Register Company when new part with company is registered
    if (newPart.companyName && newPart.companyName.trim()) {
      handleRegisterCompanyName(newPart.companyName.trim());
    }

    // Automatically record in Price Tracker based on user-selected Product Change Type
    if (!skipPriceTracker) {
      const today = new Date().toISOString().split('T')[0];
      const changeType = newPart.changeType || 'New Product';
      const recType: 'new' | 'increase' | 'decrease' = 
        changeType === 'Price Decrease' ? 'decrease' :
        changeType === 'Price Increase' ? 'increase' : 'new';

      const oldD = recType === 'new' ? 0 : (newPart.oldPriceD !== undefined ? newPart.oldPriceD : (recType === 'decrease' ? Number((newPart.d * 1.15).toFixed(1)) : Number((newPart.d * 0.85).toFixed(1))));
      const newD = newPart.d;
      const deltaD = Math.round((newD - oldD) * 100) / 100;
      const percentage = oldD > 0 ? Math.round(((newD - oldD) / oldD) * 1000) / 10 : (recType === 'new' ? 100 : 0);

      const newRec: PriceChangeRecord = {
        id: `pc-${Date.now()}`,
        name: newPart.name,
        cat: newPart.cat,
        oldD,
        newD,
        oldUsd: Number((oldD / 3.67).toFixed(2)),
        newUsd: newPart.usd || Number((newPart.d / 3.67).toFixed(2)),
        type: recType,
        deltaD,
        percentage,
        date: today,
        note: changeType === 'Price Increase'
          ? 'Price increase recorded (Price Up)'
          : changeType === 'Price Decrease'
          ? 'Price decrease recorded (Price Down)'
          : 'New product registered in Catalog'
      };
      setPriceChanges(prev => {
        const next = [newRec, ...prev];
        localStorage.setItem(STORAGE_KEY_PRICE_CHANGES, JSON.stringify(next));
        return next;
      });
    }

    // Auto-backup to Google Sheet via authenticated proxy!
    if (endpoint) {
      GoogleSheetsService.appendToGoogleSheet(endpoint, newPart, 'ALL PRODUCT').then(res => {
        refreshPendingQueue();
        if (res.success) {
          markSyncedNow();
          showToast(`✅ "${newPart.name}" (${newPart.companyName || 'Supplier'}) [${newPart.id}] saved directly to Google Sheet!`, 'success', 3500);
        } else {
          setConnectionState(res.queued ? 'offline' : 'error');
          setLastSyncError(res.message);
          showToast(
            res.queued ? `⏳ Offline/Queue: "${newPart.name}" saved locally & queued for Google Sheet.` : `⚠️ Google Sheet save error: ${res.message}`,
            res.queued ? 'info' : 'error',
            5500
          );
        }
      });
    }
  };

  // Update existing part (Edit Name, Cat, Prices, etc.) & auto-sync to Google Sheet & Price Tracker
  const handleUpdatePart = (id: string, updatedFields: Partial<SparePartItem>, skipPriceTracker: boolean = false) => {
    const originalPart = parts.find(p => p.id === id);
    const nextName = updatedFields.name ?? originalPart?.name ?? '';
    const nextCompany = updatedFields.companyName !== undefined ? updatedFields.companyName : (originalPart?.companyName ?? '');
    const nextShipping = updatedFields.shippingMethod !== undefined ? updatedFields.shippingMethod : (originalPart?.shippingMethod ?? '');
    const conflictingRows = parts.filter(
      p =>
        p.id !== id &&
        normMatchKey(p.name) === normMatchKey(nextName) &&
        normMatchKey(p.companyName) === normMatchKey(nextCompany) &&
        normShipKey(p.shippingMethod) === normShipKey(nextShipping)
    );
    if (conflictingRows.length > 0) {
      sound.playWrong();
      const shipDisplay = normShipKey(nextShipping) === 'by sea' ? 'By Sea' : normShipKey(nextShipping) === 'by air' ? 'By Air' : (nextShipping || 'No Shipment');
      setBackupSuccessToast(
        `⚠️ Duplicate Guard: "${nextName}" (${nextCompany || 'Default'} · ${shipDisplay}) already exists at ID ${conflictingRows.map(c => c.id).join(', ')}. Update cancelled to prevent duplicate.`
      );
      setTimeout(() => setBackupSuccessToast(null), 6000);
      return;
    }

    const updated = parts.map(p => {
      if (p.id === id) {
        return {
          ...p,
          ...updatedFields,
          id: p.id, // RULE 1: Preserve existing Product ID
          purchaseDate: p.purchaseDate || updatedFields.purchaseDate || new Date().toISOString().split('T')[0] // RULE 1: Preserve Date Added
        };
      }
      return p;
    });
    setParts(updated);
    GoogleSheetsService.saveCustomParts(updated);

    if (updatedFields.companyName && updatedFields.companyName.trim()) {
      handleRegisterCompanyName(updatedFields.companyName.trim());
    }

    // Automatically record Price Up (Increase), Price Down (Decrease), or New Product in Price Tracker!
    if (!skipPriceTracker && originalPart) {
      const changeType = updatedFields.changeType || (
        updatedFields.d !== undefined && updatedFields.d > originalPart.d ? 'Price Increase' :
        updatedFields.d !== undefined && updatedFields.d < originalPart.d ? 'Price Decrease' : undefined
      );

      if (changeType || (updatedFields.d !== undefined && Math.abs(updatedFields.d - originalPart.d) >= 0.05)) {
        const oldD = originalPart.d;
        const newD = updatedFields.d !== undefined ? updatedFields.d : originalPart.d;
        const deltaD = Math.round((newD - oldD) * 100) / 100;
        const percentage = oldD > 0 ? Math.round(((newD - oldD) / oldD) * 1000) / 10 : 0;
        const type: 'increase' | 'decrease' | 'new' = 
          changeType === 'New Product' ? 'new' :
          changeType === 'Price Decrease' ? 'decrease' :
          changeType === 'Price Increase' ? 'increase' :
          (newD > oldD ? 'increase' : 'decrease');
        const today = new Date().toISOString().split('T')[0];
        const oldUsd = originalPart.usd || Number((oldD / 3.67).toFixed(2));
        const newUsd = updatedFields.usd !== undefined ? updatedFields.usd : (originalPart.usd || Number((newD / 3.67).toFixed(2)));

        const newRec: PriceChangeRecord = {
          id: `pc-${Date.now()}`,
          name: updatedFields.name || originalPart.name,
          cat: updatedFields.cat || originalPart.cat,
          oldD: type === 'new' ? 0 : oldD,
          newD,
          oldUsd: type === 'new' ? 0 : oldUsd,
          newUsd,
          type,
          deltaD: type === 'new' ? newD : deltaD,
          percentage: type === 'new' ? 100 : percentage,
          date: today,
          note: type === 'increase' 
            ? 'Price increase recorded (Price Up)' 
            : type === 'decrease'
            ? 'Price decrease recorded (Price Down)'
            : 'New product registered in Catalog'
        };
        setPriceChanges(prev => {
          const next = [newRec, ...prev];
          localStorage.setItem(STORAGE_KEY_PRICE_CHANGES, JSON.stringify(next));
          return next;
        });
      }
    }

    // Auto-update row directly in Google Sheet!
    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || DEFAULT_WEB_APP_URL;
    const finalPart = updated.find(p => p.id === id);
    if (endpoint && originalPart && finalPart) {
      GoogleSheetsService.updateInGoogleSheet(endpoint, originalPart.name, finalPart, originalPart.companyName, originalPart.shippingMethod).then(res => {
        refreshPendingQueue();
        if (res.success) {
          markSyncedNow();
          showToast(`✅ "${finalPart.name}" has been updated in Google Sheet!`, 'success', 3500);
        } else {
          setConnectionState(res.queued ? 'offline' : 'error');
          setLastSyncError(res.message);
          showToast(
            res.queued ? `⏳ Update to "${finalPart.name}" queued for Google Sheet.` : `⚠️ Google Sheet update failed: ${res.message}`,
            res.queued ? 'info' : 'error',
            5000
          );
        }
      });
    }
  };

  // Bulk Product Entry: Confirmed per-row Google Sheets sync (does NOT fire-and-forget or fake success)
  const handleSaveBulkRowToSheet = useCallback(
    async ({
      item,
      intent,
      existingPart,
      requestId
    }: {
      item: SparePartItem;
      intent: 'add' | 'update';
      existingPart: SparePartItem | null;
      requestId: string;
    }): Promise<BulkSaveRowResult> => {
      const config = GoogleSheetsService.getSavedConfig();
      const endpoint = config.webAppUrl || config.sheetUrl || appsScriptUrl.trim() || DEFAULT_WEB_APP_URL;
      if (!endpoint) {
        return {
          success: false,
          action: intent === 'update' ? 'updated' : 'added',
          message: 'Google Apps Script Web App URL is not configured.'
        };
      }

      const shipLabel = item.shippingMethod === 'sea' ? 'By Sea' : 'By Air';
      const oldShipLabel = existingPart?.shippingMethod === 'sea' ? 'By Sea' : 'By Air';
      const originLabel = item.origin === 'China' ? 'China' : 'Dubai';
      const yuanVal = typeof item.yuan === 'number' && !Number.isNaN(item.yuan) ? item.yuan : 0;
      const dateVal = existingPart?.purchaseDate || item.purchaseDate || new Date().toISOString().split('T')[0];

      const payload: Record<string, unknown> = {
        sheetName: intent === 'update' ? item.cat : 'ALL PRODUCT',
        id: item.id,
        sku: item.id,
        productId: item.id,
        name: item.name,
        productName: item.name,
        cat: item.cat,
        category: item.cat,
        d: item.d,
        yuan: yuanVal,
        usd: item.usd,
        salesPrice: item.salesPrice,
        company: item.companyName || '',
        companyName: item.companyName || '',
        shipping: shipLabel,
        shippingMethod: shipLabel,
        origin: originLabel,
        date: dateVal,
        oldName: existingPart?.name || item.name,
        oldCompany: existingPart?.companyName || item.companyName || '',
        oldShipping: existingPart ? oldShipLabel : shipLabel,
        row: [
          item.id,
          item.name,
          item.cat,
          item.d,
          yuanVal,
          item.usd,
          item.salesPrice,
          item.companyName || '',
          shipLabel,
          originLabel,
          dateVal
        ]
      };

      let actionToCall = intent === 'update' ? 'update_product' : 'add_product';
      let res = await GoogleSheetsService.callProxyAction<{ product?: SparePartItem; updated?: boolean }>(
        actionToCall,
        payload,
        {
          overrideUrl: endpoint,
          requestId,
          queueOnFailure: false,
          maxAutoRetries: 1,
          label: `Bulk ${intent} "${item.name}"`
        }
      );

      // If catalog item existed locally/from initial dataset but was absent in live Sheet, create it cleanly
      if (!res.success && intent === 'update' && res.errorCode === 'NOT_FOUND') {
        actionToCall = 'add_product';
        res = await GoogleSheetsService.callProxyAction<{ product?: SparePartItem; updated?: boolean }>(
          'add_product',
          { ...payload, sheetName: 'ALL PRODUCT' },
          {
            overrideUrl: endpoint,
            requestId: `${requestId}-add`,
            queueOnFailure: false,
            maxAutoRetries: 1,
            label: `Bulk add "${item.name}"`
          }
        );
      }

      if (res.success) {
        markSyncedNow();
        const serverUpdated = res.data?.updated === true || actionToCall === 'update_product';
        return {
          success: true,
          action: serverUpdated ? 'updated' : 'added',
          product: res.data?.product,
          message: res.message
        };
      }

      setConnectionState(res.errorCode === 'OFFLINE' ? 'offline' : 'error');
      setLastSyncError(res.message);
      return {
        success: false,
        action: intent === 'update' ? 'updated' : 'added',
        message: res.message || 'Google Sheets sync failed',
        errorCode: res.errorCode
      };
    },
    [appsScriptUrl, markSyncedNow]
  );

  // Bulk Product Entry: Commit ONLY backend-confirmed products to local catalog, companies, and Price Tracker
  const handleCommitBulkResults = useCallback(
    (entries: BulkCommittedEntry[]) => {
      if (!entries || entries.length === 0) return;

      const updatedById = new Map<string, SparePartItem>();
      const addedList: SparePartItem[] = [];
      const companyNames = new Set<string>();
      const newPriceTrackerEntries: PriceChangeRecord[] = [];
      const today = new Date().toISOString().split('T')[0];

      entries.forEach((entry, idx) => {
        const { item, action, existingPart } = entry;
        if (item.companyName && item.companyName.trim()) {
          companyNames.add(item.companyName.trim());
        }

        if (action === 'updated') {
          const targetId = existingPart?.id || item.id;
          updatedById.set(targetId, {
            ...existingPart,
            ...item,
            id: targetId,
            purchaseDate: existingPart?.purchaseDate || item.purchaseDate || today
          });

          if (existingPart) {
            const dChanged = Math.abs((item.d || 0) - (existingPart.d || 0)) >= 0.015;
            const usdChanged = Math.abs((item.usd || 0) - (existingPart.usd || 0)) >= 0.015;
            const yuanChanged = Math.abs((item.yuan || 0) - (existingPart.yuan || 0)) >= 0.015;
            const salesChanged = Math.abs((item.salesPrice || 0) - (existingPart.salesPrice || 0)) >= 0.015;
            if (dChanged || usdChanged || yuanChanged || salesChanged) {
              const oldD = existingPart.d || 0;
              const newD = item.d || 0;
              const deltaD = Math.round((newD - oldD) * 100) / 100;
              const pct = oldD > 0 ? Math.round(((newD - oldD) / oldD) * 1000) / 10 : 0;
              const isUp =
                (dChanged && newD >= oldD) ||
                (!dChanged && ((item.usd || 0) >= (existingPart.usd || 0)));
              newPriceTrackerEntries.push({
                id: `pc-bulk-${Date.now()}-${idx}`,
                name: item.name,
                cat: item.cat,
                oldD,
                newD,
                oldUsd: existingPart.usd || Number((oldD / 3.67).toFixed(2)),
                newUsd: item.usd || Number((newD / 3.67).toFixed(2)),
                type: isUp ? 'increase' : 'decrease',
                deltaD,
                percentage: pct,
                date: today,
                note: `Bulk Update (${item.companyName || 'Supplier'} · ${item.shippingMethod === 'sea' ? 'By Sea' : 'By Air'})`
              });
            }
          }
        } else {
          addedList.push({
            ...item,
            purchaseDate: item.purchaseDate || today
          });
          newPriceTrackerEntries.push({
            id: `pc-bulk-${Date.now()}-${idx}`,
            name: item.name,
            cat: item.cat,
            oldD: 0,
            newD: item.d || 0,
            oldUsd: 0,
            newUsd: item.usd || Number(((item.d || 0) / 3.67).toFixed(2)),
            type: 'new',
            deltaD: item.d || 0,
            percentage: 100,
            date: today,
            note: `Bulk Add (${item.companyName || 'Supplier'} · ${item.shippingMethod === 'sea' ? 'By Sea' : 'By Air'})`
          });
        }
      });

      setParts((prev) => {
        const mapped = prev.map((p) => (updatedById.has(p.id) ? updatedById.get(p.id)! : p));
        const existingIds = new Set(mapped.map((p) => p.id));
        const freshAdditions = addedList.filter((a) => !existingIds.has(a.id));
        const next = dedupeSpareParts([...freshAdditions, ...mapped]);
        GoogleSheetsService.saveCustomParts(next);
        return next;
      });

      companyNames.forEach((cn) => handleRegisterCompanyName(cn));

      if (newPriceTrackerEntries.length > 0) {
        setPriceChanges((prev) => {
          const next = [...newPriceTrackerEntries, ...prev];
          try {
            localStorage.setItem(STORAGE_KEY_PRICE_CHANGES, JSON.stringify(next));
          } catch {}
          return next;
        });
      }

      showToast(
        `✅ Bulk Sync: ${addedList.length} added, ${updatedById.size} updated in Catalog & Google Sheets!`,
        'success',
        5000
      );
    },
    [handleRegisterCompanyName, showToast]
  );

  // Archive part (moves to ARCHIVED PRODUCTS in Google Sheet & Archive drawer, never destroys)
  const handleDeletePart = (id: string) => {
    const partToDelete = parts.find(p => p.id === id);
    const updated = parts.filter(p => p.id !== id);
    setParts(updated);
    GoogleSheetsService.saveCustomParts(updated);

    if (partToDelete) {
      const archivedItem: SparePartItem = {
        ...partToDelete,
        archived: true,
        archivedAt: new Date().toISOString().split('T')[0]
      };
      setArchivedParts(prev => {
        const next = [archivedItem, ...prev.filter(a => a.id !== archivedItem.id)];
        try { localStorage.setItem(STORAGE_KEY_ARCHIVED_PARTS, JSON.stringify(next)); } catch {}
        return next;
      });
    }

    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || DEFAULT_WEB_APP_URL;
    if (endpoint && partToDelete) {
      GoogleSheetsService.deleteFromGoogleSheet(endpoint, partToDelete.name, partToDelete.cat, partToDelete.id).then(res => {
        refreshPendingQueue();
        if (res.success) {
          markSyncedNow();
          showToast(`📦 "${partToDelete.name}" (${partToDelete.id}) archived to ARCHIVED PRODUCTS!`, 'info', 4000);
        } else {
          setConnectionState(res.queued ? 'offline' : 'error');
          setLastSyncError(res.message);
          showToast(
            res.queued ? `⏳ Archive of "${partToDelete.name}" queued for Google Sheet.` : `⚠️ Archive failed in Google Sheet: ${res.message}`,
            res.queued ? 'info' : 'error',
            5000
          );
        }
      });
    }
  };

  // Move product to new Category
  const handleMovePartCategory = (id: string, newCategory: string) => {
    handleUpdatePart(id, { cat: newCategory });
  };

  // Bulk archive multiple products & move to ARCHIVED PRODUCTS in Google Sheet
  const handleBulkDeleteParts = (ids: string[]) => {
    const idSet = new Set(ids);
    const partsToDelete = parts.filter(p => idSet.has(p.id));
    const updated = parts.filter(p => !idSet.has(p.id));
    setParts(updated);
    GoogleSheetsService.saveCustomParts(updated);

    if (partsToDelete.length > 0) {
      const todayStr = new Date().toISOString().split('T')[0];
      const newArchived = partsToDelete.map(p => ({ ...p, archived: true, archivedAt: todayStr }));
      setArchivedParts(prev => {
        const next = [...newArchived, ...prev.filter(a => !idSet.has(a.id))];
        try { localStorage.setItem(STORAGE_KEY_ARCHIVED_PARTS, JSON.stringify(next)); } catch {}
        return next;
      });
    }

    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || DEFAULT_WEB_APP_URL;
    if (endpoint && partsToDelete.length > 0) {
      const names = partsToDelete.map(p => p.name);
      const idsToDelete = partsToDelete.map(p => p.id);
      GoogleSheetsService.bulkDeleteFromGoogleSheet(endpoint, names, idsToDelete).then(res => {
        refreshPendingQueue();
        if (res.success) {
          markSyncedNow();
          showToast(`📦 ${names.length} products archived to ARCHIVED PRODUCTS!`, 'info', 4000);
        } else {
          setConnectionState(res.queued ? 'offline' : 'error');
          setLastSyncError(res.message);
          showToast(
            res.queued ? `⏳ Bulk archive (${names.length}) queued for Google Sheet.` : `⚠️ Bulk archive failed: ${res.message}`,
            res.queued ? 'info' : 'error',
            5000
          );
        }
      });
    }
  };

  // Restore an archived product back to active catalog & Google Sheet ALL PRODUCT
  const handleRestoreArchivedPart = (id: string) => {
    const target = archivedParts.find(a => a.id === id);
    if (!target) return;

    const { archived: _a, archivedAt: _at, ...rest } = target;
    const restoredPart: SparePartItem = {
      ...rest,
      purchaseDate: target.purchaseDate || new Date().toISOString().split('T')[0]
    };

    setArchivedParts(prev => {
      const next = prev.filter(a => a.id !== id);
      try { localStorage.setItem(STORAGE_KEY_ARCHIVED_PARTS, JSON.stringify(next)); } catch {}
      return next;
    });

    setParts(prev => {
      const exists = prev.some(p => p.id === restoredPart.id);
      const next = exists ? prev.map(p => (p.id === restoredPart.id ? restoredPart : p)) : [restoredPart, ...prev];
      const clean = dedupeSpareParts(next);
      GoogleSheetsService.saveCustomParts(clean);
      return clean;
    });

    const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || appsScriptUrl.trim() || DEFAULT_WEB_APP_URL;
    if (endpoint) {
      GoogleSheetsService.restoreArchivedProduct(endpoint, target.id, target.name).then(res => {
        refreshPendingQueue();
        if (res.success) {
          sound.playVictory();
          markSyncedNow();
          showToast(`✅ Restored "${target.name}" [${target.id}] back to ALL PRODUCT!`, 'success', 4000);
        } else {
          setConnectionState(res.queued ? 'offline' : 'error');
          setLastSyncError(res.message);
          showToast(
            res.queued
              ? `⏳ Restored locally & queued for Google Sheet: ${res.message}`
              : `⚠️ Restored locally, Sheet restore notice: ${res.message}`,
            res.queued ? 'info' : 'error',
            5000
          );
        }
      });
    }
  };

  // Bulk move multiple products to category
  const handleBulkMoveCategory = (ids: string[], newCategory: string) => {
    const idSet = new Set(ids);
    const updatedFinals: SparePartItem[] = [];
    const updated = parts.map(p => {
      if (!idSet.has(p.id)) return p;
      const item = { ...p, cat: newCategory };
      updatedFinals.push(item);
      return item;
    });
    setParts(updated);
    GoogleSheetsService.saveCustomParts(updated);

    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || DEFAULT_WEB_APP_URL;
    if (endpoint && updatedFinals.length > 0) {
      const orig = parts.find(p => p.id === updatedFinals[0].id);
      const syncOp =
        updatedFinals.length === 1 && orig
          ? GoogleSheetsService.updateInGoogleSheet(endpoint, orig.name, updatedFinals[0], orig.companyName, orig.shippingMethod)
          : GoogleSheetsService.bulkUpdateInGoogleSheet(endpoint, updatedFinals);
      syncOp.then(res => {
        refreshPendingQueue();
        if (res.success) {
          markSyncedNow();
          showToast(`✅ Moved ${updatedFinals.length} product(s) to "${newCategory}" in Google Sheet!`, 'success', 3500);
        } else {
          setConnectionState(res.queued ? 'offline' : 'error');
          setLastSyncError(res.message);
          showToast(
            res.queued
              ? `⏳ Category move (${updatedFinals.length}) queued for Google Sheet.`
              : `⚠️ Category move Sheet sync failed: ${res.message}`,
            res.queued ? 'info' : 'error',
            5000
          );
        }
      });
    }
  };

  // Compatible LCDs Handlers & auto-sync to Google Sheet
  const handleAddCompat = (itemData: Omit<CompatItem, 'id'>) => {
    const newItem: CompatItem = {
      ...itemData,
      id: `compat-${Date.now()}`
    };
    const updated = [newItem, ...compatList];
    setCompatList(updated);
    localStorage.setItem(STORAGE_KEY_COMPAT, JSON.stringify(updated));

    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || appsScriptUrl.trim();
    if (endpoint) {
      GoogleSheetsService.syncCompatToGoogleSheet(endpoint, 'add', newItem).then(res => {
        refreshPendingQueue();
        if (!res.success && !res.queued) {
          showToast(`⚠️ Google Sheet compat add failed: ${res.message}`, 'error');
        }
      });
    }
  };

  const handleUpdateCompat = (id: string, updated: Partial<CompatItem>) => {
    const original = compatList.find(c => c.id === id);
    const next = compatList.map(item => item.id === id ? { ...item, ...updated } : item);
    setCompatList(next);
    localStorage.setItem(STORAGE_KEY_COMPAT, JSON.stringify(next));

    const finalItem = next.find(c => c.id === id);
    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || appsScriptUrl.trim();
    if (endpoint && finalItem) {
      GoogleSheetsService.syncCompatToGoogleSheet(endpoint, 'update', finalItem, original?.lcd).then(res => {
        refreshPendingQueue();
        if (!res.success && !res.queued) {
          showToast(`⚠️ Google Sheet compat update failed: ${res.message}`, 'error');
        }
      });
    }
  };

  const handleDeleteCompat = (id: string) => {
    const toDelete = compatList.find(c => c.id === id);
    const next = compatList.filter(item => item.id !== id);
    setCompatList(next);
    localStorage.setItem(STORAGE_KEY_COMPAT, JSON.stringify(next));

    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || appsScriptUrl.trim();
    if (endpoint && toDelete) {
      GoogleSheetsService.syncCompatToGoogleSheet(endpoint, 'delete', toDelete).then(res => {
        refreshPendingQueue();
        if (!res.success && !res.queued) {
          showToast(`⚠️ Google Sheet compat delete failed: ${res.message}`, 'error');
        }
      });
    }
  };

  // Photos Handlers & auto-sync to Google Sheet
  const handleAddPhoto = (photoData: Omit<PhotoItem, 'id' | 'createdAt'>) => {
    const newPhoto: PhotoItem = {
      ...photoData,
      id: `photo-${Date.now()}`,
      createdAt: new Date().toISOString().split('T')[0]
    };
    const updated = [newPhoto, ...photosList];
    setPhotosList(updated);
    localStorage.setItem(STORAGE_KEY_PHOTOS, JSON.stringify(updated));

    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || appsScriptUrl.trim();
    if (endpoint) {
      GoogleSheetsService.syncPhotoToGoogleSheet(endpoint, 'add', newPhoto).then(res => {
        refreshPendingQueue();
        if (!res.success && !res.queued) {
          showToast(`⚠️ Google Sheet photo add failed: ${res.message}`, 'error');
        }
      });
    }
  };

  const handleUpdatePhoto = (id: string, updated: Partial<PhotoItem>) => {
    const original = photosList.find(p => p.id === id);
    const next = photosList.map(p => p.id === id ? { ...p, ...updated } : p);
    setPhotosList(next);
    localStorage.setItem(STORAGE_KEY_PHOTOS, JSON.stringify(next));

    const finalPhoto = next.find(p => p.id === id);
    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || appsScriptUrl.trim();
    if (endpoint && finalPhoto) {
      GoogleSheetsService.syncPhotoToGoogleSheet(endpoint, 'update', finalPhoto, original?.name).then(res => {
        refreshPendingQueue();
        if (!res.success && !res.queued) {
          showToast(`⚠️ Google Sheet photo update failed: ${res.message}`, 'error');
        }
      });
    }
  };

  const handleDeletePhoto = (id: string) => {
    const toDelete = photosList.find(p => p.id === id);
    const next = photosList.filter(p => p.id !== id);
    setPhotosList(next);
    localStorage.setItem(STORAGE_KEY_PHOTOS, JSON.stringify(next));

    const config = GoogleSheetsService.getSavedConfig();
    const endpoint = config.webAppUrl || config.sheetUrl || appsScriptUrl.trim();
    if (endpoint && toDelete) {
      GoogleSheetsService.syncPhotoToGoogleSheet(endpoint, 'delete', toDelete).then(res => {
        refreshPendingQueue();
        if (!res.success && !res.queued) {
          showToast(`⚠️ Google Sheet photo delete failed: ${res.message}`, 'error');
        }
      });
    }
  };

  // Quiz Persistence Handlers
  const handleSaveQuizResult = (record: QuizHistoryRecord) => {
    setQuizHistory(prev => {
      const next = [record, ...prev.filter(q => q.id !== record.id)].slice(0, 100);
      try { localStorage.setItem(STORAGE_KEY_QUIZ_HISTORY, JSON.stringify(next)); } catch {}
      return next;
    });
    const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || appsScriptUrl.trim();
    GoogleSheetsService.saveQuizResult(record, endpoint).then(() => refreshPendingQueue());
  };

  const handleSaveQuizProgress = (progress: QuizProgressRecord) => {
    setQuizProgress(progress);
    try { localStorage.setItem(STORAGE_KEY_QUIZ_PROGRESS, JSON.stringify(progress)); } catch {}
    const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || appsScriptUrl.trim();
    GoogleSheetsService.saveQuizProgress(progress, endpoint).then(res => {
      refreshPendingQueue();
      if (res.success) {
        showToast('💾 Quiz progress saved to Google Sheet!', 'success', 3000);
      } else {
        showToast(
          res.queued ? '💾 Quiz progress saved locally & queued for Sheet.' : `⚠️ Could not save quiz progress to Sheet: ${res.message}`,
          res.queued ? 'info' : 'error',
          4000
        );
      }
    });
  };

  const handleClearQuizProgress = (id?: string) => {
    const targetId = id || quizProgress?.id || '';
    setQuizProgress(null);
    try { localStorage.removeItem(STORAGE_KEY_QUIZ_PROGRESS); } catch {}
    const endpoint = GoogleSheetsService.getSavedConfig().webAppUrl || appsScriptUrl.trim();
    GoogleSheetsService.clearQuizProgress(targetId, endpoint).then(() => refreshPendingQueue());
  };

  // Price Changes Handlers
  const handleAddPriceChange = (recordData: Omit<PriceChangeRecord, 'id'>) => {
    const newRec: PriceChangeRecord = {
      ...recordData,
      id: `pc-${Date.now()}`
    };
    const updated = [newRec, ...priceChanges];
    setPriceChanges(updated);
    localStorage.setItem(STORAGE_KEY_PRICE_CHANGES, JSON.stringify(updated));
  };

  const handleDeletePriceChange = (id: string) => {
    setPriceChanges(prev => {
      const next = prev.filter(p => p.id !== id);
      localStorage.setItem(STORAGE_KEY_PRICE_CHANGES, JSON.stringify(next));
      return next;
    });
  };

  const handleBulkDeletePriceChanges = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setPriceChanges(prev => {
      const next = prev.filter(p => !idSet.has(p.id));
      localStorage.setItem(STORAGE_KEY_PRICE_CHANGES, JSON.stringify(next));
      return next;
    });
  };

  // Handle Google Sheet live sync completion (parts, compare, photos, compat)
  const handleDataSynced = (
    newParts: SparePartItem[], 
    newCompare?: CompareItem[],
    newPhotos?: PhotoItem[],
    newCompat?: CompatItem[]
  ) => {
    // Detect new products and price changes from Google Sheets sync
    if (parts.length > 0 && newParts.length > 0) {
      const existingMap = new Map<string, SparePartItem>();
      parts.forEach(p => existingMap.set(p.name.trim().toLowerCase(), p));

      const detectedRecords: PriceChangeRecord[] = [];
      const today = new Date().toISOString().split('T')[0];

      newParts.forEach(np => {
        const key = np.name.trim().toLowerCase();
        const existing = existingMap.get(key);
        if (!existing) {
          // New product from Sheet
          detectedRecords.push({
            id: `pc-sync-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            name: np.name,
            cat: np.cat,
            oldD: 0,
            newD: np.d,
            oldUsd: 0,
            newUsd: np.usd || Number((np.d / 3.67).toFixed(2)),
            type: 'new',
            deltaD: np.d,
            percentage: 100,
            date: today,
            note: 'New product synced from Google Sheet'
          });
        } else if (Math.abs(existing.d - np.d) >= 0.05) {
          // Price change from Sheet
          const oldD = existing.d;
          const newD = np.d;
          const deltaD = Math.round((newD - oldD) * 100) / 100;
          const percentage = oldD > 0 ? Math.round(((newD - oldD) / oldD) * 1000) / 10 : 0;
          const type: 'increase' | 'decrease' = newD > oldD ? 'increase' : 'decrease';
          detectedRecords.push({
            id: `pc-sync-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            name: np.name,
            cat: np.cat,
            oldD,
            newD,
            oldUsd: existing.usd || Number((oldD / 3.67).toFixed(2)),
            newUsd: np.usd || Number((newD / 3.67).toFixed(2)),
            type,
            deltaD,
            percentage,
            date: today,
            note: type === 'increase'
              ? 'Price increase from Google Sheet (Price Up)'
              : 'Price markdown from Google Sheet (Price Down)'
          });
        }
      });

      if (detectedRecords.length > 0) {
        setPriceChanges(prev => {
          const next = [...detectedRecords, ...prev];
          localStorage.setItem(STORAGE_KEY_PRICE_CHANGES, JSON.stringify(next));
          return next;
        });
      }
    }

    const cleanNewParts = dedupeSpareParts(newParts);
    setParts(cleanNewParts);
    if (newCompare && newCompare.length) {
      setCompareItems(newCompare);
    }
    if (newPhotos && newPhotos.length > 0) {
      setPhotosList(newPhotos);
      localStorage.setItem(STORAGE_KEY_PHOTOS, JSON.stringify(newPhotos));
    }
    if (newCompat && newCompat.length > 0) {
      setCompatList(newCompat);
      localStorage.setItem(STORAGE_KEY_COMPAT, JSON.stringify(newCompat));
    }
    const syncedTime = new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    setLastSyncedAt(syncedTime);
    GoogleSheetsService.saveCustomParts(cleanNewParts);
    GoogleSheetsService.saveConfig({
      lastSyncedAt: syncedTime,
      liveCompareItems: newCompare || [],
      isFormattedEmpty: false
    });
  };

  // Format database completely (clean slate 0 products for new upload)
  const handleFormatDatabase = () => {
    setParts([]);
    setCompatList([]);
    setChangesList([]);
    setPriceChanges([]);
    setCompareItems([]);
    setLastSyncedAt(null);
    localStorage.removeItem(STORAGE_KEY_COMPAT);
    localStorage.removeItem(STORAGE_KEY_PRICE_CHANGES);
    GoogleSheetsService.formatAllData();
  };

  // Reset database back to factory snapshot (584 products)
  const handleResetToDefault = () => {
    const base = getNajiHassanCatalog();
    setParts(base);
    GoogleSheetsService.saveCustomParts(base);
    setCompatList(INITIAL_COMPAT);
    setChangesList(INITIAL_CHANGES);
    setPhotosList(INITIAL_PHOTOS);
    setPriceChanges(INITIAL_PRICE_CHANGES);
    setCompareItems(INITIAL_COMPARE_ITEMS);
    setLastSyncedAt(null);
    localStorage.removeItem(STORAGE_KEY_COMPAT);
    localStorage.removeItem(STORAGE_KEY_PHOTOS);
    localStorage.removeItem(STORAGE_KEY_PRICE_CHANGES);
    GoogleSheetsService.restoreDefaultData();
  };

  // Complete Suite Restore from Google Sheet (All Products, Registered Companies, Price Tracker, Photos, Compat LCDs)
  const handleRestoreCompleteSuite = (data: CompleteSuiteRestoreResult) => {
    applyCompleteSuiteData(data, true);
  };

  // Enforce mandatory application-wide password lock on initial open/refresh until authenticated
  if (!proxyAuthState.authenticated) {
    return (
      <div className="min-h-screen bg-[#090d16] text-slate-100 flex items-center justify-center p-4 sm:p-6 font-sans selection:bg-cyan-500/30 selection:text-cyan-200 w-full">
        <div className="w-full max-w-md bg-[#0b1324] border border-cyan-800/70 rounded-2xl shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-[#070d1b]">
            <div className="flex items-center gap-2.5 min-w-0">
              <ShieldCheck className="w-5 h-5 text-cyan-400 shrink-0" />
              <div className="min-w-0">
                <h1 className="text-base sm:text-lg font-bold text-white truncate">
                  Unlock Application
                </h1>
                <p className="text-[11px] text-cyan-300/80 font-mono truncate">
                  DO OR DIE — Spare Parts &amp; Inventory Suite
                </p>
              </div>
            </div>
          </div>

          {proxyAuthState.checking ? (
            <div className="p-6 sm:p-7 flex flex-col items-center justify-center gap-3 text-center">
              <RefreshCw className="w-6 h-6 text-cyan-400 animate-spin" />
              <p className="text-xs sm:text-sm text-slate-300">Checking application security status...</p>
            </div>
          ) : (
            <form onSubmit={handleSubmitProxyAuth} className="p-5 sm:p-6 space-y-4">
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                {proxyAuthState.setupRequired
                  ? 'First-time setup: create a private password (minimum 6 characters) to unlock the application and enable automatic Google Sheets Sync.'
                  : 'Enter your application password to unlock all pages, inventory data, and automatic Google Sheets Sync.'}
              </p>

              <div>
                <label className="block text-xs font-semibold text-cyan-300 mb-1.5" htmlFor="app-passcode-input">
                  Application Password
                </label>
                <div className="relative">
                  <input
                    id="app-passcode-input"
                    type={showAuthPassword ? 'text' : 'password'}
                    autoFocus
                    autoComplete={proxyAuthState.setupRequired ? 'new-password' : 'current-password'}
                    value={authPasscodeInput}
                    onChange={(e) => {
                      setAuthPasscodeInput(e.target.value);
                      if (authError) setAuthError(null);
                    }}
                    disabled={isSubmittingAuth}
                    placeholder={proxyAuthState.setupRequired ? 'Create password (min 6 characters)...' : 'Enter application password...'}
                    className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-400 rounded-xl pl-3.5 pr-11 py-2.5 sm:py-3 text-sm text-white outline-none transition-colors disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAuthPassword(prev => !prev)}
                    className="absolute inset-y-0 right-0 px-3 flex items-center justify-center text-slate-400 hover:text-cyan-300 transition-colors cursor-pointer"
                    aria-label={showAuthPassword ? 'Hide password' : 'Show password'}
                    title={showAuthPassword ? 'Hide password' : 'Show password'}
                  >
                    {showAuthPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {authError && (
                <div
                  role="alert"
                  className="text-xs sm:text-sm text-rose-300 bg-rose-950/70 border border-rose-500/60 rounded-xl px-3.5 py-2.5 flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmittingAuth}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 sm:py-3 rounded-xl text-sm font-bold bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 active:scale-[0.99] text-white shadow-lg shadow-cyan-950/50 transition-all cursor-pointer disabled:opacity-50"
              >
                {isSubmittingAuth ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" />
                    <span>{proxyAuthState.setupRequired ? 'Set Password & Unlock App' : 'Unlock App'}</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col font-sans selection:bg-cyan-500/30 selection:text-cyan-200 w-full overflow-x-hidden">
      
      {/* Top Bar Navigation */}
      <TopNav
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        totalProductsCount={parts.length}
        lastSyncedAt={lastSyncedAt}
        connectionState={connectionState}
        pendingCount={pendingQueue.length}
        onOpenDbModal={() => setIsDbModalOpen(true)}
        onOpenInstallModal={() => setIsInstallModalOpen(true)}
        soundMuted={soundMuted}
        onToggleSound={handleToggleSound}
        currentStreak={currentStreak}
      />

      {/* Dedicated 3-Button Action Bar & Apps Script Link Input */}
      <div className="bg-[#0b1324] border-b border-cyan-900/50 px-3 sm:px-5 lg:px-8 py-2.5 sm:py-3 shadow-xl">
        <div className="max-w-[1920px] mx-auto flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3">
          
          {/* 4- APPS SCRIPT LINK */}
          <div className="flex-1 flex flex-col gap-2 bg-[#060a14] border border-cyan-800/70 rounded-2xl p-2.5 sm:p-3 shadow-inner min-w-0">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="flex items-center gap-2 shrink-0">
                <span className="flex h-2.5 w-2.5 relative shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 bg-emerald-400"></span>
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
                </span>
                <span className="text-[11px] font-bold text-cyan-300 uppercase tracking-wider font-mono flex items-center gap-1.5 whitespace-nowrap">
                  <Code2 className="w-4 h-4 text-cyan-400" />
                  <span>Apps Script Link:</span>
                </span>
              </div>
              
              <div className="flex-1 flex flex-wrap sm:flex-nowrap items-center gap-1.5 min-w-0">
                <input
                  type="url"
                  value={appsScriptUrl}
                  onChange={(e) => handleUpdateAppsScriptUrl(e.target.value)}
                  placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                  className="flex-1 min-w-[180px] bg-slate-900/90 border border-slate-700/80 focus:border-cyan-400 rounded-xl px-3 py-2 text-xs text-cyan-200 font-mono outline-none transition-colors selection:bg-cyan-500/30 min-h-[38px]"
                  title="Google Apps Script Web App URL"
                />
                
                <div className="flex items-center gap-1.5 shrink-0 w-full sm:w-auto justify-end">
                  {/* Save Link Button */}
                  <button
                    type="button"
                    onClick={() => handleUpdateAppsScriptUrl(appsScriptUrl)}
                    className={`flex-1 sm:flex-initial justify-center px-3 py-2 rounded-xl font-bold text-xs shrink-0 transition-all cursor-pointer flex items-center gap-1 shadow-sm min-h-[38px] ${
                      isUrlSaved 
                        ? 'bg-emerald-600 text-white' 
                        : 'bg-cyan-950 hover:bg-cyan-900 text-cyan-300 border border-cyan-700/80 hover:border-cyan-500'
                    }`}
                    title="Save Google Apps Script Link"
                  >
                    {isUrlSaved ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Saved!</span>
                      </>
                    ) : (
                      <span>Save</span>
                    )}
                  </button>

                  {/* 100% Test Connection Button */}
                  <button
                    type="button"
                    onClick={handleTestConnection}
                    disabled={isTestingUrl}
                    className="flex-1 sm:flex-initial justify-center px-3 py-2 rounded-xl font-bold text-xs shrink-0 transition-all cursor-pointer flex items-center gap-1 shadow-sm bg-indigo-950 hover:bg-indigo-900 text-indigo-300 border border-indigo-700/80 hover:border-indigo-400 disabled:opacity-50 min-h-[38px]"
                    title="Test Connection 100% to Google Sheet"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isTestingUrl ? 'animate-spin' : ''}`} />
                    <span>{isTestingUrl ? 'Testing...' : 'Test Link'}</span>
                  </button>

                  {/* Open Complete Apps Script Code Modal */}
                  <button
                    type="button"
                    onClick={() => {
                      sound.playTick();
                      setIsAppsScriptModalOpen(true);
                    }}
                    className="flex-1 sm:flex-initial justify-center px-3 py-2 rounded-xl font-bold text-xs shrink-0 transition-all cursor-pointer flex items-center gap-1 shadow-sm bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 hover:border-cyan-500 min-h-[38px]"
                    title="View / Copy Full Google Apps Script Code (Ready for Google Sheets)"
                  >
                    <Code2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span className="hidden md:inline">Full Script Code</span>
                    <span className="md:hidden">Code</span>
                  </button>

                  {/* Lock Application Session Button */}
                  <button
                    type="button"
                    onClick={handleLockProxySession}
                    className="flex-initial justify-center px-3 py-2 rounded-xl font-bold text-xs shrink-0 transition-all cursor-pointer flex items-center gap-1 shadow-sm bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 hover:border-cyan-500 min-h-[38px]"
                    title="Lock Application"
                  >
                    <Lock className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span className="hidden xl:inline">Lock</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Test Connection Live Result */}
            {testResult && (
              <div className={`text-xs px-3 py-1.5 rounded-xl border flex items-center gap-2 animate-in fade-in ${
                testResult.ok 
                  ? 'bg-emerald-950/80 border-emerald-500/80 text-emerald-300 font-bold'
                  : 'bg-rose-950/80 border-rose-500/80 text-rose-300 font-semibold'
              }`}>
                {testResult.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> : <Trash2 className="w-4 h-4 text-rose-400 shrink-0" />}
                <span>{testResult.message}</span>
              </div>
            )}
          </div>

          {/* EXACTLY 3 BUTTONS IN REQUESTED ORDER (Mobile Stack -> Tablet 3-col Grid -> Desktop Row) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 xl:flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* 1- FORMAT ALL APP DATA */}
            <button
              type="button"
              onClick={() => {
                sound.playTick();
                setIsFormatModalOpen(true);
              }}
              className="flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-rose-700 to-red-600 hover:from-rose-600 hover:to-red-500 active:scale-95 text-white font-bold text-xs sm:text-sm shadow-lg shadow-rose-950/60 border border-rose-500/80 transition-all cursor-pointer min-h-[42px] whitespace-nowrap"
              title="1- FORMAT ALL APP DATA (Requires typing FORMAT to confirm)"
            >
              <Trash2 className="w-4 h-4 text-white shrink-0" />
              <span>1- FORMAT ALL APP DATA</span>
            </button>

            {/* 2- UPLOAD DATA */}
            <button
              type="button"
              onClick={() => {
                sound.playTick();
                setIsUploadModalOpen(true);
              }}
              className="flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 active:scale-95 text-white font-bold text-xs sm:text-sm shadow-lg shadow-cyan-950/60 border border-cyan-400/50 transition-all cursor-pointer min-h-[42px] whitespace-nowrap"
              title="2- UPLOAD DATA (Upload 11 Columns from CSV or live Google Sheet)"
            >
              <Upload className="w-4 h-4 text-white shrink-0" />
              <span>2- UPLOAD DATA</span>
            </button>

            {/* 3- DATA TO GOOGLE SHEET (ALL NAV DATA) */}
            <button
              type="button"
              onClick={handleBackupCompleteSuiteNow}
              disabled={isBackingUpSuite}
              className="flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-95 text-white font-bold text-xs sm:text-sm shadow-lg shadow-emerald-950/60 border border-emerald-400/60 transition-all cursor-pointer disabled:opacity-50 min-h-[42px] whitespace-nowrap"
              title="3- DATA TO GOOGLE SHEET (Dumps all 5 Nav collections: Catalog 11 Col, Registered Companies, Price Tracker, Photos, Compatible LCDs)"
            >
              <CloudUpload className={`w-4 h-4 text-white shrink-0 ${isBackingUpSuite ? 'animate-bounce' : ''}`} />
              <div className="flex items-center gap-1.5">
                <span>{isBackingUpSuite ? 'Uploading...' : '3- DATA TO GOOGLE SHEET'}</span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-950/90 text-emerald-200 border border-emerald-400/40 font-bold hidden 2xl:inline">
                  All Navs
                </span>
              </div>
            </button>
          </div>

        </div>
      </div>

      {/* Backup Success / Error / Info Notification Toast Banner */}
      {backupSuccessToast && (
        <div
          className={`text-white py-2 px-4 text-center text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-lg animate-in slide-in-from-top-2 duration-150 w-full ${
            toastVariant === 'error'
              ? 'bg-gradient-to-r from-rose-700 to-red-600'
              : toastVariant === 'info'
              ? 'bg-gradient-to-r from-amber-600 to-orange-600'
              : 'bg-gradient-to-r from-emerald-600 to-teal-600'
          }`}
        >
          {toastVariant === 'error' ? (
            <AlertCircle className="w-4 h-4 text-white shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-white shrink-0" />
          )}
          <span>{backupSuccessToast}</span>
        </div>
      )}

      {/* Offline Status Toast */}
      {!isOnline && (
        <div className="bg-amber-600/95 text-white py-2.5 px-4 text-center text-xs font-bold flex items-center justify-center gap-2 shadow-md w-full">
          <WifiOff className="w-4 h-4" />
          <span>Offline Mode — Changes are saved locally and queued ({pendingQueue.length} pending) to sync automatically when back online!</span>
        </div>
      )}

      {/* Full Page Content Area - Expands on PC for maximum clarity */}
      <main className="flex-1 w-full max-w-[1920px] mx-auto px-3 sm:px-6 lg:px-10 xl:px-12 py-5 sm:py-7">
        
        {/* 1. Catalog Tab */}
        {activeTab === 'prolist' && (
          <ProListView
            parts={parts}
            archivedParts={archivedParts}
            onRestoreArchivedPart={handleRestoreArchivedPart}
            compatList={compatList}
            priceChanges={priceChanges}
            companies={registeredCompanies}
            deletedCompanyNames={deletedCompanies}
            companyFilter={catalogCompanyFilter}
            onClearCompanyFilter={() => setCatalogCompanyFilter('__all__')}
            onSetCompanyFilter={setCatalogCompanyFilter}
            onRegisterNewCompany={handleRegisterCompanyName}
            onDeleteCompanyName={handleDeleteCompanyName}
            onBulkAssignCompany={handleAssignCompanyToParts}
            onBulkUpdateParts={handleBulkUpdateParts}
            onAddPart={handleAddPart}
            onUpdatePart={handleUpdatePart}
            onDeletePart={handleDeletePart}
            onMovePartCategory={handleMovePartCategory}
            onBulkDeleteParts={handleBulkDeleteParts}
            onBulkMoveCategory={handleBulkMoveCategory}
            onOpenDbModal={() => setIsDbModalOpen(true)}
            onRestoreDefault={handleResetToDefault}
            onNavigateToPriceTracker={handleNavigateToPriceTracker}
            yuanRate={yuanRate}
            onUpdateYuanRate={handleUpdateYuanRate}
            expenseRate={expenseRate}
            onUpdateExpenseRate={handleUpdateExpenseRate}
            airCargoRate={airCargoRate}
            onUpdateAirCargoRate={handleUpdateAirCargoRate}
            seaCargoRate={seaCargoRate}
            onUpdateSeaCargoRate={handleUpdateSeaCargoRate}
            onSaveBulkRowToSheet={handleSaveBulkRowToSheet}
            onCommitBulkResults={handleCommitBulkResults}
            onRefreshAfterBulkSync={() => performFullSync('sync_data', true)}
          />
        )}

        {/* 2. Quiz Tab with Price Tracker Quiz, Series Products, and Price D / USD+ / Sale */}
        {activeTab === 'quiz' && (
          <QuizView
            parts={parts}
            compatList={compatList}
            changesList={changesList}
            priceChanges={priceChanges}
            quizHistory={quizHistory}
            savedQuizProgress={quizProgress}
            onSaveQuizResult={handleSaveQuizResult}
            onSaveQuizProgress={handleSaveQuizProgress}
            onClearQuizProgress={handleClearQuizProgress}
            onAddPriceChange={handleAddPriceChange}
            onDeletePriceChange={handleDeletePriceChange}
            onAddPart={handleAddPart}
            onUpdatePart={handleUpdatePart}
            onStreakUpdate={setCurrentStreak}
          />
        )}

        {/* 3. Price Tracker Tab (Simplified: New Products, Price Increase, Price Decrease) */}
        {activeTab === 'pricetracker' && (
          <PriceTrackerView
            priceChanges={priceChanges}
            parts={parts}
            onAddPriceChange={handleAddPriceChange}
            onDeletePriceChange={handleDeletePriceChange}
            onBulkDeletePriceChanges={handleBulkDeletePriceChanges}
            onAddPart={handleAddPart}
            onUpdatePart={handleUpdatePart}
            initialFilter={priceTrackerFilter}
            initialOpenModal={priceTrackerOpenModal}
          />
        )}

        {/* 3. Photos Tab (Upload photo, name, link, short description, Add button) */}
        {activeTab === 'photos' && (
          <PhotosView
            photos={photosList}
            onAddPhoto={handleAddPhoto}
            onUpdatePhoto={handleUpdatePhoto}
            onDeletePhoto={handleDeletePhoto}
          />
        )}

        {/* 4. Compatible LCDs Tab (Add & Edit compatible LCD names) */}
        {activeTab === 'compat' && (
          <CompatView
            compatList={compatList}
            onAddCompat={handleAddCompat}
            onUpdateCompat={handleUpdateCompat}
            onDeleteCompat={handleDeleteCompat}
          />
        )}

        {/* 6. Google Sheets Database Tab */}
        {activeTab === 'sheetdb' && (
          <SheetsDatabaseView
            parts={parts}
            compatList={compatList}
            compareList={compareItems}
            photosList={photosList}
            companies={registeredCompanies}
            priceChanges={priceChanges}
            onDataSynced={handleDataSynced}
            onResetToDefault={handleResetToDefault}
            onFormatDatabase={handleFormatDatabase}
            onRestoreCompleteSuite={handleRestoreCompleteSuite}
            lastSyncedAt={lastSyncedAt}
            connectionState={connectionState}
            lastSyncError={lastSyncError}
            pendingQueue={pendingQueue}
            syncLogs={syncLogs}
            conflicts={conflicts}
            syncIntervalSec={syncIntervalSec}
            onUpdateSyncInterval={handleUpdateSyncInterval}
            onRetryPendingQueue={handleRetryPendingQueue}
            onRemovePendingOp={handleRemovePendingOp}
            onClearPendingQueue={handleClearPendingQueue}
            onManualTwoWaySync={handleQuickSync}
            isSyncingFromSheet={isSyncingFromSheet}
          />
        )}

        {/* 7. Register Company Tab (Name, Phone No, Location, Note, Save to PDF - 2-Way Sourcing Link) */}
        {(activeTab === 'register_company' || activeTab === 'rejected') && (
          <RegisterCompanyView
            companies={registeredCompanies}
            parts={parts}
            onAddCompany={handleAddRegisteredCompany}
            onUpdateCompany={handleUpdateRegisteredCompany}
            onDeleteCompany={handleDeleteRegisteredCompany}
            onRestoreCompany={handleRestoreRegisteredCompany}
            onSelectCompanyForCatalog={handleSelectCompanyForCatalog}
            onClearAllCompanies={handleClearAllCompanies}
            onAssignCompanyToParts={handleAssignCompanyToParts}
          />
        )}

      </main>

      {/* Google Sheet Database Modal */}
      <GoogleSheetModal
        isOpen={isDbModalOpen}
        onClose={() => setIsDbModalOpen(false)}
        parts={parts}
        compatList={compatList}
        compareList={compareItems}
        photosList={photosList}
        companies={registeredCompanies}
        priceChanges={priceChanges}
        onDataSynced={handleDataSynced}
        onResetToDefault={handleResetToDefault}
        onFormatDatabase={handleFormatDatabase}
        onRestoreCompleteSuite={handleRestoreCompleteSuite}
        lastSyncedAt={lastSyncedAt}
        connectionState={connectionState}
        lastSyncError={lastSyncError}
        pendingQueue={pendingQueue}
        syncLogs={syncLogs}
        conflicts={conflicts}
        syncIntervalSec={syncIntervalSec}
        onUpdateSyncInterval={handleUpdateSyncInterval}
        onRetryPendingQueue={handleRetryPendingQueue}
        onRemovePendingOp={handleRemovePendingOp}
        onClearPendingQueue={handleClearPendingQueue}
        onManualTwoWaySync={handleQuickSync}
        isSyncingFromSheet={isSyncingFromSheet}
      />

      {/* Install Modal (PC & Mobile QR Code) */}
      <InstallModal
        isOpen={isInstallModalOpen}
        onClose={() => setIsInstallModalOpen(false)}
        parts={parts}
      />

      {/* Button 2: Upload 11 Columns Modal */}
      <Upload11ColumnsModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        currentParts={parts}
        onImportComplete={handleUploadComplete}
      />

      {/* Button 3: Format All Modal (Requires typing FORMAT) */}
      <FormatAllModal
        isOpen={isFormatModalOpen}
        onClose={() => setIsFormatModalOpen(false)}
        productCount={parts.length}
        onConfirmFormat={handleFormatAllConfirm}
      />

      {/* Helper: Google Apps Script Code Modal */}
      <AppsScriptCodeModal
        isOpen={isAppsScriptModalOpen}
        onClose={() => setIsAppsScriptModalOpen(false)}
        spreadsheetId={GoogleSheetsService.extractSpreadsheetId(appsScriptUrl) || DEFAULT_SPREADSHEET_ID}
      />

      {/* Clean, quiet full-width footer */}
      <footer className="border-t border-slate-900 bg-slate-950/70 py-5 text-center text-xs text-slate-500 w-full mt-auto">
        <div className="w-full max-w-[1920px] mx-auto px-4 sm:px-8 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap justify-center sm:justify-start">
            <span className="font-bold text-white tracking-wide uppercase font-sans">Do or Die</span>
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span className="font-normal text-slate-400">Spare Parts Inventory & Price Quiz Suite</span>
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span className="font-mono text-cyan-400 font-semibold">{parts.length} Products</span>
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span className="font-mono text-emerald-400 font-medium">1 USD = 3.67 AED</span>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono flex-wrap justify-center">
            <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-cyan-400 font-medium">
              11 Columns Architecture
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-emerald-400 font-medium">
              Google Sheets Live Sync
            </span>
          </div>
        </div>
      </footer>

    </div>
  );
}
