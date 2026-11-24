import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { X, Check, Sliders } from 'lucide-react';
import type { ADKOTMDimensionKey, CrossAnalysisFormula } from '../../types';
import {
  normalizeFormulaWeights,
  resolveTierThresholds,
} from '../../domain/adkotm';
import { ADKOTM_PARAMETER_CATALOG } from '../../lib/adkotmCopilot';
import { SlidingPillTabs } from '../ui/SlidingPillTabs';

interface FormulaBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  formulaToEdit?: CrossAnalysisFormula | null;
  onSaveFormula: (formula: CrossAnalysisFormula) => void;
}

const TEMPLATES: Omit<CrossAnalysisFormula, 'id'>[] = [
  {
    name: 'Spending Power Analysis',
    code: 'D + O + T + M',
    analysisCodes: 'RL + PP + PP1 + Frequency + IL',
    selectedParameterKeys: ['residentialLocation', 'productsPurchased', 'brandPreferences', 'frequencyOfPurchase', 'interviewLocation'],
    dimensions: ['D', 'O', 'T', 'M'],
    dimensionPolarities: { D: 'driver', O: 'driver', T: 'driver', M: 'driver' },
    unstatedHandling: 'strict_zero',
    description:
      'Empirical cross-analysis linking Residential Location (RL), Products (PP), Brands (PP1), Purchase Cadence (T), and Venue (IL) to determine consumer purchasing power without guessing.',
    outputTiers: ['High', 'Medium-High', 'Medium', 'Low'],
    weights: { D: 25, O: 30, T: 15, M: 30 },
    tierThresholds: [78, 60, 42, 0],
    evaluationRules:
      'High: affluent residential district (RL) + premium/imported probiotic or yogurt brands (PP1) + frequent replenishment (T) + premium grocer venue (IL). Low: mass-market venue and price-constrained staples.',
    isCustom: false,
  },
  {
    name: 'Gut Health Proactiveness Index',
    code: 'K + O + A + T',
    analysisCodes: 'AW + PP + DailyRoutine + Timing',
    selectedParameterKeys: ['awarenessLevel', 'awarenessOnGutHealth', 'supplementProducts', 'dailyRoutine', 'consumptionTiming'],
    dimensions: ['K', 'O', 'A', 'T'],
    dimensionPolarities: { K: 'driver', O: 'driver', A: 'driver', T: 'driver' },
    unstatedHandling: 'proportional',
    description:
      'Measures proactive family gut-health behaviour by combining gut awareness (AW), active probiotic/supplement purchases (PP), daily intake routines (A), and consistent cadence (T).',
    outputTiers: ['Proactive Advocate', 'Emerging Adopter', 'Passive / Unaware'],
    weights: { K: 35, O: 30, A: 20, T: 15 },
    tierThresholds: [74, 48, 0],
    evaluationRules:
      'Proactive Advocate: explicitly aware of gut health benefits + regular probiotic/supplement intake + structured daily morning/meal routine. Passive: unaware or ad-hoc reactive usage only.',
    isCustom: true,
  },
  {
    name: 'Brand Loyalty vs Price Sensitivity',
    code: 'O + A - K + M',
    analysisCodes: 'PP1 + Shopping + Awareness + IL',
    selectedParameterKeys: ['brandPreferences', 'productPreference', 'shoppingBehaviour', 'interviewLocation'],
    dimensions: ['O', 'A', 'K', 'M'],
    dimensionPolarities: { O: 'driver', A: 'driver', K: 'barrier', M: 'driver' },
    unstatedHandling: 'strict_zero',
    description:
      'Contrasts repeat brand loyalty (PP1) and specialty retail channel preference (IL) against brand-switching or price/confusion barriers.',
    outputTiers: ['Brand Loyal', 'Value-Driven Switcher', 'Price-Sensitive'],
    weights: { O: 40, A: 25, K: 15, M: 20 },
    tierThresholds: [72, 46, 0],
    evaluationRules:
      'Brand Loyal: cites specific trusted brands (e.g. Bio Gaia, Yakult, Amway) without price resistance. Value-Driven Switcher: rotates brands by promotion or mood.',
    isCustom: true,
  },
  {
    name: 'Caregiver Nutritional Burden',
    code: 'D + A + O - T',
    analysisCodes: 'FR + FoodPrep + FoodConsumption + PP',
    selectedParameterKeys: ['familyRole', 'foodPreparation', 'foodConsumptionBehaviour', 'foodProducts', 'consumptionTiming'],
    dimensions: ['D', 'A', 'O', 'T'],
    dimensionPolarities: { D: 'driver', A: 'driver', O: 'driver', T: 'barrier' },
    unstatedHandling: 'proportional',
    description:
      'Assesses household nutritional preparation burden across family role (FR: Mums vs Elderly), home food prep & picky-eating friction (A), specialty foods/supplements (O), and time constraints (T).',
    outputTiers: ['High Caregiver Burden', 'Shared Responsibility', 'Independent Consumer'],
    weights: { D: 30, A: 35, O: 20, T: 15 },
    tierThresholds: [72, 46, 0],
    evaluationRules:
      'High Caregiver Burden: Mum/parent managing child picky eating, daily home meal prep, and separate nutrition products under tight weekday routines.',
    isCustom: true,
  },
];

