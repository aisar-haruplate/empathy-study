import React, { useEffect, useState } from 'react';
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
import { SlidingPillTabs } from '../ui/SlidingPillTabs';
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
      fullLabel: '1. Transcribe',
      icon: <FileText className="w-3.5 h-3.5" />,
      isDone: isStep1Done,
      progressText: recordCount > 0 ? `${completedTranscriptCount}/${recordCount}` : undefined,
    },
    {
      id: 'module2_clean' as ActiveModule,
      shortNumber: '2',
      shortLabel: 'Clean',
      fullLabel: '2. Clean Text',
      icon: <AssistantIcon className="w-3.5 h-3.5" />,
      isDone: isStep2Done,
      progressText: cleanableTotal > 0 ? `${cleanedCount}/${cleanableTotal}` : undefined,
    },
    {
      id: 'module3_decode' as ActiveModule,
      shortNumber: '3',
      shortLabel: 'Decode',
      fullLabel: '3. Decode Themes',
      icon: <PieChart className="w-3.5 h-3.5" />,
      isDone: isStep3Done,
      progressText: decodableTotal > 0 ? `${decodedCount}/${decodableTotal}` : undefined,
    },
    {
      id: 'module4_cross' as ActiveModule,
      shortNumber: '4',
      shortLabel: 'Cross',
      fullLabel: '4. Cross-Analysis',
      icon: <GitCompare className="w-3.5 h-3.5" />,
      isDone: isStep4Done,
      progressText: isStep4Done ? 'Ready' : undefined,
    },
  ];

  return (
    <header className="border-b border-[#D5DDD8]/70 bg-[#FDFCF8]/90 backdrop-blur-md sticky top-0 z-30 w-full max-w-full">
      <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-5 py-2.5">
        <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-2 xl:gap-3 w-full">
          {/* Left: Brand Identity + Sun/Moon Theme Toggle */}
          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0 min-w-0">
            <div
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl border-0 bg-[#EAF1FA] text-[#528BCA] dark:bg-[#22d3ee]/10 dark:text-[#22d3ee] flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <HeartHandshake className="w-6 h-6" strokeWidth={1.85} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold text-[#292524] tracking-[-0.02em] leading-none truncate">
                  <span className="sm:hidden">Empathy Study</span>
                  <span className="hidden sm:inline">Empathy Study</span>
                </h1>
                <span className="hidden xl:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#F7F5F0] text-[#57534E] border border-[#EAE6DF]">
                  ADKOTM Studio
                </span>
              </div>
              <p className="hidden sm:block font-hand text-[17px] leading-none text-[#78716C] mt-0.5">
                family habits, decoded into better food
              </p>
            </div>

            <div className="h-6 w-px bg-[#E2E6E4] dark:bg-[#2A332F] shrink-0" aria-hidden="true" />

            <button
              type="button"
              role="switch"
              aria-checked={isDark}
              aria-label="Toggle light and dark mode"
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              onClick={() => setIsDark((prev) => !prev)}
              className="relative inline-flex items-center rounded-full p-1 border-0 outline-none focus-visible:ring-2 focus-visible:ring-[#528BCA]/40 bg-[#F2F5F3] shadow-[0_1px_4px_rgba(30,36,33,0.06)] dark:bg-white/[0.06]! dark:border-0! dark:shadow-[0_2px_10px_rgba(0,0,0,0.35)] cursor-pointer shrink-0"
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute top-1 left-1 h-7 w-7 rounded-full border-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform bg-white shadow-[0_2px_6px_rgba(30,36,33,0.12)] dark:bg-[#528BCA]/20! dark:border-0! dark:backdrop-blur-none! dark:shadow-[0_2px_8px_rgba(82,139,202,0.28)]! ${
                  isDark ? 'translate-x-7' : 'translate-x-0'
                }`}
              />
              <span
                className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center transition-colors duration-200 ${
                  !isDark
                    ? 'text-[#E5B822]'
                    : 'text-[#8A9690] dark:text-[#64748B]!'
                }`}
              >
                <Sun className="w-4 h-4" />
              </span>
              <span
                className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center transition-colors duration-200 ${
                  isDark
                    ? 'text-[#528BCA] dark:text-[#528BCA]!'
                    : 'text-[#8A9690]'
                }`}
              >
                <Moon className="w-4 h-4" />
              </span>
            </button>
          </div>

          {/* Center: Material You Gliding 4-Step Pill Stepper (horizontally scrollable on mobile/tablet) */}
          <div className="order-3 xl:order-2 w-full xl:w-auto overflow-x-auto no-scrollbar -mx-1 px-1">
            <SlidingPillTabs
              as="nav"
              ariaLabel="Workflow Steps"
              size="md"
              value={activeModule}
              onChange={onSelectModule}
              className="w-max min-w-full sm:w-auto"
              tabClassName="px-3 lg:px-3 xl:px-3.5 min-h-[40px] sm:min-h-[36px]"
              items={steps.map((step) => {
                const isActive = activeModule === step.id;
                return {
                  value: step.id,
                  title: `${step.fullLabel}${step.isDone ? ' (Completed)' : ''}`,
                  label: (
                    <>
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] shrink-0 font-medium tabular-nums transition-colors duration-200 ${
                          step.isDone
                            ? isActive
                              ? 'bg-white/25 text-white'
                              : 'bg-[#DDF3ED] dark:bg-[#4ade80]/15 text-[#133830] dark:text-[#4ade80]'
                            : isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-[#E7ECE9] dark:bg-white/[0.06] text-[#444846] dark:text-[#94A3B8]'
                        }`}
                      >
                        {step.isDone ? <CheckCircle2 className="w-3.5 h-3.5" /> : step.shortNumber}
                      </span>

                      {/* Adaptive Text Label for Mobile vs Tablet vs Desktop */}
                      <span className="text-xs xl:text-sm tracking-[-0.01em] whitespace-nowrap">
                        <span className="lg:hidden">{step.shortLabel}</span>
                        <span className="hidden lg:inline">{step.fullLabel}</span>
                      </span>

                      {step.isDone ? (
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.2 rounded-full shrink-0 transition-colors duration-200 ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-[#DDF3ED] dark:bg-[#4ade80]/15 text-[#133830] dark:text-[#4ade80]'
                          }`}
                        >
                          ✓
                        </span>
                      ) : step.progressText ? (
                        <span
                          className={`text-[10px] font-medium px-1.5 py-0.2 rounded-full shrink-0 hidden md:inline-block tabular-nums transition-colors duration-200 ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-[#E7ECE9] dark:bg-white/[0.06] text-[#444846] dark:text-[#94A3B8]'
                          }`}
                        >
                          {step.progressText}
                        </span>
                      ) : null}
                    </>
                  ),
                };
              })}
            />
          </div>

          {/* Right: Actions (Version History & AI Copilot) */}
          <div className="order-2 xl:order-3 flex items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="md"
              onClick={onOpenVersionHistory}
              title="Audit and revert any changes or charts created by the AI Assistant"
              className="shrink-0 min-h-[44px] sm:min-h-[40px]"
            >
              <History className="w-4 h-4 text-[#528BCA] shrink-0" />
              <span className="hidden md:inline">History</span>
              {activeVersionCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[11px] font-semibold bg-[#FDF3C7] text-[#3B2E00] tabular-nums">
                  {activeVersionCount}
                </span>
              )}
            </Button>

            {onOpenAiAssistant && (
              <Button
                variant="mint"
                size="md"
                onClick={onOpenAiAssistant}
                title="AI Analytics Copilot - Ask questions, create charts & formulas"
                className="shrink-0 min-h-[44px] sm:min-h-[40px]"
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
