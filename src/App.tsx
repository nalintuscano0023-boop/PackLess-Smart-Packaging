import React, { useEffect, useRef, useState } from 'react';
import { BarChart3, Home, Info, Leaf, Sliders, X } from 'lucide-react';
import {
  AllocationRecord,
  AppTab,
  BoxOption,
  OptimizationSettings,
  PersistedBoxCaptureSet,
  ProductSpec,
  SavedOptimization,
  SavedProduct,
  UserPreferences,
} from './types/packaging';
import {
  loadAllocations,
  loadBoxes,
  loadSavedOptimizations,
  loadSavedProducts,
  loadSettings,
  loadSimulationCounts,
  loadUserPreferences,
  saveAllocations,
  saveBoxes,
  saveOptimizations,
  saveSavedProducts,
  saveSettings,
  saveSimulationCounts,
  saveUserPreferences,
} from './storage/localStore';
import { applyAllocationDeductions, restoreAllocationDeductions } from './engine/optimizer';
import { OverviewView } from './components/OverviewView';
import { OptimizeSubTab, OptimizeView } from './components/OptimizeView';
import { ImpactReportView } from './components/ImpactReportView';
import { AboutView } from './components/AboutView';
import {
  deleteBoxCaptureSet,
  deleteBoxPhoto,
  loadAllBoxCaptureSets,
  loadAllBoxPhotos,
  saveBoxCaptureSet,
  saveBoxPhoto,
  saveBoxPhotoDetailed,
} from './storage/photoStore';
import { ThemeProvider } from './theme/useTheme';
import { ThemeToggle } from './components/ThemeToggle';

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Home', icon: Home },
  { id: 'optimize', label: 'Optimize', icon: Sliders },
  { id: 'impact', label: 'Impact', icon: BarChart3 },
];