const AVAILABLE_DIMENSIONS: { id: ADKOTMDimensionKey; label: string; desc: string }[] = [
  { id: 'A', label: 'Activities', desc: 'Daily routine, shopping behaviour, food prep' },
  { id: 'D', label: 'Demographics', desc: 'FR (Family role), RL (Residential location)' },
  { id: 'K', label: 'Knowledge', desc: 'AW (Awareness & understanding on gut health)' },
  { id: 'O', label: 'Objects', desc: 'PP (Products purchased), PP1 (Brand preferences)' },
  { id: 'T', label: 'Time', desc: 'Purchase frequency, consumption timing, occasions' },
  { id: 'M', label: 'Metadata', desc: 'IL (Interview venue/location), session timing' },
];

function formatFormulaExpression(
  dims: ADKOTMDimensionKey[],
  polarities: Partial<Record<ADKOTMDimensionKey, 'driver' | 'barrier'>>
): string {
  return dims
    .map((d, idx) => {
      const isBarrier = polarities[d] === 'barrier';
      if (idx === 0) return isBarrier ? `-${d}` : d;
      return isBarrier ? `- ${d}` : `+ ${d}`;
    })
    .join(' ');
}

function formatAnalysisCodesFromKeys(keys: string[]): string {
  if (keys.length === 0) return 'Custom Signals';
  return keys
    .map((k) => {
      const p = ADKOTM_PARAMETER_CATALOG.find((item) => item.key === k);
      if (!p) return k;
      return p.shortCode ? `[${p.shortCode}]` : p.label.split(' ')[0];
    })
    .join(' + ');
}

function defaultParamKeysForDimensions(dims: ADKOTMDimensionKey[]): string[] {
  const keys: string[] = [];
  for (const d of dims) {
    const dimParams = ADKOTM_PARAMETER_CATALOG.filter((p) => p.dimension === d);
    const primary = dimParams.find((p) => p.shortCode) || dimParams[0];
    if (primary) keys.push(primary.key);
  }
  return keys;
}

