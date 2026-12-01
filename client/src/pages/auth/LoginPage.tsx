import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, User, Lock, ArrowRight, CheckCircle2, Search } from 'lucide-react';
import { api } from '../../services/api';
import { useAuthStore } from '../../stores/authStore';
import { InstitutionalHeader } from '../../components/InstitutionalHeader';
import { GlobalFooter } from '../../components/GlobalFooter';
import { TextShimmer } from '../../components/TextShimmer';

export default function LoginPage() {
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const navigate = useNavigate();
  const { setAuth } = useAuthStore();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);

    try {
      const res = await api.post('/auth/login', {
        identifier: userId.trim(),
        password,
      });
      const { user, accessToken } = res.data.data;
      setAuth(user, accessToken);

      if (user.role === 'ADMIN') navigate('/admin');
      else navigate('/faculty');
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message || 'Authentication failed. Please check your credentials.';
      setError(message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)] overflow-x-hidden">
      <InstitutionalHeader />

      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-2 rounded-[24px] overflow-hidden border border-[var(--border-color)] shadow-sm bg-[var(--bg-secondary)]">
          {/* Left Panel */}
          <div className="hidden lg:flex flex-col justify-between p-10 bg-[var(--bg-primary)]/60 border-r border-[var(--border-color)]">
            <div>
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[var(--selected-bg)] text-xs font-semibold text-[var(--accent-primary)] mb-6">
                Academic Year 2026–2027 • Staff Portal
              </div>
              <h1 className="text-3xl font-semibold tracking-tight leading-tight">
                Examinations, simplified.
              </h1>
              <p className="mt-3 text-sm text-[var(--text-secondary)] leading-relaxed">
                Administrator and Faculty examination management, intelligent seating allocation,
                and attendance reporting for RGMCET CSE.
              </p>
            </div>

            <ul className="space-y-2.5 text-xs text-[var(--text-secondary)] my-8">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                Administrator faculty-subject allocation &amp; oversight
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                Faculty semester nominal setup &amp; examination scheduling
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                S-shaped serpentine A4 attendance PDF &amp; Excel reports
              </li>
            </ul>

            <Link
              to="/"
              className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--accent-primary)] hover:underline"
            >
              <Search className="w-3.5 h-3.5" />
              Are you a student? Find Your Examination Seat →
            </Link>
          </div>

          {/* Right Panel: Staff Login Form */}
          <div className="p-6 sm:p-10 flex flex-col justify-center">
            <div className="mb-6">
              <h2 className="text-2xl font-semibold tracking-tight">Faculty &amp; Admin Login</h2>
              <p className="text-sm text-[var(--text-secondary)] mt-1">
                Sign in with your institutional staff credentials
              </p>
            </div>

            {error && (
              <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-[var(--error)] text-sm">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  User ID
                </label>
                <div className="relative">
                  <User className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
                  <input
                    type="text"
                    required
                    value={userId}
                    onChange={(e) => setUserId(e.target.value)}
                    placeholder="Admin@rgmcet.edu.in"
                    className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-11 pl-10 pr-10 rounded-xl border border-[var(--border-color)] bg-[var(--bg-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-75 transition"
              >
                {loading ? (
                  <TextShimmer text="Signing in..." className="!text-white/90" />
                ) : (
                  <>
                    Sign In
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-6 pt-4 border-t border-[var(--border-color)] flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <Link to="/" className="text-[var(--accent-primary)] font-medium hover:underline">
                Find My Examination Seat
              </Link>
              <span>RGMCET CSE</span>
            </div>
          </div>
        </div>
      </main>

      <GlobalFooter />
    </div>
  );
}
