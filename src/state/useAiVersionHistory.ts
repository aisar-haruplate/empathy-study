import { useEffect, useState } from 'react';
import type { AiVersionHistoryItem, CrossAnalysisFormula } from '../types';

const VERSION_HISTORY_KEY = 'empathy_ai_version_history';
const FORMULAS_KEY = 'empathy_cross_analysis_formulas';
const ACTIVE_FORMULA_KEY = 'empathy_active_formula_id';

/**
 * Thin React state hook managing AI Copilot version history, automatic pre-revert backups,
 * and formula revert actions persisted in localStorage.
 */
export function useAiVersionHistory() {
  const [aiVersionHistory, setAiVersionHistory] = useState<AiVersionHistoryItem[]>(() => {
    try {
      const saved = localStorage.getItem(VERSION_HISTORY_KEY);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.warn('Could not load AI version history', e);
    }
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem(VERSION_HISTORY_KEY, JSON.stringify(aiVersionHistory));
    } catch (e) {
      console.warn('Could not save AI version history', e);
    }
  }, [aiVersionHistory]);

  const addFormulaFromAi = (formula: CrossAnalysisFormula) => {
    try {
      const saved = localStorage.getItem(FORMULAS_KEY);
      const previousFormulas: CrossAnalysisFormula[] = saved ? JSON.parse(saved) : [];
      const existsIdx = previousFormulas.findIndex((f) => f.id === formula.id);
      const nextFormulas =
        existsIdx >= 0
          ? previousFormulas.map((f) => (f.id === formula.id ? { ...formula, isCustom: true } : f))
          : [...previousFormulas, { ...formula, isCustom: true }];

      localStorage.setItem(FORMULAS_KEY, JSON.stringify(nextFormulas));
      localStorage.setItem(ACTIVE_FORMULA_KEY, formula.id);
      window.dispatchEvent(new CustomEvent('empathy_formulas_updated', { detail: { activeFormulaId: formula.id } }));

      const versionItem: AiVersionHistoryItem = {
        id: 'ver_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        timestamp: Date.now(),
        actionType: existsIdx >= 0 ? 'edit_formula' : 'add_formula',
        targetId: formula.id,
        formulaId: formula.id,
        title: formula.name,
        description: `${formula.description} (${formula.code}${formula.analysisCodes ? ` | ${formula.analysisCodes}` : ''})`,
        snapshot: formula,
        previousFormulasSnapshot: previousFormulas,
        activeFormulaId: formula.id,
        changedItems: [`Formula "${formula.name}" (${formula.code})`],
        reverted: false,
      };

      setAiVersionHistory((prev) => [
        versionItem,
        ...prev.filter((v) => v.targetId !== formula.id || v.actionType === 'backup_before_revert'),
      ]);
    } catch (e) {
      console.warn('Failed to save AI formula to localStorage', e);
    }
  };

  const removeStoredFormula = (formulaId: string) => {
    try {
      const saved = localStorage.getItem(FORMULAS_KEY);
      if (saved) {
        const current: CrossAnalysisFormula[] = JSON.parse(saved);
        const updated = current.filter((f) => f.id !== formulaId);
        localStorage.setItem(FORMULAS_KEY, JSON.stringify(updated));
        window.dispatchEvent(new Event('empathy_formulas_updated'));
      }
    } catch (e) {
      console.warn('Failed to remove formula on revert', e);
    }
  };

  const revertAiAction = (versionId: string) => {
    setAiVersionHistory((prev) => {
      const target = prev.find((v) => v.id === versionId);
      if (!target) return prev;

      // Save an automatic pre-revert backup snapshot so no work is ever lost
      let currentFormulas: CrossAnalysisFormula[] = [];
      try {
        const raw = localStorage.getItem(FORMULAS_KEY);
        if (raw) currentFormulas = JSON.parse(raw);
      } catch {
        // ignore
      }

      if (target.actionType === 'backup_before_revert' && Array.isArray(target.snapshot)) {
        try {
          localStorage.setItem(FORMULAS_KEY, JSON.stringify(target.snapshot));
          window.dispatchEvent(new Event('empathy_formulas_updated'));
        } catch {
          // ignore
        }
      } else if (Array.isArray(target.previousFormulasSnapshot)) {
        try {
          localStorage.setItem(FORMULAS_KEY, JSON.stringify(target.previousFormulasSnapshot));
          window.dispatchEvent(new Event('empathy_formulas_updated'));
        } catch {
          // ignore
        }
      } else if (target.targetId) {
        removeStoredFormula(target.targetId);
      }

      const backupSnapshot: AiVersionHistoryItem = {
        id: 'bak_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        timestamp: Date.now(),
        actionType: 'backup_before_revert',
        title: `Pre-Revert Backup (${target.title})`,
        description: `Automatic safety snapshot captured before reverting "${target.title}".`,
        snapshot: currentFormulas,
        changedItems: currentFormulas.map((f) => f.name),
        reverted: false,
      };

      const updated = prev.map((v) =>
        v.id === versionId ? { ...v, reverted: true, revertedAt: Date.now() } : v
      );

      return target.actionType === 'backup_before_revert'
        ? updated
        : [backupSnapshot, ...updated];
    });
  };

  const revertFormulaById = (formulaId: string) => {
    removeStoredFormula(formulaId);
    setAiVersionHistory((prev) =>
      prev.map((v) =>
        v.targetId === formulaId ? { ...v, reverted: true, revertedAt: Date.now() } : v
      )
    );
  };

  return {
    aiVersionHistory,
    activeVersionCount: aiVersionHistory.filter((v) => !v.reverted).length,
    addFormulaFromAi,
    revertAiAction,
    revertFormulaById,
  };
}
