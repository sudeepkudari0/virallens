'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { getByokSettings, saveByokSettings, verifyAiKey } from '@/lib/api';
import type { ByokSettings, LLMProvider } from '@/lib/types';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (settings: ByokSettings) => void;
}

const PROVIDERS: Array<{ id: LLMProvider; label: string; placeholder: string }> = [
  { id: 'openai', label: 'OpenAI', placeholder: 'sk-...' },
  { id: 'gemini', label: 'Google Gemini', placeholder: 'AIza...' },
  { id: 'anthropic', label: 'Anthropic', placeholder: 'sk-ant-...' },
];

export function SettingsDialog({
  open,
  onOpenChange,
  onSaved,
}: SettingsDialogProps) {
  const [byok, setByok] = useState<ByokSettings>({});
  const [selectedProvider, setSelectedProvider] = useState<LLMProvider>('openai');
  const [keyInput, setKeyInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (open) {
      const current = getByokSettings();
      setByok(current);
      const active = current.provider || 'openai';
      setSelectedProvider(active);
      setKeyInput(getKeyForProvider(current, active));
      setStatusMsg(null);
    }
  }, [open]);

  function getKeyForProvider(settings: ByokSettings, p: LLMProvider): string {
    if (p === 'openai') return settings.openaiApiKey || '';
    if (p === 'gemini') return settings.geminiApiKey || '';
    return settings.anthropicApiKey || '';
  }

  function handleSelectProvider(p: LLMProvider) {
    setSelectedProvider(p);
    setKeyInput(getKeyForProvider(byok, p));
    setStatusMsg(null);
  }

  async function handleVerifyAndSave(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = keyInput.trim();
    if (!trimmed) {
      // Allow clearing a key
      const updated: ByokSettings = { ...byok };
      if (selectedProvider === 'openai') delete updated.openaiApiKey;
      if (selectedProvider === 'gemini') delete updated.geminiApiKey;
      if (selectedProvider === 'anthropic') delete updated.anthropicApiKey;
      if (updated.modelsByProvider) {
        delete updated.modelsByProvider[selectedProvider];
      }
      saveByokSettings(updated);
      setByok(updated);
      onSaved(updated);
      setStatusMsg({ type: 'success', text: 'API key cleared.' });
      return;
    }

    setVerifying(true);
    setStatusMsg(null);

    try {
      const res = await verifyAiKey({
        provider: selectedProvider,
        apiKey: trimmed,
      });

      if (!res.valid) {
        setStatusMsg({
          type: 'error',
          text: res.error || 'Verification failed. Check your API key.',
        });
        return;
      }

      const nextModels = {
        ...(byok.modelsByProvider || {}),
        [selectedProvider]: {
          chatModels: res.chatModels,
          embedModels: res.embedModels,
        },
      };

      const defaultChat =
        selectedProvider === 'openai' && res.chatModels.includes('gpt-4o-mini')
          ? 'gpt-4o-mini'
          : selectedProvider === 'gemini' && res.chatModels.includes('gemini-2.0-flash')
          ? 'gemini-2.0-flash'
          : res.chatModels[0];

      const defaultEmbed =
        selectedProvider === 'openai' &&
        res.embedModels.includes('text-embedding-3-small')
          ? 'text-embedding-3-small'
          : res.embedModels[0];

      const updated: ByokSettings = {
        ...byok,
        provider: selectedProvider,
        ...(selectedProvider === 'openai' ? { openaiApiKey: trimmed } : {}),
        ...(selectedProvider === 'gemini' ? { geminiApiKey: trimmed } : {}),
        ...(selectedProvider === 'anthropic' ? { anthropicApiKey: trimmed } : {}),
        chatModel: defaultChat,
        embedModel: defaultEmbed || byok.embedModel,
        modelsByProvider: nextModels,
      };

      saveByokSettings(updated);
      setByok(updated);
      onSaved(updated);
      setStatusMsg({
        type: 'success',
        text: `Verified (${res.chatModels.length} chat models${
          res.embedModels.length > 0
            ? `, ${res.embedModels.length} embedding models`
            : ''
        }).`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Verification failed',
      });
    } finally {
      setVerifying(false);
    }
  }

  function handleModelChange(field: 'chatModel' | 'embedModel', value: string) {
    const updated: ByokSettings = {
      ...byok,
      provider: selectedProvider,
      [field]: value,
    };
    saveByokSettings(updated);
    setByok(updated);
    onSaved(updated);
  }

  const providerMeta = PROVIDERS.find((p) => p.id === selectedProvider)!;
  const cachedModels = byok.modelsByProvider?.[selectedProvider];
  const chatModels = cachedModels?.chatModels || [];
  const embedModels = cachedModels?.embedModels || [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl p-0 gap-0 overflow-hidden">
        <DialogHeader className="px-5 py-4 border-b border-zinc-200">
          <DialogTitle>AI Provider & Model Settings</DialogTitle>
          <DialogDescription>
            Select a provider, verify your API key, and choose your chat and
            embedding models.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-[320px]">
          {/* Left: Provider List (names only) */}
          <div className="w-44 border-r border-zinc-200 bg-zinc-50/70 p-2.5 space-y-1 shrink-0">
            {PROVIDERS.map((p) => {
              const hasKey = Boolean(getKeyForProvider(byok, p.id));
              const isSelected = selectedProvider === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectProvider(p.id)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-teal-700 text-white'
                      : 'text-zinc-700 hover:bg-zinc-200/60 hover:text-zinc-950'
                  }`}
                >
                  <span>{p.label}</span>
                  {hasKey && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isSelected ? 'bg-white' : 'bg-teal-600'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Right: API Key + Test/Save + Model Dropdowns */}
          <div className="flex-1 p-5 space-y-5 bg-white">
            <form onSubmit={handleVerifyAndSave} className="space-y-2.5">
              <label className="block text-xs font-medium text-zinc-800">
                {providerMeta.label} API Key
              </label>
              <div className="flex items-center gap-2">
                <Input
                  type="password"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder={providerMeta.placeholder}
                  className="flex-1"
                />
                <Button type="submit" disabled={verifying}>
                  {verifying ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Verifying
                    </>
                  ) : (
                    'Test & Save'
                  )}
                </Button>
              </div>

              {statusMsg && (
                <div
                  className={`flex items-start gap-1.5 text-xs px-2.5 py-2 rounded-md border ${
                    statusMsg.type === 'success'
                      ? 'bg-teal-50 border-teal-200 text-teal-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {statusMsg.type === 'success' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-teal-700 mt-0.5 shrink-0" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-red-600 mt-0.5 shrink-0" />
                  )}
                  <span>{statusMsg.text}</span>
                </div>
              )}
            </form>

            {/* Model Dropdowns (shown once verified / models loaded) */}
            <div className="space-y-3.5 pt-2 border-t border-zinc-100">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-zinc-700">
                  Chat Model
                </label>
                {chatModels.length > 0 ? (
                  <select
                    value={byok.chatModel || chatModels[0]}
                    onChange={(e) =>
                      handleModelChange('chatModel', e.target.value)
                    }
                    className="flex h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-teal-700"
                  >
                    {chatModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-[11px] text-zinc-400">
                    Click &ldquo;Test & Save&rdquo; to load available chat
                    models.
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-zinc-700">
                  Embedding Model
                </label>
                {selectedProvider === 'anthropic' ? (
                  <p className="text-[11px] text-zinc-500 bg-zinc-50 border border-zinc-200 rounded-md px-2.5 py-2">
                    Anthropic does not provide embeddings. Document indexing
                    uses your OpenAI or Gemini embedding key.
                  </p>
                ) : embedModels.length > 0 ? (
                  <select
                    value={byok.embedModel || embedModels[0]}
                    onChange={(e) =>
                      handleModelChange('embedModel', e.target.value)
                    }
                    className="flex h-8 w-full rounded-md border border-zinc-200 bg-white px-2.5 text-xs text-zinc-900 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-teal-700"
                  >
                    {embedModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-[11px] text-zinc-400">
                    Click &ldquo;Test & Save&rdquo; to load available embedding
                    models.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-zinc-200 bg-zinc-50/70 flex justify-end">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
