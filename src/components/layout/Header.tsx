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
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#EEF4FB] border border-[#D4E3F5] text-[#528BCA] flex items-center justify-center shrink-0 shadow-2xs"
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
              className="inline-flex items-center p-0.5 rounded-full border-0 bg-[#F2F5F3] dark:bg-[#222926] shadow-[0_1px_4px_rgba(30,36,33,0.08)] dark:shadow-[0_1px_5px_rgba(0,0,0,0.28)] cursor-pointer transition-all duration-200 shrink-0"
            >
              <span
                className={`w-6 h-6 rounded-full flex items-center justify-center transition-all duration-200 ${
                  !isDark
                    ? 'bg-[#FEFBEB] text-[#E5B822] ring-1 ring-[#F7D147] shadow-2xs'
                    : 'text-[#A3B0AA] hover:text-[#F3F6F4]'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
              </span>
              <span
                className={`w-6 h-6 rounded-full flex items-center justify-center transition-all duration-200 ${
                  isDark
                    ? 'bg-[#528BCA] text-[#96D6C7] shadow-2xs'
                    : 'text-[#78716C] hover:text-[#1E2421]'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
              </span>
            </button>
          </div>

          {/* Center: Material You Gliding 4-Step Pill Stepper */}
          <SlidingPillTabs
            as="nav"
            ariaLabel="Workflow Steps"
            size="md"
            value={activeModule}
            onChange={onSelectModule}
            className="order-3 xl:order-2"
            tabClassName="px-2.5 lg:px-3 xl:px-3.5"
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
                            : 'bg-[#DDF3ED] dark:bg-[#4FA896]/25 text-[#133830] dark:text-[#96D6C7]'
                          : isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-[#E7ECE9] dark:bg-[#2A332F] text-[#444846] dark:text-[#C4D0CA]'
                      }`}
                    >
                      {step.isDone ? <CheckCircle2 className="w-3.5 h-3.5" /> : step.shortNumber}
                    </span>

                    {/* Adaptive Text Label for Mobile vs Tablet vs Desktop */}
                    <span className="text-xs xl:text-sm tracking-[-0.01em] whitespace-nowrap">
                      <span className="sm:hidden">{isActive ? step.shortLabel : ''}</span>
                      <span className="hidden sm:inline lg:hidden">
                        {step.shortNumber}. {step.shortLabel}
                      </span>
                      <span className="hidden lg:inline">{step.fullLabel}</span>
                    </span>

                    {step.isDone ? (
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.2 rounded-full shrink-0 transition-colors duration-200 ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-[#DDF3ED] dark:bg-[#4FA896]/25 text-[#133830] dark:text-[#96D6C7]'
                        }`}
                      >
                        ✓
                      </span>
                    ) : step.progressText ? (
                      <span
                        className={`text-[10px] font-medium px-1.5 py-0.2 rounded-full shrink-0 hidden md:inline-block tabular-nums transition-colors duration-200 ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : 'bg-[#E7ECE9] dark:bg-[#2A332F] text-[#444846] dark:text-[#C4D0CA]'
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

          {/* Right: Actions (Version History & AI Copilot) */}
          <div className="order-2 xl:order-3 flex items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="md"
              onClick={onOpenVersionHistory}
              title="Audit and revert any changes or charts created by the AI Assistant"
              className="shrink-0"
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
                className="shrink-0"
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