const MOBILE_NAV_ITEMS: Array<{ id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  ...NAV_ITEMS,
  { id: 'about', label: 'About', icon: Info },
];

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('overview');
  const [optimizeSubTab, setOptimizeSubTab] = useState<OptimizeSubTab>('single');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [boxes, setBoxes] = useState<BoxOption[]>(() => loadBoxes());
  const [userPreferences, setUserPreferences] = useState<UserPreferences>(() =>
    loadUserPreferences()
  );
  const [settings, setSettings] = useState<OptimizationSettings>(() => {
    const loaded = loadSettings();
    const prefs = loadUserPreferences();
    return {
      ...loaded,
      decisionMode: loaded.decisionMode ?? prefs.defaultDecisionMode,
    };
  });
  const [savedProducts, setSavedProducts] = useState<SavedProduct[]>(() => loadSavedProducts());
  const [savedOptimizations, setSavedOptimizations] = useState<SavedOptimization[]>(() =>
    loadSavedOptimizations()
  );
  const [simulationCounts, setSimulationCounts] = useState<Record<string, number>>(() =>
    loadSimulationCounts()
  );
  const [allocations, setAllocations] = useState<AllocationRecord[]>(() => loadAllocations());
  const [boxPhotos, setBoxPhotos] = useState<Record<string, string>>({});
  const [boxCaptureSets, setBoxCaptureSets] = useState<Record<string, PersistedBoxCaptureSet>>({});
  const [photoStorageError, setPhotoStorageError] = useState<string | null>(null);

  const [selectedProductId, setSelectedProductId] = useState<string>(
    () => savedProducts[0]?.id ?? ''
  );
  const [product, setProduct] = useState<ProductSpec>(() => {
    const first = savedProducts[0];
    return first
      ? {
          name: first.name,
          length: first.length,
          width: first.width,
          height: first.height,
          dimensionUnit: first.dimensionUnit,
          weight: first.weight,
          weightUnit: first.weightUnit,
          fragile: first.fragile,
          allowRotation: first.allowRotation,
          keepUpright: first.keepUpright,
          ...(first.category ? { category: first.category } : {}),
          ...(first.hasPhoto ? { hasPhoto: first.hasPhoto } : {}),
          ...(first.photoAssetPath ? { photoAssetPath: first.photoAssetPath } : {}),
          ...(first.measurementLineage ? { measurementLineage: first.measurementLineage } : {}),
          ...(first.measurementStatus ? { measurementStatus: first.measurementStatus } : {}),
          ...(first.measurementVariancePct !== undefined
            ? { measurementVariancePct: first.measurementVariancePct }
            : {}),
        }
      : {
          name: '',
          length: 0,
          width: 0,
          height: 0,
          dimensionUnit: userPreferences.defaultDimensionUnit,
          weight: 1,
          weightUnit: userPreferences.defaultWeightUnit,
          fragile: false,
          allowRotation: true,
          keepUpright: false,
        };
  });
  const [baselineBoxId, setBaselineBoxId] = useState<string>(() => {
    const preferred = savedProducts[0]?.preferredBaselineBoxId;
    if (preferred && boxes.some((b) => b.id === preferred)) {
      return preferred;
    }
    return boxes[0]?.id ?? '';
  });

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  const handleNavigate = (tab: AppTab, nextSubTab?: OptimizeSubTab) => {
    if (tab === 'optimize') {
      setOptimizeSubTab(nextSubTab ?? 'single');
    }
    setActiveTab(tab);
    setMobileMenuOpen(false);
  };

  useEffect(() => {
    saveBoxes(boxes);
  }, [boxes]);

  useEffect(() => {
    saveUserPreferences(userPreferences);
  }, [userPreferences]);

  useEffect(() => {
    saveSavedProducts(savedProducts);
  }, [savedProducts]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveOptimizations(savedOptimizations);
  }, [savedOptimizations]);

  useEffect(() => {
    saveSimulationCounts(simulationCounts);
  }, [simulationCounts]);

  useEffect(() => {
    saveAllocations(allocations);
  }, [allocations]);

  useEffect(() => {
    let active = true;
    const boxIds = boxes.map((b) => b.id);
    const allIds = [...boxIds, ...savedProducts.map((p) => p.id)];
    Promise.all([loadAllBoxPhotos(allIds), loadAllBoxCaptureSets(allIds)]).then(
      ([loadedPhotos, loadedCaptureSets]) => {
        if (!active) return;
        const hydratedThumbs: Record<string, string> = { ...loadedPhotos };
        for (const [bId, captureSet] of Object.entries(loadedCaptureSets)) {
          if (!hydratedThumbs[bId]) {
            const firstViewThumb =
              captureSet.views.front?.previewDataUrl ??
              captureSet.views.side?.previewDataUrl ??
              captureSet.views.top?.previewDataUrl ??
              captureSet.views.angled?.previewDataUrl;
            if (firstViewThumb) hydratedThumbs[bId] = firstViewThumb;
          }
        }
        if (Object.keys(hydratedThumbs).length > 0) {
          setBoxPhotos((prev) => ({ ...hydratedThumbs, ...prev }));
        }
        if (Object.keys(loadedCaptureSets).length > 0) {
          setBoxCaptureSets((prev) => ({ ...loadedCaptureSets, ...prev }));
        }
      }
    );
    return () => {
      active = false;
    };
  }, []);

  const appliedAllocIdsRef = useRef<Set<string>>(new Set());
  const undoneAllocIdsRef = useRef<Set<string>>(new Set());

  const handleConfirmAllocation = (record: AllocationRecord) => {
    if (
      appliedAllocIdsRef.current.has(record.id) ||
      allocations.some((a) => a.id === record.id)
    ) {
      return;
    }

    const result = applyAllocationDeductions(boxes, record.deductions);
    if (result.appliedDeductions.length === 0) return;
    appliedAllocIdsRef.current.add(record.id);
    setBoxes(result.updatedBoxes);
    setAllocations((prev) => [
      { ...record, deductions: result.appliedDeductions, sourceInventory: 'library' },
      ...prev,
    ]);
  };

  const handleUndoAllocation = (allocationId: string) => {
    if (undoneAllocIdsRef.current.has(allocationId)) return;
    const target = allocations.find((a) => a.id === allocationId);
    if (!target) return;
    undoneAllocIdsRef.current.add(allocationId);

    setBoxes((prev) => restoreAllocationDeductions(prev, target.deductions));
    setAllocations((prev) => prev.filter((a) => a.id !== allocationId));
  };

  const handleSaveBox = (
    box: BoxOption,
    photoDataUrl?: string | null,
    captureSet?: PersistedBoxCaptureSet | null
  ) => {
    setPhotoStorageError(null);
    setBoxes((prev) => {
      const exists = prev.some((b) => b.id === box.id);
      return exists ? prev.map((b) => (b.id === box.id ? box : b)) : [box, ...prev];
    });
    if (photoDataUrl !== undefined) {
      if (photoDataUrl) {
        setBoxPhotos((prev) => ({ ...prev, [box.id]: photoDataUrl }));
        void saveBoxPhotoDetailed(box.id, photoDataUrl).then((res) => {
          if (!res.ok && res.error) {
            setPhotoStorageError(res.error);
          }
        });
      } else {
        setBoxPhotos((prev) => {
          const next = { ...prev };
          delete next[box.id];
          return next;
        });
        void deleteBoxPhoto(box.id);
      }
    }
    if (captureSet !== undefined) {
      if (captureSet) {
        setBoxCaptureSets((prev) => ({ ...prev, [box.id]: captureSet }));
        void saveBoxCaptureSet(box.id, captureSet).then((res) => {
          if (!res.ok && res.error) {
            setPhotoStorageError(res.error);
          }
        });
      } else {
        setBoxCaptureSets((prev) => {
          const next = { ...prev };
          delete next[box.id];
          return next;
        });
        void deleteBoxCaptureSet(box.id);
      }
    }
  };

  const handleDeleteBox = (id: string) => {
    setBoxes((prev) => prev.filter((b) => b.id !== id));
    setBoxPhotos((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setBoxCaptureSets((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    void deleteBoxPhoto(id);
    void deleteBoxCaptureSet(id);
    if (baselineBoxId === id) {
      setBaselineBoxId('');
    }
  };

  const handleSaveOptimization = (record: SavedOptimization) => {
    setSavedOptimizations((prev) => [record, ...prev]);
    setSimulationCounts((prev) => ({
      ...prev,
      [record.id]: prev[record.id] ?? 100,
    }));
  };

  const handleDeleteSaved = (id: string) => {
    setSavedOptimizations((prev) => prev.filter((item) => item.id !== id));
  };

  const handleLoadSaved = (item: SavedOptimization) => {
    setSelectedProductId('');
    setProduct({ ...item.product });
    setSettings((prev) => ({ ...prev, ...item.settings }));
    setBaselineBoxId(boxes.some((b) => b.id === item.baselineBoxId) ? item.baselineBoxId : '');
    setOptimizeSubTab('single');
    setActiveTab('optimize');
  };

  const handleSelectSavedProduct = (item: SavedProduct) => {
    const now = new Date().toISOString();
    setSelectedProductId(item.id);
    setSavedProducts((prev) =>
      prev.map((p) => (p.id === item.id ? { ...p, updatedAt: now } : p))
    );
    setProduct({
      name: item.name,
      length: item.length,
      width: item.width,
      height: item.height,
      dimensionUnit: item.dimensionUnit,
      weight: item.weight,
      weightUnit: item.weightUnit,
      fragile: item.fragile,
      allowRotation: item.allowRotation,
      keepUpright: item.keepUpright,
      ...(item.category ? { category: item.category } : {}),
      ...(item.hasPhoto ? { hasPhoto: item.hasPhoto } : {}),
      ...(item.photoAssetPath ? { photoAssetPath: item.photoAssetPath } : {}),
      ...(item.measurementLineage ? { measurementLineage: item.measurementLineage } : {}),
      ...(item.measurementStatus ? { measurementStatus: item.measurementStatus } : {}),
      ...(item.measurementVariancePct !== undefined
        ? { measurementVariancePct: item.measurementVariancePct }
        : {}),
    });
    setBaselineBoxId(
      boxes.some((b) => b.id === item.preferredBaselineBoxId)
        ? item.preferredBaselineBoxId
        : ''
    );
  };

  const handleSaveProduct = (
    item: SavedProduct,
    photoDataUrl?: string | null,
    captureSet?: PersistedBoxCaptureSet | null
  ) => {
    setSelectedProductId(item.id);
    setSavedProducts((prev) => {
      const rest = prev.filter((p) => p.id !== item.id);
      return [item, ...rest];
    });
    if (photoDataUrl !== undefined) {
      if (photoDataUrl) {
        setBoxPhotos((prev) => ({ ...prev, [item.id]: photoDataUrl }));
        void saveBoxPhoto(item.id, photoDataUrl);
      } else {
        setBoxPhotos((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        void deleteBoxPhoto(item.id);
      }
    }
    if (captureSet !== undefined) {
      if (captureSet) {
        const syncedCaptureSet: PersistedBoxCaptureSet = { ...captureSet, boxId: item.id };
        setBoxCaptureSets((prev) => ({ ...prev, [item.id]: syncedCaptureSet }));
        void saveBoxCaptureSet(item.id, syncedCaptureSet);
      } else {
        setBoxCaptureSets((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        void deleteBoxCaptureSet(item.id);
      }
    }
  };

  const handleDeleteSavedProduct = (id: string) => {
    setSavedProducts((prev) => prev.filter((p) => p.id !== id));
    setBoxPhotos((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setBoxCaptureSets((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    void deleteBoxPhoto(id);
    void deleteBoxCaptureSet(id);
    if (selectedProductId === id) {
      setSelectedProductId('');
    }
  };

  const handleDuplicateProduct = (item: SavedProduct) => {
    const copy: SavedProduct = {
      ...item,
      id: `prod-${Date.now()}`,
      name: `${item.name} (Copy)`,
      updatedAt: new Date().toISOString(),
    };
    setSavedProducts((prev) => [copy, ...prev]);
    handleSelectSavedProduct(copy);
  };

  const handleNewBlankProduct = () => {
    setSelectedProductId('');
    setProduct({
      name: '',
      length: 0,
      width: 0,
      height: 0,
      dimensionUnit: userPreferences.defaultDimensionUnit,
      weight: 1,
      weightUnit: userPreferences.defaultWeightUnit,
      fragile: false,
      allowRotation: true,
      keepUpright: false,
    });
  };

  return (
    <ThemeProvider>
      <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        {/* Top Navigation */}
        <header className="sticky top-0 z-30 bg-[var(--bg-surface)]/95 backdrop-blur-xs border-b border-[var(--border-default)] no-print">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => handleNavigate('overview')}
              className="flex items-center gap-2.5 text-left cursor-pointer shrink-0"
            >
              <div className="w-8 h-8 rounded-lg bg-[var(--brand-primary)] text-white flex items-center justify-center shadow-xs">
                <Leaf className="w-4 h-4" />
              </div>
              <div>
                <span className="text-base font-bold tracking-tight text-[var(--text-primary)] block leading-none">
                  PackLess
                </span>
                <span className="text-[11px] text-[var(--text-secondary)] font-medium hidden sm:block">
                  Smart Packaging Optimizer
                </span>
              </div>
            </button>

            <div className="flex items-center gap-2 min-w-0">
              {/* Desktop navigation (unchanged) */}
              <nav className="hidden md:flex items-center gap-1" aria-label="Primary navigation">
                {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                  const active = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleNavigate(id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--bg-sage)] text-[var(--brand-text)] border border-[var(--border-sage)] font-semibold'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] border border-transparent'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{label}</span>
                      {id === 'impact' && savedOptimizations.length > 0 && (
                        <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-[var(--brand-primary)] text-white text-[10px] font-mono">
                          {savedOptimizations.length}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>

              <ThemeToggle />

              {/* Mobile two-line hamburger toggle */}
              <button
                type="button"
                aria-expanded={mobileMenuOpen}
                aria-controls="mobile-nav-menu"
                aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] transition-colors cursor-pointer shrink-0"
              >
                {mobileMenuOpen ? (
                  <X className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    className="w-4 h-4"
                    aria-hidden="true"
                  >
                    <line
                      x1="3"
                      y1="7"
                      x2="17"
                      y2="7"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                    />
                    <line
                      x1="3"
                      y1="13"
                      x2="17"
                      y2="13"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                    />
                  </svg>
                )}
              </button>
            </div>
          </div>

          {/* Mobile dropdown navigation */}
          {mobileMenuOpen && (
            <nav
              id="mobile-nav-menu"
              aria-label="Mobile navigation"
              className="md:hidden border-t border-[var(--border-default)] bg-[var(--bg-surface)] px-4 py-2.5 space-y-1 animate-fade-up"
            >
              {MOBILE_NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleNavigate(id)}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--bg-sage)] text-[var(--brand-text)] border border-[var(--border-sage)] font-semibold'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] border border-transparent'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{label}</span>
                    </span>
                    {id === 'impact' && savedOptimizations.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[var(--brand-primary)] text-white text-[10px] font-mono">
                        {savedOptimizations.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          )}
        </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
        {activeTab === 'overview' && (
          <OverviewView
            boxes={boxes}
            savedOptimizations={savedOptimizations}
            onNavigate={handleNavigate}
            onOpenLibrary={() => {
              handleNavigate('optimize', 'library');
            }}
          />
        )}

        {activeTab === 'optimize' && (
          <OptimizeView
            subTab={optimizeSubTab}
            onChangeSubTab={setOptimizeSubTab}
            product={product}
            onChangeProduct={setProduct}
            selectedProductId={selectedProductId}
            onSelectSavedProduct={handleSelectSavedProduct}
            savedProducts={savedProducts}
            onSaveProduct={handleSaveProduct}
            onDeleteSavedProduct={handleDeleteSavedProduct}
            onDuplicateProduct={handleDuplicateProduct}
            onNewBlankProduct={handleNewBlankProduct}
            onDetachSavedSelection={() => setSelectedProductId('')}
            boxes={boxes}
            boxPhotos={boxPhotos}
            boxCaptureSets={boxCaptureSets}
            photoStorageError={photoStorageError}
            onSaveBox={handleSaveBox}
            onDeleteBox={handleDeleteBox}
            settings={settings}
            onChangeSettings={setSettings}
            userPreferences={userPreferences}
            onChangeUserPreferences={setUserPreferences}
            baselineBoxId={baselineBoxId}
            onChangeBaselineBoxId={setBaselineBoxId}
            onSaveOptimization={handleSaveOptimization}
            allocations={allocations}
            onConfirmAllocation={handleConfirmAllocation}
            onUndoAllocation={handleUndoAllocation}
          />
        )}

        {activeTab === 'impact' && (
          <ImpactReportView
            savedOptimizations={savedOptimizations}
            simulationCounts={simulationCounts}
            onChangeSimulationCounts={setSimulationCounts}
            onDeleteSaved={handleDeleteSaved}
            onLoadSaved={handleLoadSaved}
            onNavigate={handleNavigate}
            allocations={allocations}
            onUndoAllocation={handleUndoAllocation}
          />
        )}

        {activeTab === 'about' && <AboutView onNavigate={handleNavigate} />}
      </main>

      {/* Footer */}
      <footer className="border-t border-[var(--border-default)] bg-[var(--bg-surface)] py-5 px-4 sm:px-6 no-print">
        <div className="max-w-7xl mx-auto space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
            <div className="flex items-center gap-3">
              <span>PackLess · Saved locally in your browser</span>
              <button
                type="button"
                onClick={() => setActiveTab('about')}
                className="text-[var(--brand-text)] hover:underline cursor-pointer"
              >
                About PackLess
              </button>
            </div>
            <span>Material and savings figures are simulated estimates.</span>
          </div>

          <div className="border-t border-[var(--border-default)] pt-4 text-center">
            <p className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">
              Developed by Nalin Tuscano
            </p>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              For Shift Hack
            </p>
          </div>
        </div>
      </footer>
    </div>
    </ThemeProvider>
  );
}

export default App;
