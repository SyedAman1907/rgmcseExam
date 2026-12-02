import { Sun, Moon } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';

export function InstitutionalHeader() {
  const { isDark, toggleTheme } = useAuthStore();

  return (
    <header className="w-full border-b border-[var(--border-color)] bg-[var(--bg-secondary)] px-2.5 sm:px-6 py-2.5 sm:py-3">
      <div className="max-w-7xl mx-auto grid grid-cols-[40px_1fr_76px] sm:grid-cols-[88px_1fr_124px] items-center gap-1.5 sm:gap-4">
        {/* Left: Official RGMCET Logo */}
        <div className="flex items-center justify-start min-w-0">
          <img
            src="/branding/rgmcet-logo.webp"
            alt="RGMCET Logo"
            className="h-9 sm:h-16 md:h-20 w-auto object-contain shrink-0"
          />
        </div>

        {/* Center: Perfectly Centered Institution Name */}
        <div className="text-center min-w-0 px-1">
          <div className="text-[11px] sm:text-base md:text-lg font-bold tracking-tight leading-tight text-[var(--text-primary)] break-words">
            RAJEEV GANDHI MEMORIAL COLLEGE OF ENGINEERING &amp; TECHNOLOGY
          </div>
          <div className="text-[10px] sm:text-xs font-semibold text-[var(--accent-primary)]">
            (AUTONOMOUS), NANDYAL
          </div>
          <div className="text-[10px] sm:text-xs font-medium text-[var(--text-secondary)] truncate">
            Department of Computer Science &amp; Engineering
          </div>
          <div className="hidden sm:block mt-0.5 text-xs font-semibold text-[var(--text-primary)]/80">
            ExamSeat AI — Intelligent Examination Management System
          </div>
        </div>

        {/* Right: Official CSE Department Logo + Theme Toggle */}
        <div className="flex items-center justify-end gap-1 sm:gap-2 min-w-0">
          <img
            src="/branding/cse-logo.webp"
            alt="Department of CSE Logo"
            className="h-8 sm:h-14 md:h-16 w-auto object-contain shrink-0"
          />
          <button
            type="button"
            onClick={toggleTheme}
            className="min-w-[36px] min-h-[36px] sm:min-w-[40px] sm:min-h-[40px] flex items-center justify-center rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] hover:opacity-80 transition shrink-0"
            aria-label="Toggle theme"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </header>
  );
}
