import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { User } from 'firebase/auth';
import {
  CheckCircle2,
  FileText,
  PieChart,
  GitCompare,
  History,
  HeartHandshake,
  Sun,
  Moon,
} from 'lucide-react';
import { AssistantIcon } from '../AssistantIcon';
import { Button } from '../ui/Button';
import { ActiveModule } from '../../types';

export interface HeaderProps {
  user?: User | null;
  activeModule: ActiveModule;
  onSelectModule: (module: ActiveModule) => void;
  isConnectingGoogle?: boolean;
  onConnectGoogle?: () => void;
  onLogout?: () => void;
  onOpenDriveModal?: () => void;
  onOpenUniversalUpload?: () => void;
  onOpenAiAssistant?: () => void;
  // Step counts & completions
  recordCount: number;
  completedTranscriptCount: number;
  cleanedCount: number;
  cleanableTotal: number;
  decodedCount: number;
  decodableTotal: number;
  evaluatedCount: number;
  // Version Control
  onOpenVersionHistory: () => void;
  activeVersionCount: number;
}

export const Header: React.FC<HeaderProps> = ({
  activeModule,
  onSelectModule,
  recordCount,
  completedTranscriptCount,
  cleanedCount,
  cleanableTotal,
  decodedCount,
  decodableTotal,
  evaluatedCount,
  onOpenVersionHistory,
  activeVersionCount,
  onOpenAiAssistant,
}) => {
  // Persistent Light / Dark mode state (defaults to 'light', synced with localStorage & <html>.dark)
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('empathy-study-theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('empathy-study-theme', isDark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [isDark]);

  // Step completion logic
  const isStep1Done = recordCount > 0 && completedTranscriptCount >= recordCount;
  const isStep2Done = cleanableTotal > 0 && cleanedCount >= cleanableTotal;
  const isStep3Done = decodableTotal > 0 && decodedCount >= decodableTotal;
  const isStep4Done = evaluatedCount > 0 || (recordCount > 0 && decodedCount > 0);

  const steps = [
    {
      id: 'module1_transcript' as ActiveModule,
      shortNumber: '1',
      shortLabel: 'Transcribe',
      fullLabel: 'Step 1: Transcribe',
      icon: <FileText className="w-3.5 h-3.5" />,
      isDone: isStep1Done,
      progressText: recordCount > 0 ? `${completedTranscriptCount}/${recordCount}` : undefined,
    },
    {
      id: 'module2_clean' as ActiveModule,
      shortNumber: '2',
      shortLabel: 'Clean',
      fullLabel: 'Step 2: Clean Text',
      icon: <AssistantIcon className="w-3.5 h-3.5" />,
      isDone: isStep2Done,
      progressText: cleanableTotal > 0 ? `${cleanedCount}/${cleanableTotal}` : undefined,
    },
    {
      id: 'module3_decode' as ActiveModule,
      shortNumber: '3',
      shortLabel: 'Decode',
      fullLabel: 'Step 3: Decode Themes',
      icon: <PieChart className="w-3.5 h-3.5" />,
      isDone: isStep3Done,
      progressText: decodableTotal > 0 ? `${decodedCount}/${decodableTotal}` : undefined,
    },
    {
      id: 'module4_cross' as ActiveModule,
      shortNumber: '4',
      shortLabel: 'Cross',
      fullLabel: 'Step 4: Cross-Analysis',
      icon: <GitCompare className="w-3.5 h-3.5" />,
      isDone: isStep4Done,
      progressText: isStep4Done ? 'Ready' : undefined,
    },
  ];

  return (
    <header className="sticky top-0 z-30 w-full max-w-full px-3 sm:px-5 pt-2.5 pb-1.5 pointer-events-none">
      <div className="pointer-events-auto w-full max-w-[1440px] mx-auto rounded-2xl min-[1380px]:rounded-full glass-chrome-surface px-3.5 sm:px-4 py-2">
        <div className="flex flex-wrap min-[1380px]:flex-nowrap items-center justify-between gap-2.5 min-[1380px]:gap-3 w-full">
          {/* Left: HaruPlate Brand Identity */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full border border-[#528BCA]/20 bg-[#EAF1FA] text-[#528BCA] dark:bg-[#528BCA]/20! dark:text-[#22d3ee]! flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <HeartHandshake className="w-5 h-5" strokeWidth={1.85} />
            </div>
            <div className="shrink-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold text-[#0F172A] dark:text-[#F8FAFC]! tracking-[-0.02em] leading-tight whitespace-nowrap">
                  Empathy Study
                </h1>
                <span className="hidden sm:inline-flex min-[1380px]:hidden 2xl:inline-flex items-center px-2 py-0.5 shrink-0 whitespace-nowrap rounded-md text-[10px] font-semibold bg-[#EAF1FA] dark:bg-[#528BCA]/20! text-[#234B78] dark:text-[#93C5FD]! border border-[#528BCA]/20">
                  ADKOTM Studio
                </span>
              </div>
              <p className="hidden sm:block font-hand text-[17px] leading-[1.2] text-[#64748B] dark:text-[#94A3B8]! whitespace-nowrap mt-0.5">
                family habits, decoded into better food
              </p>
            </div>
          </div>

          {/* Center: Floating Pill Step Navigation with Framer Motion layoutId="activeStepPill" */}
          <div className="order-3 min-[1380px]:order-2 w-full min-[1380px]:w-auto flex justify-start sm:justify-center min-w-0 max-w-full overflow-x-auto no-scrollbar">
            <nav
              aria-label="Workflow Steps"
              role="tablist"
              className="relative inline-flex items-center gap-1 p-1 rounded-full bg-[#F5F4EF] dark:bg-white/[0.04]! border border-slate-900/[0.08] dark:border-white/[0.08]! w-max"
            >
              {steps.map((step) => {
                const isActive = activeModule === step.id;
                return (
                  <button
                    key={step.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    title={`${step.fullLabel}${step.isDone ? ' (Completed)' : ''}`}
                    onClick={() => onSelectModule(step.id)}
                    className={`relative z-10 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-full text-xs 2xl:text-[13px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
                      isActive
                        ? 'text-white font-semibold'
                        : 'text-[#64748B] dark:text-[#94A3B8]! hover:text-[#0F172A] dark:hover:text-[#F8FAFC]!'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="activeStepPill"
                        transition={{ type: 'spring', stiffness: 440, damping: 34 }}
                        aria-hidden="true"
                        className="absolute inset-0 -z-10 rounded-full bg-[#528BCA] shadow-[0_2px_10px_-2px_rgba(82,139,202,0.45)]"
                      />
                    )}

                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] shrink-0 font-semibold tabular-nums transition-colors duration-200 ${
                        step.isDone
                          ? isActive
                            ? 'bg-white/25 text-white'
                            : 'bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]!'
                          : isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-900/[0.06] dark:bg-white/[0.08]! text-[#475569] dark:text-[#94A3B8]!'
                      }`}
                    >
                      {step.isDone ? <CheckCircle2 className="w-3.5 h-3.5" /> : step.shortNumber}
                    </span>

                    <span className="tracking-[-0.01em] whitespace-nowrap">
                      <span className="lg:hidden">{step.shortLabel}</span>
                      <span className="hidden lg:inline">{step.fullLabel}</span>
                    </span>

                    {step.isDone ? (
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.2 rounded-full shrink-0 transition-colors duration-200 ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-[#10B981]/15 text-[#047857] dark:text-[#34D399]!'
                        }`}
                      >
                        ✓
                      </span>
                    ) : step.progressText ? (
                      <span
                        className={`text-[10px] font-medium px-1.5 py-0.2 rounded-full shrink-0 hidden md:inline-block tabular-nums transition-colors duration-200 ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-slate-900/[0.06] dark:bg-white/[0.08]! text-[#475569] dark:text-[#94A3B8]!'
                        }`}
                      >
                        {step.progressText}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right: Animated Light/Dark Switch + Version History + AI Copilot */}
          <div className="order-2 min-[1380px]:order-3 flex items-center gap-2 shrink-0">
            <button
              type="button"
              role="switch"
              aria-checked={isDark}
              aria-label="Toggle light and dark mode"
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              onClick={() => setIsDark((prev) => !prev)}
              className="relative inline-flex items-center rounded-full p-1 border border-slate-900/[0.08] dark:border-white/[0.1]! bg-[#F5F4EF] dark:bg-white/[0.06]! cursor-pointer shrink-0"
            >
              <motion.span
                aria-hidden="true"
                animate={{ x: isDark ? 28 : 0 }}
                transition={{ type: 'spring', stiffness: 460, damping: 30 }}
                className="pointer-events-none absolute top-1 left-1 h-7 w-7 rounded-full bg-white shadow-[0_1px_4px_rgba(15,23,42,0.14)] dark:bg-[#528BCA]/28! dark:shadow-none!"
              />
              <span
                className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center transition-colors duration-150 ${
                  !isDark ? 'text-[#B45309]' : 'text-[#94A3B8]'
                }`}
              >
                <Sun className="w-4 h-4" aria-hidden="true" />
              </span>
              <span
                className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center transition-colors duration-150 ${
                  isDark ? 'text-[#22d3ee]' : 'text-[#64748B]'
                }`}
              >
                <Moon className="w-4 h-4" aria-hidden="true" />
              </span>
            </button>

            <Button
              variant="secondary"
              size="md"
              onClick={onOpenVersionHistory}
              title="Audit and revert any changes or charts created by the AI Assistant"
              className="shrink-0 min-h-[40px]"
            >
              <History className="w-4 h-4 text-[#528BCA] dark:text-[#22d3ee]! shrink-0" aria-hidden="true" />
              <span className="hidden md:inline">History</span>
              {activeVersionCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[11px] font-semibold bg-[#FDF3C7] text-[#3B2E00] tabular-nums">
                  {activeVersionCount}
                </span>
              )}
            </Button>

            {onOpenAiAssistant && (
              <Button
                variant="primary"
                size="md"
                onClick={onOpenAiAssistant}
                title="AI Analytics Copilot - Ask questions, create charts & formulas"
                className="shrink-0 min-h-[40px] bg-[#528BCA] hover:bg-[#4178B6] border-0"
              >
                <AssistantIcon className="w-4 h-4 shrink-0" />
                <span className="font-semibold">AI</span>
                <span className="hidden lg:inline font-medium">Copilot</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
