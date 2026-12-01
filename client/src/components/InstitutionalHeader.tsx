import { Sun, Moon } from 'lucide-react';
import { useAuthStore } from '../stores/authStore';

export function InstitutionalHeader() {
  const { isDark, toggleTheme } = useAuthStore();

  return (
    <header className="w-full border-b border-[var(--border-color)] bg-[var(--bg-secondary)] px-3 sm:px-6 py-3">
      <div className="max-w-7xl mx-auto grid grid-cols-[52px_1fr_52px] sm:grid-cols-[88px_1fr_88px] items-center gap-2 sm:gap-4">
        {/* Left: Official RGMCET Logo */}
        <div className="flex items-center justify-start">
          <img
            src="/branding/rgmcet-logo.webp"
            alt="RGMCET Logo"
            className="h-12 sm:h-20 w-auto object-contain"
          />
        </div>

        {/* Center: Perfectly Centered Institution Name */}
        <div className="text-center min-w-0">
          <div className="text-xs sm:text-base md:text-lg font-bold tracking-tight leading-snug text-[var(--text-primary)]">
            RAJEEV GANDHI MEMORIAL COLLEGE OF ENGINEERING &amp; TECHNOLOGY
          </div>
          <div className="text-[11px] sm:text-xs font-semibold text-[var(--accent-primary)]">
            (AUTONOMOUS), NANDYAL
          </div>
          <div className="text-[11px] sm:text-xs font-medium text-[var(--text-secondary)]">
            Department of Computer Science &amp; Engineering
          </div>
          <div className="mt-0.5 text-[10px] sm:text-xs font-semibold text-[var(--text-primary)]/80">
            ExamSeat AI — Intelligent Examination Management System
          </div>
        </div>

        {/* Right: Official CSE Department Logo + Theme Toggle */}
        <div className="flex items-center justify-end gap-2">
          <img
            src="/branding/cse-logo.webp"
            alt="Department of CSE Logo"
            className="h-10 sm:h-16 w-auto object-contain"
          />
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] hover:opacity-80 transition"
            aria-label="Toggle theme"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </header>
  );
}
