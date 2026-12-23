'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Mail, Lock, AlertCircle, Loader2, ArrowRight } from 'lucide-react';
import { getDefaultLandingRoute } from '@/lib/auth/usePageGuard';
import { getDeviceInfo } from '@/lib/deviceClient';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    // Scrub any legacy plaintext password stored by older versions
    localStorage.removeItem('rememberedPassword');
    const savedEmail = localStorage.getItem('rememberedEmail');
    if (savedEmail) {
      const rafId = requestAnimationFrame(() => {
        setEmail(savedEmail);
        setRememberMe(true);
      });
      return () => cancelAnimationFrame(rafId);
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);

    let succeeded = false;
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password, device: getDeviceInfo() }),
      });

      const responseText = await response.text();
      let data: {
        success?: boolean;
        message?: string;
        error?: string;
        data?: {
          id?: string;
          _id?: string;
          email?: string;
          role?: string;
          firstname?: string;
          lastname?: string;
          permissions?: Record<string, boolean>;
        };
      };
      try {
        data = JSON.parse(responseText);
      } catch {
        setError(
          `Server error (${response.status}): ${responseText.trim() || 'Internal server error'}`
        );
        return;
      }

      if (response.ok && data.success && data.data) {
        if (rememberMe) {
          localStorage.setItem('rememberedEmail', email.trim());
        } else {
          localStorage.removeItem('rememberedEmail');
        }
        // Never persist plaintext passwords in localStorage
        localStorage.removeItem('rememberedPassword');

        const userId = data.data.id || data.data._id || '';
        localStorage.setItem('user', JSON.stringify(data.data));
        localStorage.setItem('userEmail', data.data.email || '');
        localStorage.setItem('userId', userId);
        succeeded = true;
        router.replace(getDefaultLandingRoute(data.data));
      } else {
        const errorDetail = data.error
          ? `${data.message || 'Error'}: ${data.error}`
          : data.message || 'Login failed';
        setError(errorDetail);
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : 'Server did not respond. Please check your database connection.';
      setError(`Connection error: ${message}`);
    } finally {
      if (!succeeded) {
        setLoading(false);
      }
    }
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 sm:p-6 bg-slate-50 overflow-hidden">
      {/* Subtle Clean Modern SaaS ambient background */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 65% 50% at 20% 0%, rgba(37, 99, 235, 0.14), transparent 65%), radial-gradient(ellipse 60% 45% at 85% 100%, rgba(79, 70, 229, 0.13), transparent 65%), radial-gradient(#cbd5e1 1px, transparent 1px)',
          backgroundSize: '100% 100%, 100% 100%, 24px 24px',
        }}
      />

      <div className="relative w-full max-w-[420px] animate-[gp-scale-in_0.24s_cubic-bezier(0.16,1,0.3,1)_both]">
        <div className="bg-white/95 backdrop-blur-xl rounded-3xl border border-slate-200/90 shadow-[0_24px_60px_-16px_rgba(37,99,235,0.16),0_4px_16px_-4px_rgba(15,23,42,0.06)] overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-500" />

          <div className="p-7 sm:p-9">
            <div className="text-center mb-7">
              <div className="inline-flex items-center justify-center h-16 w-16 rounded-2xl bg-gradient-to-br from-blue-50 to-indigo-100/80 border border-indigo-200/70 p-2 shadow-sm mb-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo.png"
                  alt="Gpower CRM"
                  className="h-full w-full object-contain rounded-lg"
                />
              </div>
              <div className="inline-flex items-center gap-1.5 mb-1">
                <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
                  Gpower CRM
                </h1>
              </div>
              <p className="text-sm text-slate-500">
                Sign in to your store &amp; POS workspace
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="flex items-start gap-2.5 bg-rose-50 border border-rose-200/90 text-rose-700 px-3.5 py-3 rounded-xl text-xs font-medium leading-relaxed">
                  <AlertCircle className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="email"
                  className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5"
                >
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                    className="gp-input pl-10 py-2.5"
                    placeholder="you@gpower.com"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    className="gp-input pl-10 pr-11 py-2.5"
                    placeholder="Enter your password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <label
                  htmlFor="remember"
                  className="inline-flex items-center gap-2 cursor-pointer select-none"
                >
                  <input
                    id="remember"
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600 accent-indigo-600 cursor-pointer"
                  />
                  <span className="text-sm text-slate-600">Remember my email</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="gp-btn-primary w-full py-3 mt-2 text-sm"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  <>
                    <span>Sign In</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          </div>

          <div className="px-7 py-3.5 bg-slate-50/80 border-t border-slate-100 text-center">
            <p className="text-xs text-slate-400 font-medium">
              Gpower Frozen Foods · Secure POS &amp; Inventory Suite
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
