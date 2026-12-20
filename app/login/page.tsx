'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff } from 'lucide-react';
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
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-500 to-blue-700">
      <div className="bg-white p-8 rounded-lg shadow-2xl w-full max-w-md">
        <div className="text-center mb-8">
          <div className="flex justify-center mb-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.png"
              alt="Gpower CRM"
              className="h-16 w-16 rounded-2xl shadow-md object-contain p-1 bg-white border border-gray-100"
            />
          </div>
          <h1 className="text-3xl font-bold text-blue-600 mb-1">Gpower CRM</h1>
          <p className="text-gray-600 text-sm">Sign in to your account</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          {error && (
            <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-2">
              Email Address
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              placeholder="Enter your email"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-gray-700 mb-2">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                className="w-full px-4 py-3 pr-12 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                placeholder="Enter your password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-700"
              >
                {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
          </div>

          <div className="flex items-center">
            <input
              id="remember"
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded"
            />
            <label htmlFor="remember" className="ml-2 block text-sm text-gray-700">
              Remember my email
            </label>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-blue-600 text-white py-3 rounded-lg font-semibold hover:bg-blue-700 transition duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="mt-6 text-center text-sm text-gray-600">
          <p>Made with ❤️ by Gpower</p>
        </div>
      </div>
    </div>
  );
}