export const FormulaBuilderModal: React.FC<FormulaBuilderModalProps> = ({
  isOpen,
  onClose,
  formulaToEdit,
  onSaveFormula,
}) => {
  const isEditing = !!formulaToEdit;

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [selectedParamKeys, setSelectedParamKeys] = useState<string[]>([]);
  const [description, setDescription] = useState('');
  const [dimensions, setDimensions] = useState<ADKOTMDimensionKey[]>(['D', 'O', 'T', 'M']);
  const [rawWeights, setRawWeights] = useState<Partial<Record<ADKOTMDimensionKey, number>>>({
    D: 25,
    O: 30,
    T: 15,
    M: 30,
  });
  const [polarities, setPolarities] = useState<
    Partial<Record<ADKOTMDimensionKey, 'driver' | 'barrier'>>
  >({});
  const [unstatedHandling, setUnstatedHandling] = useState<'strict_zero' | 'proportional'>(
    'strict_zero'
  );
  const [tiersInput, setTiersInput] = useState('High, Medium-High, Medium, Low');
  const [thresholds, setThresholds] = useState<number[]>([78, 60, 42, 0]);
  const [evaluationRules, setEvaluationRules] = useState('');

  const parsedTiers = useMemo(() => {
    const list = tiersInput
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    return list.length > 0 ? list : ['High', 'Medium', 'Low'];
  }, [tiersInput]);

  // Step 3 parameters belonging to currently checked ADKOTM dimensions
  const availableStep3Params = useMemo(
    () => ADKOTM_PARAMETER_CATALOG.filter((p) => dimensions.includes(p.dimension)),
    [dimensions]
  );

  useEffect(() => {
    if (!isOpen) return;
    if (formulaToEdit) {
      setName(formulaToEdit.name);
      const dims = formulaToEdit.dimensions?.length
        ? formulaToEdit.dimensions
        : (['D', 'O', 'T', 'M'] as ADKOTMDimensionKey[]);
      setDimensions(dims);
      setPolarities(formulaToEdit.dimensionPolarities || {});
      setUnstatedHandling(formulaToEdit.unstatedHandling || 'strict_zero');
      setCode(formulaToEdit.code || formatFormulaExpression(dims, formulaToEdit.dimensionPolarities || {}));
      setSelectedParamKeys(
        formulaToEdit.selectedParameterKeys?.length
          ? formulaToEdit.selectedParameterKeys
          : defaultParamKeysForDimensions(dims)
      );
      setDescription(formulaToEdit.description);
      setRawWeights(normalizeFormulaWeights(formulaToEdit));
      setTiersInput(formulaToEdit.outputTiers.join(', '));
      setThresholds(resolveTierThresholds(formulaToEdit));
      setEvaluationRules(formulaToEdit.evaluationRules || '');
    } else {
      const initDims: ADKOTMDimensionKey[] = ['K', 'O', 'A'];
      setName('');
      setDimensions(initDims);
      setPolarities({ K: 'driver', O: 'driver', A: 'driver' });
      setUnstatedHandling('strict_zero');
      setCode('K + O + A');
      setSelectedParamKeys(defaultParamKeysForDimensions(initDims));
      setDescription('Custom cross-analysis linking verified ADKOTM dimensions to score respondent behaviour.');
      setRawWeights({ K: 40, O: 35, A: 25 });
      setTiersInput('High, Medium, Low');
      setThresholds([72, 46, 0]);
      setEvaluationRules('');
    }
  }, [formulaToEdit, isOpen]);

  // Keep threshold array aligned whenever tier count changes
  useEffect(() => {
    setThresholds((prev) => {
      if (prev.length === parsedTiers.length) return prev;
      return resolveTierThresholds({
        id: 'draft',
        name: 'draft',
        code: '',
        analysisCodes: '',
        dimensions,
        description: '',
        outputTiers: parsedTiers,
      });
    });
  }, [parsedTiers.length, dimensions]);

  const normalizedWeights = useMemo(
    () =>
      normalizeFormulaWeights({
        id: 'draft',
        name: name || 'draft',
        code,
        analysisCodes: formatAnalysisCodesFromKeys(selectedParamKeys),
        dimensions,
        description,
        outputTiers: parsedTiers,
        weights: rawWeights,
      }),
    [name, code, selectedParamKeys, dimensions, description, parsedTiers, rawWeights]
  );

  if (!isOpen) return null;

  const handleApplyTemplate = (tmpl: Omit<CrossAnalysisFormula, 'id'>) => {
    setName(tmpl.name);
    setDimensions(tmpl.dimensions);
    const nextPol = tmpl.dimensionPolarities || {};
    setPolarities(nextPol);
    setUnstatedHandling(tmpl.unstatedHandling || 'strict_zero');
    setCode(tmpl.code || formatFormulaExpression(tmpl.dimensions, nextPol));
    setSelectedParamKeys(
      tmpl.selectedParameterKeys?.length
        ? tmpl.selectedParameterKeys
        : defaultParamKeysForDimensions(tmpl.dimensions)
    );
    setDescription(tmpl.description);
    const draft: CrossAnalysisFormula = { id: 'tmpl', ...tmpl };
    setRawWeights(normalizeFormulaWeights(draft));
    setTiersInput(tmpl.outputTiers.join(', '));
    setThresholds(resolveTierThresholds(draft));
    setEvaluationRules(tmpl.evaluationRules || '');
  };

  const toggleDimension = (dim: ADKOTMDimensionKey) => {
    let nextDims: ADKOTMDimensionKey[];
    if (dimensions.includes(dim)) {
      if (dimensions.length === 1) return;
      nextDims = dimensions.filter((d) => d !== dim);
      // Drop parameter pills belonging to unchecked dimension
      setSelectedParamKeys((prev) =>
        prev.filter((k) => {
          const p = ADKOTM_PARAMETER_CATALOG.find((item) => item.key === k);
          return p ? p.dimension !== dim : true;
        })
      );
    } else {
      nextDims = [...dimensions, dim];
      setRawWeights((prev) => ({
        ...prev,
        [dim]: prev[dim] && prev[dim]! > 0 ? prev[dim] : 25,
      }));
      // Auto-select primary parameter for newly enabled dimension
      const primary =
        ADKOTM_PARAMETER_CATALOG.find((p) => p.dimension === dim && p.shortCode) ||
        ADKOTM_PARAMETER_CATALOG.find((p) => p.dimension === dim);
      if (primary) {
        setSelectedParamKeys((prev) => (prev.includes(primary.key) ? prev : [...prev, primary.key]));
      }
    }
    setDimensions(nextDims);
    setCode(formatFormulaExpression(nextDims, polarities));
  };

  const toggleParameterPill = (paramKey: string) => {
    setSelectedParamKeys((prev) =>
      prev.includes(paramKey) ? prev.filter((k) => k !== paramKey) : [...prev, paramKey]
    );
  };

  const handlePolarityChange = (dim: ADKOTMDimensionKey, nextPol: 'driver' | 'barrier') => {
    const updated = { ...polarities, [dim]: nextPol };
    setPolarities(updated);
    setCode(formatFormulaExpression(dimensions, updated));
  };

  const handleWeightChange = (dim: ADKOTMDimensionKey, val: number) => {
    const safe = Math.max(5, Math.min(100, Number.isFinite(val) ? val : 10));
    setRawWeights((prev) => ({ ...prev, [dim]: safe }));
  };

  const handleThresholdChange = (idx: number, val: number) => {
    const safe = Math.max(0, Math.min(100, Number.isFinite(val) ? val : 0));
    setThresholds((prev) => prev.map((t, i) => (i === idx ? safe : t)));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    const activeWeights: Partial<Record<ADKOTMDimensionKey, number>> = {};
    const activePolarities: Partial<Record<ADKOTMDimensionKey, 'driver' | 'barrier'>> = {};
    for (const d of dimensions) {
      activeWeights[d] = normalizedWeights[d];
      activePolarities[d] = polarities[d] || 'driver';
    }

    const savedFormula: CrossAnalysisFormula = {
      id: formulaToEdit?.id || `formula_${Date.now()}`,
      name: name.trim(),
      code: code.trim() || formatFormulaExpression(dimensions, activePolarities),
      analysisCodes: formatAnalysisCodesFromKeys(selectedParamKeys),
      selectedParameterKeys: selectedParamKeys,
      dimensions,
      dimensionPolarities: activePolarities,
      unstatedHandling,
      description: description.trim(),
      outputTiers: parsedTiers,
      weights: activeWeights,
      tierThresholds: thresholds.map((t, idx) => (idx === parsedTiers.length - 1 ? 0 : t)),
      evaluationRules: evaluationRules.trim() || undefined,
      isCustom: formulaToEdit ? formulaToEdit.isCustom : true,
    };

    onSaveFormula(savedFormula);
    onClose();
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] bg-[#2B3440]/25 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="border-0 bg-white dark:bg-[#1A201D] rounded-3xl shadow-[0_2px_10px_-2px_rgba(30,36,33,0.06)] dark:shadow-[0_2px_12px_-2px_rgba(0,0,0,0.32)] w-full max-w-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="overflow-y-auto flex-1">
          {/* Sticky Frosted Header */}
          <div className="sticky top-0 z-10 px-6 py-4 border-b border-[#E2E6E4] bg-[#FDFCF8]/90 backdrop-blur-md flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-2xl bg-[#528BCA] text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-2xs">
                <Sliders className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="font-heading text-base font-bold text-[#1E293B] tracking-tight truncate">
                  {isEditing ? `Configure Formula: ${formulaToEdit?.name}` : 'Add Cross-Analysis Formula'}
                </h3>
                <p className="text-xs text-[#64748B]">
                  Select ADKOTM inputs, polarity, point weights (normalized to 100 pts), and tier cutoffs.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close formula builder modal"
              className="p-2 rounded-full text-[#64748B] hover:text-[#1E293B] hover:bg-[#E7ECE9] cursor-pointer transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Form Body */}
          <form onSubmit={handleSubmit} className="p-6 space-y-5">
            {/* Quick Nutrition Research Templates */}
            {!isEditing && (
              <div className="p-4 border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] rounded-2xl">
                <span className="font-heading text-xs font-semibold text-[#1E293B] block mb-2.5">
                  Research Templates
                </span>
                <div className="flex flex-wrap gap-2">
                  {TEMPLATES.map((tmpl) => (
                    <button
                      key={tmpl.name}
                      type="button"
                      onClick={() => handleApplyTemplate(tmpl)}
                      className="border-0 px-3 py-1.5 text-xs rounded-full bg-[#FFFFFF] hover:bg-[#EEF4FB] text-[#1E293B] hover:text-[#234B78] font-medium cursor-pointer transition-all shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]"
                    >
                      {tmpl.name}{' '}
                      <span className="text-[#64748B] tabular-nums">({tmpl.code})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Formula Name & Auto-Synced Expression */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#444846] mb-1">
                  Formula Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Gut Health Proactiveness Index"
                  className="w-full px-3.5 py-2 rounded-full border border-[#E2E6E4] bg-[#FFFFFF] text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#528BCA]/25 focus:border-[#528BCA] text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#444846] mb-1">
                  Formula Expression *
                </label>
                <input
                  type="text"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="e.g. D + O + T + M"
                  className="w-full px-3.5 py-2 rounded-full border border-[#E2E6E4] bg-[#FFFFFF] text-[#1E293B] font-heading font-semibold text-sm focus:outline-none focus:ring-2 focus:ring-[#528BCA]/25 focus:border-[#528BCA]"
                />
              </div>
            </div>

            {/* Active ADKOTM Dimensions */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#444846]">
                Active ADKOTM Dimensions *
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {AVAILABLE_DIMENSIONS.map((dim) => {
                  const isSelected = dimensions.includes(dim.id);
                  return (
                    <button
                      key={dim.id}
                      type="button"
                      onClick={() => toggleDimension(dim.id)}
                      className={`border-0 p-3 rounded-2xl text-left cursor-pointer transition-all shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)] ${
                        isSelected
                          ? 'border-0 bg-[#EEF4FB] text-[#1E293B] shadow-2xs'
                          : 'border-0 bg-[#FFFFFF] text-[#1E293B] hover:bg-[#F2F5F3] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-heading font-semibold text-xs text-[#1E293B]">
                          [{dim.id}] {dim.label}
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-[#528BCA] shrink-0" />}
                      </div>
                      <p className="text-[11px] mt-1 line-clamp-1 text-[#64748B]">{dim.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Interactive Step 3 Parameter Pills (Replaces Free-Text Sub-Analysis Codes) */}
            <div className="p-4 rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-heading text-xs font-semibold text-[#1E293B]">
                  Step 3 Sub-Analysis Parameters ({selectedParamKeys.length} selected)
                </span>
                <span className="text-[11px] text-[#64748B]">
                  {formatAnalysisCodesFromKeys(selectedParamKeys)}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {availableStep3Params.map((param) => {
                  const isActive = selectedParamKeys.includes(param.key);
                  return (
                    <button
                      key={param.key}
                      type="button"
                      onClick={() => toggleParameterPill(param.key)}
                      className={`border-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-all cursor-pointer shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)] ${
                        isActive
                          ? 'border-0 bg-[#528BCA] text-white shadow-2xs'
                          : 'border-0 bg-[#FFFFFF] text-[#444846] hover:text-[#1E293B] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]'
                      }`}
                    >
                      <span className="font-semibold">
                        {param.shortCode ? `[${param.shortCode}]` : `[${param.dimension}]`}
                      </span>
                      <span>{param.label.replace(/\s*\[[^\]]+\]\s*$/, '')}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Component Weights + Signal Polarity + Unstated Dimension Handling */}
            <div className="p-4 rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-heading text-xs font-semibold text-[#1E293B]">
                    Dimension Point Weights
                  </span>
                  <span className="text-xs font-heading font-semibold tabular-nums text-[#234B78] bg-[#EEF4FB] border border-[#528BCA]/30 px-2.5 py-0.5 rounded-full">
                    Total: 100 pts
                  </span>
                </div>

                {/* 2-Way Segmented Toggle for Unstated Dimensions */}
                <SlidingPillTabs
                  ariaLabel="Unstated dimensions scoring mode"
                  size="xs"
                  value={unstatedHandling}
                  onChange={setUnstatedHandling}
                  className="bg-white dark:bg-[#1A201D]"
                  items={[
                    { value: 'strict_zero', label: 'Strict (Null = 0 pts)' },
                    { value: 'proportional', label: 'Proportional (Re-normalize)' },
                  ]}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {dimensions.map((dim) => {
                  const meta = AVAILABLE_DIMENSIONS.find((d) => d.id === dim);
                  const raw = rawWeights[dim] ?? 25;
                  const norm = normalizedWeights[dim] ?? 0;
                  const dimPolarity = polarities[dim] || 'driver';
                  return (
                    <div
                      key={dim}
                      className="p-3 rounded-2xl border-0 bg-white dark:bg-[#1A201D] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#1E293B]">
                          <span className="text-[#528BCA] mr-1">[{dim}]</span>
                          {meta?.label}
                        </span>
                        <span className="font-heading font-bold tabular-nums text-[#1E293B]">
                          {norm} pts
                        </span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={80}
                        step={5}
                        value={raw}
                        onChange={(e) => handleWeightChange(dim, Number(e.target.value))}
                        className="w-full accent-[#528BCA] cursor-pointer"
                      />
                      {/* Signal Polarity Selector (+ Positive Driver vs - Barrier / Friction) */}
                      <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => handlePolarityChange(dim, 'driver')}
                          className={`border-0 py-1 px-2 rounded-full text-[11px] font-semibold transition-colors cursor-pointer shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)] ${
                            dimPolarity === 'driver'
                              ? 'border-0 bg-[#DDF3ED] text-[#1E4D42] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]'
                              : 'border-0 bg-[#F2F5F3] text-[#64748B] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]'
                          }`}
                        >
                          + Positive Driver
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePolarityChange(dim, 'barrier')}
                          className={`border-0 py-1 px-2 rounded-full text-[11px] font-semibold transition-colors cursor-pointer shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)] ${
                            dimPolarity === 'barrier'
                              ? 'border-0 bg-[#FBEAE9] text-[#7A3A36] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]'
                              : 'border-0 bg-[#F2F5F3] text-[#64748B] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)]'
                          }`}
                        >
                          - Barrier / Friction
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Output Tiers */}
            <div>
              <label className="block text-xs font-semibold text-[#444846] mb-1">
                Output Tiers (Highest → Lowest, comma separated) *
              </label>
              <input
                type="text"
                required
                value={tiersInput}
                onChange={(e) => setTiersInput(e.target.value)}
                placeholder="High, Medium-High, Medium, Low"
                className="w-full px-3.5 py-2 rounded-full border border-[#E2E6E4] bg-[#FFFFFF] text-[#1E293B] text-sm focus:outline-none focus:ring-2 focus:ring-[#528BCA]/25 focus:border-[#528BCA]"
              />
            </div>

            {/* Tier Thresholds */}
            <div className="p-4 rounded-2xl border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.04)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.24)] space-y-2.5">
              <span className="font-heading text-xs font-semibold text-[#1E293B] block">
                Minimum Score Thresholds (0–100 Scale)
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {parsedTiers.map((tier, idx) => {
                  const isLowest = idx === parsedTiers.length - 1;
                  const val = isLowest ? 0 : thresholds[idx] ?? 0;
                  return (
                    <div
                      key={`${tier}-${idx}`}
                      className="p-2.5 rounded-xl bg-[#FFFFFF] border border-[#E2E6E4]"
                    >
                      <label className="block text-[11px] font-semibold text-[#64748B] truncate mb-1" title={tier}>
                        {tier}
                      </label>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-[#64748B]">≥</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          disabled={isLowest}
                          value={val}
                          onChange={(e) => handleThresholdChange(idx, Number(e.target.value))}
                          className="w-full px-2 py-1 rounded-lg border border-[#E2E6E4] bg-[#FFFFFF] text-xs font-heading font-bold tabular-nums text-[#1E293B] disabled:bg-[#F2F5F3] disabled:text-[#64748B]"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Description & Rules */}
            <div>
              <label className="block text-xs font-semibold text-[#444846] mb-1">
                Analytical Objective
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Brief description of what this cross-analysis evaluates..."
                className="w-full px-3.5 py-2 rounded-full border border-[#E2E6E4] bg-[#FFFFFF] text-[#1E293B] text-sm focus:outline-none focus:ring-2 focus:ring-[#528BCA]/25 focus:border-[#528BCA]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#444846] mb-1">
                Classification Rules &amp; Notes
              </label>
              <textarea
                rows={2}
                value={evaluationRules}
                onChange={(e) => setEvaluationRules(e.target.value)}
                placeholder="Define how evidence is classified into tiers..."
                className="w-full px-3.5 py-2 rounded-full border border-[#E2E6E4] bg-[#FFFFFF] text-[#1E293B] text-sm focus:outline-none focus:ring-2 focus:ring-[#528BCA]/25 focus:border-[#528BCA]"
              />
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#E2E6E4]">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-full text-xs font-semibold text-[#64748B] hover:bg-[#F2F5F3] cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-full text-xs font-semibold bg-[#528BCA] hover:bg-[#4379B5] text-white shadow-sm cursor-pointer transition-colors"
              >
                {isEditing ? 'Save Formula Changes' : 'Create & Apply Formula'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
