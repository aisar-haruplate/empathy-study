import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Trash2,
  Settings,
  History,
  Download,
  FileText,
  Printer,
  RotateCcw,
  Search,
  Edit3,
  X,
  Check,
  Eye,
  SlidersHorizontal,
  Quote,
  AlertCircle,
  Filter,
  CheckCircle2,
  GitCompare,
  Loader2,
} from 'lucide-react';
import { AssistantIcon } from '../AssistantIcon';
import { SlidingPillTabs } from '../ui/SlidingPillTabs';
import { Button, buttonClasses } from '../ui/Button';
import { lerpInt, useChartReveal } from '../../hooks/useChartReveal';
import { PebbleCalloutCard, RoundedBarChart } from '../charts/DashboardPrimitives';
import type {
  ADKOTMDimensionKey,
  CrossAnalysisFormula,
  GenericCrossAnalysisEvaluation,
  InterviewRecord,
  InterviewSession,
  SentimentPolarity,
  StatementPolarityMap,
} from '../../types';
import {
  CrossAnalysisEngine,
  DEFAULT_CROSS_ANALYSIS_FORMULAS,
  NULL_SENTINEL,
  NULL_TIER_LABEL,
  resolveTierThresholds,
  type CrossAnalysisComputedRow,
  type CrossAnalysisSlicerState,
} from '../../domain/adkotm';
import { DecodeCrudModal } from '../review/DecodeCrudModal';
import { FormulaBuilderModal } from './FormulaBuilderModal';
import { Step4ScoreDriverGrid } from '../charts/Step4ScoreDriverGrid';
import { CohortProductBreakdownPanel } from '../charts/CohortProductBreakdownPanel';
import { EmpathyMapTreeView } from './EmpathyMapTreeView';
import { Step4SentimentTab } from './Step4SentimentTab';
import {
  buildHeuristicPolarityMap,
  extractVerifiedStatements,
} from '../../lib/step4Sentiment';
import type { TraceableBreakdownItem } from '../../lib/decodeAnalytics';
import {
  ADKOTM_DIMENSION_META as DIMENSION_BADGE_COLORS,
  TIER_PALETTE,
  getTierBadgeClass,
  splitVenueLocations,
} from '../../lib/designSystem';
import {
  exportStep4ChartsZipWithEmpathyMaps,
  exportStep4DocxWithEmpathyMaps,
  exportStep4PdfWithEmpathyMaps,
  exportStep4SheetsWithEmpathyMaps,
} from '../../lib/step4Export';
import { StepExportPillBar } from '../ui/StepExportPillBar';
import { isAnalysisEligibleRecord } from '../../lib/recordEligibility';
import { isHumanVerifiedRecord } from '../../lib/adkotmCopilot';

interface Module4CrossAnalysisProps {
  records: InterviewRecord[];
  sessions: InterviewSession[];
  onUpdateRecord?: (updated: InterviewRecord) => void;
  onAddRecord?: (newRecord: InterviewRecord) => void;
  onDeleteRecord?: (id: string) => void;
  safePostJson: <T = any>(url: string, payload: any) => Promise<T>;
  onOpenAiAssistant?: () => void;
  onOpenVersionHistory?: () => void;
  onRevertFormula?: (formulaId: string) => void;
}

const INITIAL_SLICERS: CrossAnalysisSlicerState = {
  tier: 'ALL',
  FR: 'ALL',
  IL: 'ALL',
  AW: 'ALL',
  PP: 'ALL',
  hideNulls: false,
  search: '',
  signalFilter: null,
};

function loadSavedFormulas(): CrossAnalysisFormula[] {
  try {
    const saved = localStorage.getItem('empathy_cross_analysis_formulas');
    if (saved) {
      const parsed: CrossAnalysisFormula[] = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const hasSpending = parsed.some((f) => f.id === 'spending_power');
        return hasSpending ? parsed : [DEFAULT_CROSS_ANALYSIS_FORMULAS[0], ...parsed];
      }
    }
  } catch (e) {
    console.warn('Could not load cached formulas', e);
  }
  return DEFAULT_CROSS_ANALYSIS_FORMULAS;
}

