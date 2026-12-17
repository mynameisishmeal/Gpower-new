'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export default function Home() {
  const router = useRouter();

  useEffect(() => {
    let active = true;
    fetch('/api/auth/me')
      .then((res) => {
        if (!active) return;
        router.replace(res.ok ? '/dashboard' : '/login');
      })
      .catch(() => {
        if (active) router.replace('/login');
      });

    return () => {
      active = false;
    };
  }, [router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-500 to-blue-700">
      <div className="text-center text-white">
        <h1 className="text-6xl font-bold mb-4">Gpower CRM</h1>
        <p className="text-xl mb-8">Next.js Edition</p>
        <div className="animate-spin rounded-full h-16 w-16 border-t-2 border-b-2 border-white mx-auto"></div>
        <p className="mt-4">Loading...</p>
      </div>
    </div>
  );
}
