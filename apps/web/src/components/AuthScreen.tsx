'use client';

import { useState } from 'react';
import { FileText } from 'lucide-react';
import { login, setToken, signup } from '@/lib/api';
import type { User } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';

interface AuthScreenProps {
  onAuthed: (user: User) => void;
}

export function AuthScreen({ onAuthed }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === 'signup'
          ? await signup({ name, email, password })
          : await login({ email, password });
      setToken(res.token);
      onAuthed(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-zinc-50/70 px-4">
      <div className="w-full max-w-sm bg-white border border-zinc-200 rounded-lg shadow-xs p-7">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="h-8 w-8 rounded-md bg-teal-700 text-white flex items-center justify-center">
            <FileText className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-sm font-semibold text-zinc-950 tracking-tight">
              ViralLens
            </h1>
            <p className="text-xs text-zinc-500">
              Private document workspace
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 rounded-md mb-5">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`py-1.5 text-xs font-medium rounded transition cursor-pointer ${
              mode === 'login'
                ? 'bg-white text-zinc-950 shadow-2xs'
                : 'text-zinc-600 hover:text-zinc-950'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
            className={`py-1.5 text-xs font-medium rounded transition cursor-pointer ${
              mode === 'signup'
                ? 'bg-white text-zinc-950 shadow-2xs'
                : 'text-zinc-600 hover:text-zinc-950'
            }`}
          >
            Create account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'signup' && (
            <div className="space-y-1">
              <label className="block text-xs font-medium text-zinc-700">
                Full name
              </label>
              <Input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jane Doe"
              />
            </div>
          )}

          <div className="space-y-1">
            <label className="block text-xs font-medium text-zinc-700">
              Email
            </label>
            <Input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium text-zinc-700">
              Password
            </label>
            <Input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min. 8 characters"
            />
          </div>

          {error && (
            <div className="text-xs text-zinc-900 bg-zinc-100 border border-zinc-300 rounded-md px-3 py-2">
              {error}
            </div>
          )}

          <Button type="submit" disabled={loading} className="w-full" size="lg">
            {loading
              ? 'Please wait...'
              : mode === 'signup'
              ? 'Create workspace'
              : 'Continue'}
          </Button>
        </form>

        <Separator className="my-5" />

        <p className="text-[11px] text-zinc-500 text-center">
          Tenant-isolated storage · Grounded inline citations
        </p>
      </div>
    </div>
  );
}