export const Module4CrossAnalysis: React.FC<Module4CrossAnalysisProps> = ({
  records,
  sessions,
  onUpdateRecord,
  onAddRecord,
  onDeleteRecord,
  safePostJson,
  onOpenAiAssistant,
  onOpenVersionHistory,
}) => {
  // Formula CRUD State (persisted & synced via localStorage)
  const [formulas, setFormulas] = useState<CrossAnalysisFormula[]>(loadSavedFormulas);
  const [activeFormulaId, setActiveFormulaId] = useState<string>('spending_power');
  const activeFormula =
    formulas.find((f) => f.id === activeFormulaId) || formulas[0] || DEFAULT_CROSS_ANALYSIS_FORMULAS[0];

  // Re-sync formulas when updated from AI Copilot or Version Control Modal
  useEffect(() => {
    const handleSync = (evt?: Event) => {
      const updated = loadSavedFormulas();
      setFormulas(updated);
      const customEvt = evt as CustomEvent<{ activeFormulaId?: string }> | undefined;
      const requestedId =
        customEvt?.detail?.activeFormulaId ||
        (typeof window !== 'undefined' ? window.localStorage.getItem('empathy_active_formula_id') : null);
      if (requestedId && updated.some((f) => f.id === requestedId)) {
        setActiveFormulaId(requestedId);
      }
    };
    window.addEventListener('empathy_formulas_updated', handleSync);
    window.addEventListener('storage', handleSync);
    return () => {
      window.removeEventListener('empathy_formulas_updated', handleSync);
      window.removeEventListener('storage', handleSync);
    };
  }, []);

  // Modals & Drawers
  const [isFormulaModalOpen, setIsFormulaModalOpen] = useState(false);
  const [formulaToEdit, setFormulaToEdit] = useState<CrossAnalysisFormula | null>(null);
  const [isCrudModalOpen, setIsCrudModalOpen] = useState(false);
  const [crudRecordToEdit, setCrudRecordToEdit] = useState<InterviewRecord | null>(null);
  const [evidenceRowId, setEvidenceRowId] = useState<string | null>(null);

  // Manual Tier Override Modal
  const [overrideRow, setOverrideRow] = useState<CrossAnalysisComputedRow | null>(null);
  const [overrideTier, setOverrideTier] = useState<string>('');
  const [overrideJustification, setOverrideJustification] = useState<string>('');

  // Interactive Slicers, Formula Driver Scope Toggle & Step 4 Sub-View (Sentiment & Polarity | Cross-Analysis | Empathy Map)
  const [slicers, setSlicers] = useState<CrossAnalysisSlicerState>(INITIAL_SLICERS);
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [step4View, setStep4View] = useState<'sentiment' | 'matrix' | 'empathy_map'>('sentiment');
  const [isExportingBannerPdf, setIsExportingBannerPdf] = useState(false);

  // Session-cached batched Gemini Polarity Map + persisted inline manual overrides
  const [aiPolarityCache, setAiPolarityCache] = useState<StatementPolarityMap>(() => {
    try {
      if (typeof window === 'undefined' || !window.sessionStorage) return {};
      const raw = window.sessionStorage.getItem('empathy_step4_polarity_cache_v1');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [manualPolarityOverrides, setManualPolarityOverrides] = useState<StatementPolarityMap>(() => {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return {};
      const raw = window.localStorage.getItem('empathy_step4_polarity_overrides_v1');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [isScoringSentiment, setIsScoringSentiment] = useState(false);
  const scoredIdsRef = React.useRef<Set<string>>(new Set());

  const visibleDimensions = useMemo<readonly ADKOTMDimensionKey[]>(
    () =>
      showAllCategories
        ? (['O', 'A', 'K', 'D', 'T', 'M'] as const)
        : activeFormula.dimensions,
    [showAllCategories, activeFormula.dimensions]
  );

  // Strictly Human Verified records feed Step 4 Cross-Analysis
  const allAnalysisEligible = useMemo(
    () => records.filter((r) => (r.transcript || r.cleanedTranscript) && isAnalysisEligibleRecord(r)),
    [records]
  );
  const eligibleRecords = useMemo(
    () => allAnalysisEligible.filter(isHumanVerifiedRecord),
    [allAnalysisEligible]
  );
  const pendingVerificationCount = allAnalysisEligible.length - eligibleRecords.length;

  // All verified ADKOTM statements for single-pass batched polarity scoring
  const verifiedStatements = useMemo(
    () => extractVerifiedStatements(eligibleRecords),
    [eligibleRecords]
  );

  // Zero-latency calibrated baseline merged with Gemini session cache & inline user overrides
  const polarityMap = useMemo<StatementPolarityMap>(() => {
    const base = buildHeuristicPolarityMap(eligibleRecords);
    return {
      ...base,
      ...aiPolarityCache,
      ...manualPolarityOverrides,
    };
  }, [eligibleRecords, aiPolarityCache, manualPolarityOverrides]);

  const aiScoredCount = useMemo(
    () => Object.values(aiPolarityCache).filter((r) => r.source === 'gemini').length,
    [aiPolarityCache]
  );

  const manualOverrideCount = useMemo(
    () => Object.keys(manualPolarityOverrides).length,
    [manualPolarityOverrides]
  );

  // Single-pass batched Gemini scoring for any unscored verified quote IDs (cached in sessionStorage)
  useEffect(() => {
    if (verifiedStatements.length === 0) return;
    const unscored = verifiedStatements.filter(
      (s) => !aiPolarityCache[s.quoteId] && !scoredIdsRef.current.has(s.quoteId)
    );
    if (unscored.length === 0) return;

    unscored.forEach((s) => scoredIdsRef.current.add(s.quoteId));
    let cancelled = false;
    setIsScoringSentiment(true);

    safePostJson<{ success: boolean; results?: StatementPolarityMap }>(
      '/api/cross-analysis/sentiment',
      {
        statements: unscored,
        records: eligibleRecords,
      }
    )
      .then((resp) => {
        if (cancelled || !resp?.results) return;
        setAiPolarityCache((prev) => {
          const next = { ...prev, ...resp.results };
          try {
            window.sessionStorage.setItem('empathy_step4_polarity_cache_v1', JSON.stringify(next));
          } catch {
            // ignore storage quota
          }
          return next;
        });
      })
      .catch((err) => {
        console.warn('[Step 4 Sentiment] Batch scoring skipped (heuristic baseline active):', err);
      })
      .finally(() => {
        if (!cancelled) setIsScoringSentiment(false);
      });

    return () => {
      cancelled = true;
    };
  }, [verifiedStatements, aiPolarityCache, eligibleRecords, safePostJson]);

  const handleOverridePolarity = (
    quoteId: string,
    nextPolarity: SentimentPolarity,
    currentDriverNote: string
  ) => {
    setManualPolarityOverrides((prev) => {
      const next: StatementPolarityMap = {
        ...prev,
        [quoteId]: {
          quoteId,
          polarity: nextPolarity,
          driverNote: currentDriverNote,
          source: 'manual',
        },
      };
      try {
        window.localStorage.setItem('empathy_step4_polarity_overrides_v1', JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      // Keep R&D product-brief endpoint synced with manual edits
      safePostJson('/api/export/product-brief', {
        records: eligibleRecords,
        polarityMap: { ...polarityMap, ...next },
      }).catch(() => {});
      return next;
    });
  };

  const handleResetManualOverrides = () => {
    setManualPolarityOverrides({});
    try {
      window.localStorage.removeItem('empathy_step4_polarity_overrides_v1');
    } catch {
      // ignore
    }
    safePostJson('/api/export/product-brief', {
      records: eligibleRecords,
      polarityMap: { ...buildHeuristicPolarityMap(eligibleRecords), ...aiPolarityCache },
    }).catch(() => {});
  };

  // Deterministic Cross-Analysis Engine
  const engine = useMemo(() => new CrossAnalysisEngine(sessions), [sessions]);

  // All computed rows for active formula
  const allComputedRows = useMemo(
    () => engine.evaluateAll(eligibleRecords, activeFormula),
    [engine, eligibleRecords, activeFormula]
  );

  // Filtered rows via slicer bar
  const filteredRows = useMemo(
    () => engine.filterRows(allComputedRows, slicers),
    [engine, allComputedRows, slicers]
  );

  // Selected row for Source Evidence Drawer
  const activeEvidenceRow = useMemo(
    () => (evidenceRowId ? allComputedRows.find((r) => r.record.id === evidenceRowId) || null : null),
    [allComputedRows, evidenceRowId]
  );

  // Unique slicer options derived from verified records
  const slicerOptions = useMemo(() => {
    const collect = (fn: (r: CrossAnalysisComputedRow) => string | null) => {
      const vals = new Set<string>();
      let hasNull = false;
      for (const r of allComputedRows) {
        const v = fn(r);
        if (v === null) hasNull = true;
        else vals.add(v);
      }
      return { values: Array.from(vals).sort(), hasNull };
    };
    const collectVenues = () => {
      const vals = new Set<string>();
      let hasNull = false;
      for (const r of allComputedRows) {
        if (r.signals.IL === null) {
          hasNull = true;
        } else {
          for (const v of splitVenueLocations(r.signals.IL)) {
            vals.add(v);
          }
        }
      }
      return { values: Array.from(vals).sort(), hasNull };
    };
    return {
      FR: collect((r) => r.signals.FR),
      IL: collectVenues(),
      AW: collect((r) => r.signals.AW),
      PP: collect((r) => r.signals.PP),
    };
  }, [allComputedRows]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (slicers.tier !== 'ALL') n++;
    if (slicers.FR !== 'ALL') n++;
    if (slicers.IL !== 'ALL') n++;
    if (slicers.AW !== 'ALL') n++;
    if (slicers.PP !== 'ALL') n++;
    if (slicers.hideNulls) n++;
    if (slicers.search.trim()) n++;
    if (slicers.signalFilter) n++;
    return n;
  }, [slicers]);

  // Tier Color Map & Thresholds
  const tierThresholds = useMemo(() => resolveTierThresholds(activeFormula), [activeFormula]);
  const tierColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    activeFormula.outputTiers.forEach((tier, idx) => {
      map[tier] = TIER_PALETTE[idx % TIER_PALETTE.length].bar;
    });
    return map;
  }, [activeFormula]);

  // KPI counts (reflects non-tier slicers or full filtered set cleanly)
  const kpiBaseRows = useMemo(
    () => engine.filterRows(allComputedRows, { ...slicers, tier: 'ALL' }),
    [engine, allComputedRows, slicers]
  );

  // Horizontal Bar Distributions (computed from filteredRows so every slicer cross-filters charts)
  const tierDistribution = useMemo(
    () =>
      engine.computeDistribution(filteredRows, (r) => r.tier, {
        hideNulls: slicers.hideNulls,
        nullLabel: NULL_TIER_LABEL,
        orderedKeys: activeFormula.outputTiers,
        colorMap: tierColorMap,
      }),
    [engine, filteredRows, slicers.hideNulls, activeFormula.outputTiers, tierColorMap]
  );

  // Filtered InterviewRecords fed live into the shared 6-card ADKOTM Category Charts suite
  const filteredInterviewRecords = useMemo(
    () => filteredRows.map((r) => r.record),
    [filteredRows]
  );

  const step4RevealKey = `${activeFormula.id}-${slicers.tier}-${slicers.FR}-${slicers.IL}-${slicers.AW}-${slicers.PP}-${slicers.signalFilter?.label || ''}-${slicers.search}-${slicers.hideNulls}-${filteredRows.length}`;
  const { ref: avgRevealRef, progress: step4Progress } = useChartReveal(
    step4RevealKey,
    { durationMs: 700 }
  );
  const { ref: matrixRevealRef, rowProgress: step4RowProgress } = useChartReveal(
    `matrix-${step4RevealKey}`,
    { durationMs: 700, staggerTailMs: 260 }
  );

  const handleSelectAdkotmChartItem = (item: TraceableBreakdownItem) => {
    const valKey = item.key === '__null__' ? NULL_SENTINEL : item.label;
    if (item.dimension === 'D' && item.fieldKey === 'familyRole') {
      setSlicers((prev) => ({ ...prev, FR: prev.FR === valKey ? 'ALL' : valKey }));
      return;
    }
    if (item.dimension === 'M') {
      setSlicers((prev) => ({ ...prev, IL: prev.IL === valKey ? 'ALL' : valKey }));
      return;
    }
    if (item.dimension === 'K' && item.fieldKey === 'awarenessLevel') {
      setSlicers((prev) => ({ ...prev, AW: prev.AW === valKey ? 'ALL' : valKey }));
      return;
    }
    if (item.dimension === 'O' && item.fieldKey === 'productsPurchased') {
      setSlicers((prev) => ({ ...prev, PP: prev.PP === valKey ? 'ALL' : valKey }));
      return;
    }
    if (item.key !== '__null__') {
      const shortCodeMap: Record<string, string> = {
        familyRole: 'FR',
        residentialLocation: 'RL',
        productsPurchased: 'PP',
        brandPreferences: 'PP1',
        awarenessLevel: 'AW',
        interviewLocation: 'IL',
      };
      const shortCode = shortCodeMap[item.fieldKey] || item.dimension;
      setSlicers((prev) => {
        const isSame =
          prev.signalFilter?.dimension === item.dimension &&
          prev.signalFilter?.label.toLowerCase() === item.label.toLowerCase();
        return {
          ...prev,
          signalFilter: isSame
            ? null
            : {
                dimension: item.dimension,
                fieldKey: item.fieldKey,
                shortCode,
                label: item.label,
              },
        };
      });
    }
  };

  // Active breakdown filter pill descriptor for the Interactive Slicers bar
  const activeBreakdownPill = useMemo(() => {
    if (slicers.signalFilter) {
      return {
        label: slicers.signalFilter.label,
        tag: slicers.signalFilter.shortCode,
        onClear: () => setSlicers((prev) => ({ ...prev, signalFilter: null })),
      };
    }
    if (slicers.IL !== 'ALL' && slicers.IL !== NULL_SENTINEL) {
      return {
        label: slicers.IL,
        tag: 'M',
        onClear: () => setSlicers((prev) => ({ ...prev, IL: 'ALL' })),
      };
    }
    if (slicers.FR !== 'ALL' && slicers.FR !== NULL_SENTINEL) {
      return {
        label: slicers.FR,
        tag: 'FR',
        onClear: () => setSlicers((prev) => ({ ...prev, FR: 'ALL' })),
      };
    }
    if (slicers.AW !== 'ALL' && slicers.AW !== NULL_SENTINEL) {
      return {
        label: slicers.AW,
        tag: 'AW',
        onClear: () => setSlicers((prev) => ({ ...prev, AW: 'ALL' })),
      };
    }
    if (slicers.PP !== 'ALL' && slicers.PP !== NULL_SENTINEL) {
      return {
        label: slicers.PP,
        tag: 'PP',
        onClear: () => setSlicers((prev) => ({ ...prev, PP: 'ALL' })),
      };
    }
    return null;
  }, [slicers]);

  // Persist formula changes & broadcast update event
  const persistFormulas = (next: CrossAnalysisFormula[]) => {
    try {
      localStorage.setItem('empathy_cross_analysis_formulas', JSON.stringify(next));
      window.dispatchEvent(new Event('empathy_formulas_updated'));
    } catch (e) {
      console.warn('LocalStorage save error:', e);
    }
  };

  const handleSaveFormula = (saved: CrossAnalysisFormula) => {
    setFormulas((prev) => {
      const idx = prev.findIndex((f) => f.id === saved.id);
      const next = idx !== -1 ? prev.map((f, i) => (i === idx ? saved : f)) : [...prev, saved];
      persistFormulas(next);
      return next;
    });
    setActiveFormulaId(saved.id);
    setSlicers((prev) => ({ ...prev, tier: 'ALL' }));
  };

  const handleDeleteFormula = (formulaId: string) => {
    if (formulaId === 'spending_power') return;
    const target = formulas.find((f) => f.id === formulaId);
    if (!confirm(`Delete formula "${target?.name || formulaId}"?`)) return;

    setFormulas((prev) => {
      const next = prev.filter((f) => f.id !== formulaId);
      persistFormulas(next);
      return next;
    });
    if (activeFormulaId === formulaId) {
      setActiveFormulaId('spending_power');
      setSlicers((prev) => ({ ...prev, tier: 'ALL' }));
    }
  };

  // Manual Tier Override Handlers
  const handleOpenOverride = (row: CrossAnalysisComputedRow) => {
    setOverrideRow(row);
    setOverrideTier(row.tier || NULL_SENTINEL);
    setOverrideJustification(row.evaluation.justification || row.breakdownText);
  };

  const handleSaveOverride = (resetToFormula = false) => {
    if (!overrideRow || !onUpdateRecord) {
      setOverrideRow(null);
      return;
    }

    const matching = overrideRow.record;
    const nextEval: GenericCrossAnalysisEvaluation = resetToFormula
      ? {
          ...overrideRow.evaluation,
          isManualOverride: false,
          evaluatedAt: new Date().toISOString(),
        }
      : {
          ...overrideRow.evaluation,
          tier: overrideTier === NULL_SENTINEL ? null : overrideTier,
          justification: overrideJustification.trim() || overrideRow.breakdownText,
          isManualOverride: true,
          evaluatedAt: new Date().toISOString(),
        };

    const updatedRec: InterviewRecord = {
      ...matching,
      crossAnalysisEvaluations: {
        ...(matching.crossAnalysisEvaluations || {}),
        [activeFormula.id]: nextEval,
      },
    };

    if (activeFormula.id === 'spending_power') {
      const recomputedRow = engine.evaluateRecord(updatedRec, activeFormula);
      updatedRec.spendingPower = engine.toSpendingPowerAnalysis(recomputedRow);
    }

    onUpdateRecord(updatedRec);
    setOverrideRow(null);
  };

  // Build export-ready records synced with current formula scores/tiers
  const getExportSyncedRecords = (): InterviewRecord[] => {
    const spendingFormula =
      formulas.find((f) => f.id === 'spending_power') || DEFAULT_CROSS_ANALYSIS_FORMULAS[0];

    return eligibleRecords.map((rec) => {
      const activeRow = allComputedRows.find((r) => r.record.id === rec.id);
      const spRow =
        activeFormula.id === 'spending_power' && activeRow
          ? activeRow
          : engine.evaluateRecord(rec, spendingFormula);

      return {
        ...rec,
        spendingPower: engine.toSpendingPowerAnalysis(spRow),
        crossAnalysisEvaluations: {
          ...(rec.crossAnalysisEvaluations || {}),
          ...(activeRow ? { [activeFormula.id]: activeRow.evaluation } : {}),
        },
      };
    });
  };

  const handleExportPDF = async () => {
    if (isExportingBannerPdf) return;
    setIsExportingBannerPdf(true);
    try {
      await exportStep4PdfWithEmpathyMaps(
        getExportSyncedRecords(),
        formulas,
        activeFormula,
        polarityMap
      );
    } finally {
      setIsExportingBannerPdf(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Step 4 Top Synthesis Hero Card (Clean & Focused Across All 3 Tabs) */}
      <div className="bg-[#F2F5F3] dark:bg-[#161B19] rounded-[32px] p-5 sm:p-7 shadow-sm space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-12 h-12 rounded-2xl border-0 bg-[#EAF1FA] text-[#528BCA] dark:bg-[#22d3ee]/10 dark:text-[#22d3ee] flex items-center justify-center shrink-0">
              <GitCompare className="w-6 h-6" />
            </div>
            <div className="flex items-center gap-3 flex-wrap min-w-0">
              <h2 className="font-heading text-2xl sm:text-[32px] leading-tight font-medium text-[#1C1B1F] dark:text-[#F8FAFC] tracking-[-0.01em] whitespace-nowrap shrink-0">
                Step 4: Cross-Analysis
              </h2>
              <span className="px-3.5 py-1 rounded-full text-xs font-semibold border-0 bg-[#E8F6F2] text-[#2F7A6B] dark:bg-[#4ade80]/15! dark:text-[#4ade80]! tabular-nums whitespace-nowrap shrink-0">
                {eligibleRecords.length} Verified
              </span>
              {pendingVerificationCount > 0 && (
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold border-0 bg-[#FDF7E2] text-[#8F6D0A] dark:bg-[#facc15]/15! dark:text-[#facc15]! whitespace-nowrap shrink-0">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {pendingVerificationCount} pending Step 3 verification
                </span>
              )}
            </div>
          </div>

          {/* Global Synthesis Action: AI Copilot */}
          {onOpenAiAssistant && (
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="mint"
                size="md"
                className="h-10 px-4 text-sm font-medium border-0"
                onClick={onOpenAiAssistant}
              >
                <AssistantIcon className="w-4 h-4" />
                AI Copilot
              </Button>
            </div>
          )}
        </div>

        <p className="w-full max-w-none text-sm sm:text-base text-[#444846] dark:text-[#94A3B8] leading-relaxed">
          Synthesize verified ADKOTM interviews across statement-level Sentiment &amp; Polarity, multi-dimensional Cross-Analysis scoring models, and Role-Based Empathy Maps.
        </p>
      </div>

      {/* Step 4 Completion Status Card */}
      {eligibleRecords.length > 0 && (
        <div className="bg-[#DDF3ED] rounded-[32px] p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-full bg-[#4FA896] text-white flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xl font-heading font-medium text-[#133830] flex items-center gap-2 flex-wrap">
                <span>Step 4 Complete</span>
                <span className="text-xs font-medium px-3 py-0.5 rounded-full bg-[#96D6C7]/60 text-[#133830] tabular-nums">
                  {eligibleRecords.length} Verified Interviews Scored · {activeFormula.name}
                </span>
              </div>
              <p className="text-base text-[#133830]/90 mt-1 leading-relaxed">
                All verified interviews are scored and cross-filtered live. Export your decision dossier in CSV, Word, or PDF anytime.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isExportingBannerPdf}
            onClick={handleExportPDF}
            className="md3-btn-primary inline-flex items-center gap-2 px-6 py-2.5 cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-60"
          >
            {isExportingBannerPdf ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Printer className="w-4 h-4" />
            )}
            <span>{isExportingBannerPdf ? 'Exporting PDF...' : 'Export Report (PDF)'}</span>
          </button>
        </div>
      )}

      {/* Step 4 View Switcher + Export Step 4 Toolbar */}
      {eligibleRecords.length > 0 && (
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="overflow-x-auto no-scrollbar max-w-full">
            <SlidingPillTabs
              ariaLabel="Step 4 workspace view"
              size="md"
              value={step4View}
              onChange={(val) => setStep4View(val as 'sentiment' | 'matrix' | 'empathy_map')}
              items={[
                { value: 'sentiment', label: 'Sentiment & Polarity' },
                { value: 'matrix', label: 'Cross-Analysis & Decision Matrix' },
                { value: 'empathy_map', label: 'Empathy Map & Awareness Tree' },
              ]}
            />
          </div>

          <StepExportPillBar
            label="Export Step 4"
            disabled={eligibleRecords.length === 0}
            onExportSheets={() =>
              exportStep4SheetsWithEmpathyMaps(
                getExportSyncedRecords(),
                formulas,
                activeFormula,
                polarityMap
              )
            }
            onExportWord={() =>
              exportStep4DocxWithEmpathyMaps(
                getExportSyncedRecords(),
                formulas,
                activeFormula,
                polarityMap
              )
            }
            onExportPdf={() =>
              exportStep4PdfWithEmpathyMaps(
                getExportSyncedRecords(),
                formulas,
                activeFormula,
                polarityMap
              )
            }
            onExportChartsZip={() =>
              exportStep4ChartsZipWithEmpathyMaps(
                getExportSyncedRecords(),
                activeFormula,
                polarityMap
              )
            }
          />
        </div>
      )}

      {/* Empty State */}
      {eligibleRecords.length === 0 ? (
        <div className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] mx-auto flex items-center justify-center text-[#528BCA]">
            <SlidersHorizontal className="w-5 h-5" />
          </div>
          <h3 className="font-heading text-base font-bold text-[#1B2420]">
            No Verified Interviews Ready for Cross-Analysis
          </h3>
          <p className="text-sm text-[#4F5E57] max-w-md mx-auto">
            Verify at least one interview in Step 3 (Decode &amp; Review) so its coded ADKOTM signals can feed into Step 4 formulas.
          </p>
          {onAddRecord && (
            <button
              type="button"
              onClick={() => {
                setCrudRecordToEdit(null);
                setIsCrudModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-[#528BCA] text-white hover:bg-[#3F78B5] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Manual Record
            </button>
          )}
        </div>
      ) : step4View === 'empathy_map' ? (
        <EmpathyMapTreeView records={eligibleRecords} />
      ) : (
        <>
          {/* Shared Interactive Slicer Bar (live-filters both Sentiment & Polarity and Cross-Analysis tabs) */}
          <div className="border-0 bg-[#F2F5F3] dark:bg-[#222926] rounded-3xl shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Filter className="w-4 h-4 text-[#528BCA]" />
                <span className="font-heading text-sm font-semibold tracking-tight text-[#1E293B]">
                  Interactive Slicers
                </span>
                <span className="text-[13px] font-normal text-[#64748B] tabular-nums">
                  Showing {filteredRows.length} of {allComputedRows.length} interviews
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeBreakdownPill && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border-0 bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]!">
                    <span>
                      Filtered by: <strong className="font-bold">{activeBreakdownPill.label}</strong>{' '}
                      <span className="text-[#528BCA] dark:text-[#7FB3EB]!">[{activeBreakdownPill.tag}]</span>
                    </span>
                    <button
                      type="button"
                      onClick={activeBreakdownPill.onClear}
                      aria-label={`Clear ${activeBreakdownPill.label} filter`}
                      className="p-0.5 rounded-full hover:bg-[#DCE8F7] dark:hover:bg-[#528BCA]/30 text-[#356399] dark:text-[#7FB3EB]! cursor-pointer transition-colors"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setSlicers((prev) => ({ ...prev, hideNulls: !prev.hideNulls }))}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                    slicers.hideNulls
                      ? 'bg-[#528BCA] text-white border-[#528BCA]'
                      : 'bg-[#FDFCF8] text-[#4F5E57] border-[#D4DFD9] hover:bg-[#E7ECE9]'
                  }`}
                >
                  {slicers.hideNulls && <Check className="w-3 h-3" />}
                  Hide Nulls
                </button>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSlicers(INITIAL_SLICERS)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#FDF3C7] text-[#735907] border border-[#F7D147] hover:bg-[#F7D147]/40 cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Filters ({activeFilterCount})
                  </button>
                )}
              </div>
            </div>

            <div
              className={`grid grid-cols-1 sm:grid-cols-2 ${
                step4View === 'matrix' ? 'lg:grid-cols-6' : 'lg:grid-cols-5'
              } gap-2.5`}
            >
              {/* Tier Slicer (Cross-Analysis Matrix only) */}
              {step4View === 'matrix' && (
                <select
                  aria-label="Filter by Tier"
                  value={slicers.tier}
                  onChange={(e) => setSlicers((prev) => ({ ...prev, tier: e.target.value }))}
                  className="px-3 py-2 rounded-xl border border-[#D4DFD9] bg-[#FDFCF8] text-xs font-medium text-[#1B2420] focus:outline-none focus:border-[#528BCA]"
                >
                  <option value="ALL">Tier: All</option>
                  {activeFormula.outputTiers.map((t) => (
                    <option key={t} value={t}>
                      Tier: {t}
                    </option>
                  ))}
                  <option value={NULL_SENTINEL}>Tier: {NULL_TIER_LABEL}</option>
                </select>
              )}

              {/* Family Role Slicer */}
              <select
                aria-label="Filter by Family Role"
                value={slicers.FR}
                onChange={(e) => setSlicers((prev) => ({ ...prev, FR: e.target.value }))}
                className="px-3 py-2 rounded-xl border border-[#D4DFD9] bg-[#FDFCF8] text-xs font-medium text-[#1B2420] focus:outline-none focus:border-[#528BCA]"
              >
                <option value="ALL">Family Role [FR]: All</option>
                {slicerOptions.FR.values.map((v) => (
                  <option key={v} value={v}>
                    FR: {v}
                  </option>
                ))}
                {slicerOptions.FR.hasNull && <option value={NULL_SENTINEL}>FR: Unstated (null)</option>}
              </select>

              {/* Venue Slicer */}
              <select
                aria-label="Filter by Venue"
                value={slicers.IL}
                onChange={(e) => setSlicers((prev) => ({ ...prev, IL: e.target.value }))}
                className="px-3 py-2 rounded-xl border border-[#D4DFD9] bg-[#FDFCF8] text-xs font-medium text-[#1B2420] focus:outline-none focus:border-[#528BCA]"
              >
                <option value="ALL">Venue [IL]: All</option>
                {slicerOptions.IL.values.map((v) => (
                  <option key={v} value={v}>
                    IL: {v}
                  </option>
                ))}
                {slicerOptions.IL.hasNull && <option value={NULL_SENTINEL}>IL: Unstated (null)</option>}
              </select>

              {/* Awareness Slicer */}
              <select
                aria-label="Filter by Awareness"
                value={slicers.AW}
                onChange={(e) => setSlicers((prev) => ({ ...prev, AW: e.target.value }))}
                className="px-3 py-2 rounded-xl border border-[#D4DFD9] bg-[#FDFCF8] text-xs font-medium text-[#1B2420] focus:outline-none focus:border-[#528BCA]"
              >
                <option value="ALL">Awareness [AW]: All</option>
                {slicerOptions.AW.values.map((v) => (
                  <option key={v} value={v}>
                    AW: {v}
                  </option>
                ))}
                {slicerOptions.AW.hasNull && <option value={NULL_SENTINEL}>AW: Unstated (null)</option>}
              </select>

              {/* Product Category Slicer */}
              <select
                aria-label="Filter by Product Category"
                value={slicers.PP}
                onChange={(e) => setSlicers((prev) => ({ ...prev, PP: e.target.value }))}
                className="px-3 py-2 rounded-xl border border-[#D4DFD9] bg-[#FDFCF8] text-xs font-medium text-[#1B2420] focus:outline-none focus:border-[#528BCA]"
              >
                <option value="ALL">Product [PP]: All</option>
                {slicerOptions.PP.values.map((v) => (
                  <option key={v} value={v}>
                    PP: {v}
                  </option>
                ))}
                {slicerOptions.PP.hasNull && <option value={NULL_SENTINEL}>PP: Unstated (null)</option>}
              </select>

              {/* Quick Search */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#4F5E57] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={slicers.search}
                  onChange={(e) => setSlicers((prev) => ({ ...prev, search: e.target.value }))}
                  placeholder="Search participant or signal..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-[#D4DFD9] bg-[#FDFCF8] text-xs text-[#1B2420] focus:outline-none focus:border-[#528BCA]"
                />
              </div>
            </div>
          </div>

          {step4View === 'sentiment' ? (
            <Step4SentimentTab
              records={filteredInterviewRecords}
              polarityMap={polarityMap}
              isScoringAi={isScoringSentiment}
              aiScoredCount={aiScoredCount}
              manualOverrideCount={manualOverrideCount}
              onOverridePolarity={handleOverridePolarity}
              onResetManualOverrides={handleResetManualOverrides}
            />
          ) : (
            <>
              {/* Sleek Glassmorphic Formula Model Control Bar (Strictly Inside Cross-Analysis & Decision Matrix) */}
              <div className="bg-white/95 dark:bg-[#1A201D]/95 backdrop-blur-sm rounded-3xl border-0 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.34)] p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {/* Left / Main Row: Active Model Pills */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-heading text-sm font-semibold text-[#64748B] dark:text-[#94A3B8] mr-0.5">
                      Active Model:
                    </span>
                    {formulas.map((f) => {
                      const isActive = f.id === activeFormula.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => {
                            setActiveFormulaId(f.id);
                            setSlicers((prev) => ({ ...prev, tier: 'ALL' }));
                          }}
                          className={buttonClasses(
                            isActive ? 'primary' : 'secondary',
                            'md',
                            'min-h-[38px] h-auto px-3.5 py-1.5 text-xs sm:text-sm font-semibold border-0'
                          )}
                        >
                          <span>{f.name}</span>
                          <span
                            className={`tabular-nums text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                              isActive
                                ? 'bg-white/20 text-white'
                                : 'bg-[#F2F5F3] dark:bg-white/[0.06] text-[#64748B] dark:text-[#94A3B8]'
                            }`}
                          >
                            {f.code}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Right Action Group: + Add Formula, Configure, Delete (if custom), Revert History */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0 ml-auto">
                    <Button
                      variant="primary"
                      size="md"
                      className="h-9 px-3.5 text-xs sm:text-sm font-semibold border-0"
                      onClick={() => {
                        setFormulaToEdit(null);
                        setIsFormulaModalOpen(true);
                      }}
                    >
                      <Plus className="w-4 h-4" />
                      Add Formula
                    </Button>
                    <Button
                      variant="secondary"
                      size="md"
                      className="h-9 px-3.5 text-xs sm:text-sm font-medium border-0"
                      onClick={() => {
                        setFormulaToEdit(activeFormula);
                        setIsFormulaModalOpen(true);
                      }}
                    >
                      <Settings className="w-4 h-4 text-[#528BCA]" />
                      Configure
                    </Button>
                    {activeFormula.id !== 'spending_power' && (
                      <Button
                        variant="destructive"
                        size="md"
                        className="h-9 px-3.5 text-xs sm:text-sm font-medium border-0"
                        onClick={() => handleDeleteFormula(activeFormula.id)}
                      >
                        <Trash2 className="w-4 h-4" />
                        Delete
                      </Button>
                    )}
                    {onOpenVersionHistory && (
                      <Button
                        variant="secondary"
                        size="md"
                        className="h-9 px-3.5 text-xs sm:text-sm font-medium border-0"
                        onClick={onOpenVersionHistory}
                      >
                        <History className="w-4 h-4" />
                        Revert History
                      </Button>
                    )}
                  </div>
                </div>

                {/* Active Model Rationale */}
                <p className="text-xs sm:text-sm text-[#4F5E57] dark:text-[#94A3B8] leading-relaxed pt-2.5 border-t border-[#E6ECE9] dark:border-white/[0.06]">
                  {activeFormula.description}
                </p>
              </div>

              {/* Interactive Tier KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {activeFormula.outputTiers.map((tier, idx) => {
                  const count = kpiBaseRows.filter((r) => r.tier === tier).length;
                  const statedTotal = kpiBaseRows.filter((r) => r.tier !== null).length;
                  const validPct = statedTotal > 0 ? Math.round((count / statedTotal) * 100) : 0;
                  const style = TIER_PALETTE[idx % TIER_PALETTE.length];
                  const isSelected = slicers.tier === tier;
                  const minPts = tierThresholds[idx] ?? 0;

                  return (
                    <button
                      key={tier}
                      type="button"
                      onClick={() =>
                        setSlicers((prev) => ({ ...prev, tier: prev.tier === tier ? 'ALL' : tier }))
                      }
                      className={`text-left p-5 rounded-3xl border-0 shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md cursor-pointer ${
                        isSelected
                          ? 'bg-[#DCE8F7]/75 ring-2 ring-[#528BCA]/45'
                          : 'bg-white dark:bg-[#1A201D]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: style.bar }}
                        />
                        <span className="text-[11px] tabular-nums text-[#4F5E57]">≥ {minPts} pts</span>
                      </div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="font-heading text-2xl font-bold text-[#1B2420]">{count}</span>
                        <span className="text-xs tabular-nums text-[#4F5E57]">{validPct}% valid</span>
                      </div>
                      <div className="mt-1 text-xs font-semibold text-[#1B2420] leading-snug break-words">
                        {tier}
                      </div>
                    </button>
                  );
                })}

                {/* Null / Insufficient Signals KPI Card */}
                {(() => {
                  const nullCount = kpiBaseRows.filter((r) => r.tier === null).length;
                  const total = kpiBaseRows.length;
                  const pct = total > 0 ? Math.round((nullCount / total) * 100) : 0;
                  const isSelected = slicers.tier === NULL_SENTINEL;
                  return (
                    <button
                      type="button"
                      onClick={() =>
                        setSlicers((prev) => ({
                          ...prev,
                          tier: prev.tier === NULL_SENTINEL ? 'ALL' : NULL_SENTINEL,
                          hideNulls: prev.tier === NULL_SENTINEL ? prev.hideNulls : false,
                        }))
                      }
                      className={`text-left p-5 rounded-3xl border-0 shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md cursor-pointer ${
                        isSelected
                          ? 'bg-[#DCE8F7]/75 ring-2 ring-[#528BCA]/45'
                          : 'bg-[#F2F5F3] dark:bg-[#222926]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#9BA8A2] shrink-0" />
                        <span className="text-[11px] tabular-nums text-[#4F5E57]">&lt; 2 dims</span>
                      </div>
                      <div className="mt-2 flex items-baseline gap-2">
                        <span className="font-heading text-2xl font-bold text-[#1B2420]">{nullCount}</span>
                        <span className="text-xs tabular-nums text-[#4F5E57]">{pct}% of all</span>
                      </div>
                      <div className="mt-1 text-xs font-semibold text-[#4F5E57] leading-snug">
                        {NULL_TIER_LABEL}
                      </div>
                    </button>
                  );
                })()}
              </div>

          {/* Primary 2/3 Rounded-Bar Chart + 1/3 Organic Pebble Quick-Filter / Formula Callout */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2">
              <RoundedBarChart
                title={`${activeFormula.name} · Tier Distribution`}
                subtitle="Click any 12px-radius bar to cross-filter the ADKOTM charts and Decision Matrix below."
                revealKey={step4RevealKey}
                data={tierDistribution.items.map((d, idx) => ({
                  key: d.valueKey,
                  label: d.label,
                  value: d.count,
                  interviewCount: d.count,
                  percentage: d.isNull ? d.totalPct : d.validPct,
                  color: d.color || TIER_PALETTE[idx % TIER_PALETTE.length].bar,
                }))}
                activeKey={slicers.tier}
                onSelectBar={(key) => setSlicers((prev) => ({ ...prev, tier: key }))}
                valueSuffix=" interviews"
              />
            </div>

            <div ref={avgRevealRef} className="flex flex-col">
              <PebbleCalloutCard
                badge={`${activeFormula.code} · Active Model`}
              title={`Avg Score: ${(() => {
                const scored = filteredRows.filter((r) => typeof r.evaluation.score === 'number');
                if (scored.length === 0) return '—';
                const avg = Math.round(
                  scored.reduce((s, r) => s + (r.evaluation.score ?? 0), 0) / scored.length
                );
                return `${lerpInt(avg, step4Progress)} / 100`;
              })()}`}
              description={`Evaluating ${filteredRows.length} of ${allComputedRows.length} verified interviews across ${activeFormula.dimensions.join(', ')}. Search signals below or customize formula weights.`}
              inputPlaceholder="Quick-filter participant or signal..."
              inputValue={slicers.search}
              onInputChange={(val) => setSlicers((prev) => ({ ...prev, search: val }))}
              ctaLabel="Configure"
              onCtaClick={() => {
                setFormulaToEdit(activeFormula);
                setIsFormulaModalOpen(true);
              }}
              tone="warm"
            />
            </div>
          </div>

          {/* Formula-Driven ADKOTM Category Breakdowns (live-reactive to Step 4 slicers) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5 px-1">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h3 className="font-heading text-base font-semibold tracking-tight text-[#1E293B]">
                  ADKOTM Category Breakdowns
                </h3>
                <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold tabular-nums border-0 bg-[#EAF1FA] text-[#356399] dark:bg-[#528BCA]/20! dark:text-[#7FB3EB]!">
                  {showAllCategories
                    ? 'Showing all 6 ADKOTM categories'
                    : `Showing ${activeFormula.dimensions.length} formula driver${
                        activeFormula.dimensions.length === 1 ? '' : 's'
                      }: ${activeFormula.dimensions.join(' · ')}`}
                </span>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap shrink-0">
                <button
                  type="button"
                  disabled={activeFilterCount === 0}
                  onClick={() => setSlicers(INITIAL_SLICERS)}
                  title={
                    activeFilterCount > 0
                      ? 'Clear all active chart, slicer, search, and Hide Nulls filters'
                      : 'No active filters to reset'
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                    activeFilterCount > 0
                      ? 'bg-[#FDECEC] text-[#B93838] border-[#D97A75]/60 hover:bg-[#FBD9D9] cursor-pointer shadow-2xs'
                      : 'bg-[#F2F5F3] text-[#7A8881] border-[#D4DFD9] opacity-50 cursor-not-allowed'
                  }`}
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>
                    {activeFilterCount > 0 ? `Reset Filter (${activeFilterCount})` : 'Reset Filter'}
                  </span>
                </button>

                <SlidingPillTabs
                  ariaLabel="Step 4 ADKOTM category scope"
                  size="xs"
                  value={showAllCategories ? 'all' : 'drivers'}
                  onChange={(val) => setShowAllCategories(val === 'all')}
                  items={[
                    { value: 'drivers', label: 'Formula Drivers Only' },
                    { value: 'all', label: 'All 6 Categories' },
                  ]}
                />
              </div>
            </div>

            <Step4ScoreDriverGrid
              allComputedRows={allComputedRows}
              filteredRows={filteredRows}
              filteredRecords={filteredInterviewRecords}
              activeFormula={activeFormula}
              dimensions={visibleDimensions}
              selectedTier={slicers.tier}
              onSelectItem={handleSelectAdkotmChartItem}
            />

            {/* Cohort Awareness (Mummy with Kids vs Elderly) & 4-Bucket Product-Brand Breakdown */}
            <CohortProductBreakdownPanel records={filteredInterviewRecords} />
          </div>

          {/* Evaluation Matrix Table */}
          <div
            ref={matrixRevealRef}
            className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl overflow-hidden shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)]"
          >
            <div className="px-5 py-4 border-b border-[#E0E7E3] bg-[#F2F5F3]/70 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-heading text-base font-bold text-[#1B2420]">
                  Evaluation Matrix · {activeFormula.name}
                </h3>
                <p className="text-xs text-[#4F5E57]">
                  Click any participant row to open the Source Evidence Drawer with verbatim transcript quotes.
                </p>
              </div>
              {onAddRecord && (
                <button
                  type="button"
                  onClick={() => {
                    setCrudRecordToEdit(null);
                    setIsCrudModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#FDFCF8] hover:bg-[#DCE8F7] text-[#1B2420] border border-[#D4DFD9] cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-[#528BCA]" />
                  Add Record
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F2F5F3] border-b border-[#E2E6E4] font-heading text-xs font-semibold text-[#64748B]">
                    <th className="py-3 px-4 min-w-[180px] sm:min-w-[210px] sticky left-0 z-10 bg-[#F2F5F3] dark:bg-[#1E2522]!">Participant</th>
                    <th className="py-3 px-3 min-w-[165px]">Venue [IL]</th>
                    <th className="py-3 px-3 min-w-[210px]">Verified Coded Inputs</th>
                    <th className="py-3 px-3 min-w-[150px]">Score &amp; Tier</th>
                    <th className="py-3 px-3 min-w-[270px]">Evidence &amp; Score Breakdown</th>
                    <th className="py-3 px-4 text-right min-w-[130px]">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7ECE9] text-xs">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-[#4F5E57]">
                        No participants match the current slicer filters.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row, rowIdx) => {
                      const rowP = step4RowProgress(rowIdx);
                      return (
                        <tr
                          key={row.record.id}
                          onClick={() => setEvidenceRowId(row.record.id)}
                          style={{
                            opacity: rowP,
                            transform: `translate3d(0, ${(1 - rowP) * 4}px, 0)`,
                          }}
                          className="hover:bg-[#DCE8F7]/30 transition-colors cursor-pointer align-top"
                        >
                          {/* Full Participant Name (sticky on horizontal scroll) */}
                          <td className="py-3.5 px-4 sticky left-0 z-10 bg-white dark:bg-[#1A201D]!">
                            <div className="font-semibold text-[#1B2420] leading-snug break-words">
                              {row.record.fileName}
                            </div>
                            <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-[#528BCA]">
                              <Quote className="w-3 h-3" />
                              {row.verbatimEvidence.length} verbatim quote
                              {row.verbatimEvidence.length === 1 ? '' : 's'}
                            </div>
                          </td>

                          {/* True Individual Venue [IL] */}
                          <td className="py-3.5 px-3">
                            {row.signals.IL ? (
                              <span className="font-medium text-[#1B2420] leading-snug break-words">
                                {row.signals.IL}
                              </span>
                            ) : (
                              <span className="inline-flex px-2.5 py-0.5 rounded-full tabular-nums text-[11px] font-medium border-0 bg-[#F2F5F3] text-[#4E5A54] dark:bg-white/[0.08]! dark:text-[#94A3B8]!">
                                null
                              </span>
                            )}
                          </td>

                          {/* Coded Inputs */}
                          <td className="py-3.5 px-3">
                            <div className="flex flex-wrap gap-1.5">
                              {[
                                { k: 'FR', v: row.signals.FR },
                                { k: 'RL', v: row.signals.RL },
                                { k: 'AW', v: row.signals.AW },
                                { k: 'PP', v: row.signals.PP },
                                { k: 'PP1', v: row.signals.PP1 },
                              ].map(({ k, v }) => (
                                <span
                                  key={k}
                                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] border-0 ${
                                    v
                                      ? 'bg-[#F2F5F3] text-[#1B2420] dark:bg-white/[0.08]! dark:text-[#F8FAFC]!'
                                      : 'bg-[#F2F5F3]/70 text-[#7A8881] dark:bg-white/[0.04]! dark:text-[#64748B]!'
                                  }`}
                                >
                                  <span className="tabular-nums font-bold text-[#528BCA] dark:text-[#7FB3EB]!">
                                    {k}:
                                  </span>
                                  <span className="break-words">{v || 'null'}</span>
                                </span>
                              ))}
                            </div>
                          </td>

                          {/* Numeric Score + Tier Badge */}
                          <td className="py-3.5 px-3">
                            <div className="flex flex-col items-start gap-1.5">
                              <span
                                className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold ${getTierBadgeClass(
                                  row.tier,
                                  activeFormula.outputTiers
                                )}`}
                              >
                                {row.tier || NULL_TIER_LABEL}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span className="tabular-nums text-[11px] font-bold text-[#1B2420]">
                                  {row.totalScore}/{row.maxScore} pts
                                </span>
                                {row.evaluation.isManualOverride && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border-0 bg-[#FDF7E2] text-[#8F6D0A] dark:bg-[#facc15]/15! dark:text-[#facc15]!">
                                    Manual
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* Transparent Numeric Breakdown */}
                          <td className="py-3.5 px-3">
                            <div className="flex flex-wrap gap-1 mb-1.5">
                              {row.dimensionDetails.map((d) => {
                                const c = DIMENSION_BADGE_COLORS[d.dimension];
                                return (
                                  <span
                                    key={d.dimension}
                                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full tabular-nums text-[11px] font-semibold ${
                                      d.stated
                                        ? c.badgeClass
                                        : 'border-0 bg-[#F2F5F3] text-[#7A8881] dark:bg-white/[0.05]! dark:text-[#64748B]!'
                                    }`}
                                  >
                                    {d.dimension}: {d.earned}/{d.weight}
                                    {!d.stated && ' (null)'}
                                  </span>
                                );
                              })}
                            </div>
                            <p className="text-[11px] text-[#4F5E57] leading-relaxed break-words">
                              {row.evaluation.justification}
                            </p>
                          </td>

                          {/* Row Actions */}
                          <td
                            className="py-3.5 px-4 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => setEvidenceRowId(row.record.id)}
                                title="Inspect verbatim evidence"
                                className="p-1.5 rounded-full text-[#4F5E57] hover:text-[#528BCA] hover:bg-[#DCE8F7] cursor-pointer transition-colors"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              {onUpdateRecord && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCrudRecordToEdit(row.record);
                                      setIsCrudModalOpen(true);
                                    }}
                                    title="Edit coded values (recalculates score)"
                                    className="p-1.5 rounded-full text-[#4F5E57] hover:text-[#1C5B4E] hover:bg-[#DDF3ED] cursor-pointer transition-colors"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenOverride(row)}
                                    title="Manual tier override"
                                    className="p-1.5 rounded-full text-[#4F5E57] hover:text-[#735907] hover:bg-[#FDF3C7] cursor-pointer transition-colors"
                                  >
                                    <SlidersHorizontal className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                              {onDeleteRecord && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (confirm(`Delete record "${row.record.fileName}"?`)) {
                                      onDeleteRecord(row.record.id);
                                    }
                                  }}
                                  title="Delete record"
                                  className="p-1.5 rounded-full text-[#4F5E57] hover:text-[#B93838] hover:bg-[#FDECEC] cursor-pointer transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
            </>
          )}
        </>
      )}

      {/* Source Evidence Drawer */}
      {activeEvidenceRow && (
        <div
          className="fixed inset-0 z-50 bg-[#1B2420]/40 backdrop-blur-xs flex justify-end"
          onClick={() => setEvidenceRowId(null)}
        >
          <div
            className="w-full max-w-xl border-0 bg-white dark:bg-[#1A201D] h-full shadow-2xl flex flex-col animate-in slide-in-from-right duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="px-6 py-4 bg-[#F2F5F3] border-b border-[#E0E7E3] flex items-start justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#528BCA]">
                  Source Evidence Drawer
                </span>
                <h3 className="font-heading text-base font-bold text-[#1B2420] mt-0.5 break-words">
                  {activeEvidenceRow.record.fileName}
                </h3>
                <p className="text-xs text-[#4F5E57] mt-0.5">
                  Venue: {activeEvidenceRow.signals.IL || 'Unstated (null)'} · Formula:{' '}
                  {activeFormula.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEvidenceRowId(null)}
                aria-label="Close evidence drawer"
                className="p-2 rounded-full text-[#4F5E57] hover:text-[#1B2420] hover:bg-[#E7ECE9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Drawer Content */}
            <div className="p-6 overflow-y-auto flex-1 space-y-5">
              {/* Score Summary Card */}
              <div className="p-4 rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#4F5E57]">
                    Formula Score Breakdown
                  </span>
                  <span
                    className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold ${getTierBadgeClass(
                      activeEvidenceRow.tier,
                      activeFormula.outputTiers
                    )}`}
                  >
                    {activeEvidenceRow.tier || NULL_TIER_LABEL} ({activeEvidenceRow.totalScore}/
                    {activeEvidenceRow.maxScore} pts)
                  </span>
                </div>

                <div className="space-y-2">
                  {activeEvidenceRow.dimensionDetails.map((d) => {
                    const pct = d.weight > 0 ? Math.round((d.earned / d.weight) * 100) : 0;
                    return (
                      <div key={d.dimension} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#1B2420]">
                            <span className="tabular-nums text-[#528BCA] mr-1">[{d.dimension}]</span>
                            {d.summary || 'Unstated (null)'}
                          </span>
                          <span className="tabular-nums font-bold text-[#1B2420] shrink-0 ml-2">
                            {d.earned}/{d.weight}
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-[#E7ECE9] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: d.stated ? '#528BCA' : '#C9D2CE',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Verbatim Quotes (Inter Transcript Surface) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-heading text-xs font-bold uppercase tracking-wider text-[#4F5E57]">
                    Linked Verbatim Transcript Evidence
                  </h4>
                  <span className="text-xs tabular-nums text-[#4F5E57]">
                    {activeEvidenceRow.verbatimEvidence.length} quote
                    {activeEvidenceRow.verbatimEvidence.length === 1 ? '' : 's'}
                  </span>
                </div>

                {activeEvidenceRow.verbatimEvidence.length === 0 ? (
                  <div className="p-4 rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] text-xs text-[#4F5E57]">
                    No coded verbatim spans attached yet. Click &ldquo;Edit Coded Values&rdquo; or review spans in Step 3.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {activeEvidenceRow.verbatimEvidence.map((item, idx) => {
                      const c = DIMENSION_BADGE_COLORS[item.dimension];
                      return (
                        <div
                          key={`${item.dimension}-${idx}`}
                          className="p-4 rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] space-y-2"
                        >
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] tabular-nums font-semibold ${c.badgeClass}`}
                          >
                            [{item.dimension}] {item.subLabel}
                          </span>
                          <blockquote className="transcript-surface text-[#1B2420] border-l-2 border-[#96D6C7] pl-3">
                            &ldquo;{item.quote}&rdquo;
                          </blockquote>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Drawer Footer */}
            <div className="px-6 py-4 bg-[#F2F5F3] border-t border-[#E0E7E3] flex items-center justify-between gap-2">
              {onUpdateRecord && (
                <button
                  type="button"
                  onClick={() => {
                    const rec = activeEvidenceRow.record;
                    setEvidenceRowId(null);
                    setCrudRecordToEdit(rec);
                    setIsCrudModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-[#528BCA] hover:bg-[#3F78B5] text-white cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit Coded Values
                </button>
              )}
              <button
                type="button"
                onClick={() => setEvidenceRowId(null)}
                className="px-4 py-2 rounded-full text-xs font-semibold text-[#4F5E57] hover:bg-[#E7ECE9] cursor-pointer ml-auto"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Tier Override Modal */}
      {overrideRow && (
        <div
          className="fixed inset-0 z-50 bg-[#1B2420]/45 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setOverrideRow(null)}
        >
          <div
            className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] w-full max-w-md p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-heading text-base font-bold text-[#1B2420]">
                Manual Tier Override
              </h3>
              <button
                type="button"
                onClick={() => setOverrideRow(null)}
                className="p-1.5 rounded-full text-[#4F5E57] hover:bg-[#E7ECE9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[#4F5E57]">
              Participant: <strong className="text-[#1B2420]">{overrideRow.record.fileName}</strong>
            </p>

            <div>
              <label className="block text-xs font-semibold text-[#4F5E57] mb-1">
                Assigned Tier
              </label>
              <select
                value={overrideTier}
                onChange={(e) => setOverrideTier(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4DFD9] bg-[#FDFCF8] text-sm text-[#1B2420]"
              >
                {activeFormula.outputTiers.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
                <option value={NULL_SENTINEL}>{NULL_TIER_LABEL}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4F5E57] mb-1">
                Justification Note
              </label>
              <textarea
                rows={3}
                value={overrideJustification}
                onChange={(e) => setOverrideJustification(e.target.value)}
                className="w-full p-3 rounded-xl border border-[#D4DFD9] bg-[#FDFCF8] text-xs text-[#1B2420]"
              />
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#E0E7E3]">
              {overrideRow.evaluation.isManualOverride ? (
                <button
                  type="button"
                  onClick={() => handleSaveOverride(true)}
                  className="text-xs font-semibold text-[#528BCA] hover:underline cursor-pointer"
                >
                  Reset to Formula Score
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOverrideRow(null)}
                  className="px-3.5 py-1.5 rounded-full text-xs font-semibold text-[#4F5E57] hover:bg-[#E7ECE9] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveOverride(false)}
                  className="px-4 py-1.5 rounded-full text-xs font-semibold bg-[#528BCA] hover:bg-[#3F78B5] text-white cursor-pointer"
                >
                  Save Override
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Formula Builder Modal (Create & Configure) */}
      <FormulaBuilderModal
        isOpen={isFormulaModalOpen}
        onClose={() => {
          setIsFormulaModalOpen(false);
          setFormulaToEdit(null);
        }}
        formulaToEdit={formulaToEdit}
        onSaveFormula={handleSaveFormula}
      />

      {/* Participant Coded Values CRUD Modal */}
      {isCrudModalOpen && (
        <DecodeCrudModal
          isOpen={isCrudModalOpen}
          onClose={() => {
            setIsCrudModalOpen(false);
            setCrudRecordToEdit(null);
          }}
          recordToEdit={crudRecordToEdit}
          existingFolders={sessions.map((s) => s.folderName).filter(Boolean)}
          onDeleteRecord={onDeleteRecord}
          onSaveRecord={(savedRecord) => {
            if (crudRecordToEdit && onUpdateRecord) {
              const updatedRow = engine.evaluateRecord(savedRecord, activeFormula);
              const synced: InterviewRecord = {
                ...savedRecord,
                spendingPower:
                  activeFormula.id === 'spending_power'
                    ? engine.toSpendingPowerAnalysis(updatedRow)
                    : savedRecord.spendingPower,
                crossAnalysisEvaluations: {
                  ...(savedRecord.crossAnalysisEvaluations || {}),
                  [activeFormula.id]: updatedRow.evaluation,
                },
              };
              onUpdateRecord(synced);
            } else if (!crudRecordToEdit && onAddRecord) {
              onAddRecord(savedRecord);
            }
            setIsCrudModalOpen(false);
            setCrudRecordToEdit(null);
          }}
        />
      )}
    </div>
  );
};
