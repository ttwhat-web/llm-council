"use client";

/**
 * AI provider store · BYOK keys + model selection.
 *
 * One source of truth for "is there an LLM available?". The drafting
 * service reads from this store; the Settings BYOK rows write to it.
 * Keys are persisted in localStorage on this device only (matches
 * the rest of the app — Sources card already documents this; the
 * encryption pre-billing commitment covers both).
 *
 * Two providers are wired for drafting: Anthropic (Claude Haiku) and
 * OpenAI (Responses API, model chosen in Settings). The operator picks
 * which one drafts; if the preferred provider has no key, the other
 * one is used when it has a key. Briefing narration and delegation
 * plans still run on Anthropic only.
 */

import { create } from "zustand";

export type ProviderId = "anthropic" | "openai";

/** Default OpenAI model for drafts. Editable in Settings → AI Keys. */
export const DEFAULT_OPENAI_MODEL = "gpt-6.2-astra";

interface AiProviderState {
  anthropicKey: string | null;
  openaiKey: string | null;
  openaiModel: string;
  preferredProvider: ProviderId;
  saveKey(provider: ProviderId, key: string): void;
  clearKey(provider: ProviderId): void;
  setOpenAiModel(model: string): void;
  setPreferredProvider(provider: ProviderId): void;
  hasAnyKey(): boolean;
}

const STORAGE_PREFIX = "operator.ai-provider.";
const MODEL_KEY = STORAGE_PREFIX + "openai.model";
const PREFERRED_KEY = STORAGE_PREFIX + "preferred";

function readRaw(name: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const v = window.localStorage.getItem(name);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

function writeRaw(name: string, value: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (value === null || value === "") window.localStorage.removeItem(name);
    else window.localStorage.setItem(name, value);
  } catch {
    /* quota */
  }
}

function readKey(provider: ProviderId): string | null {
  return readRaw(STORAGE_PREFIX + provider);
}

function writeKey(provider: ProviderId, key: string | null): void {
  writeRaw(STORAGE_PREFIX + provider, key);
}

function readPreferred(): ProviderId {
  return readRaw(PREFERRED_KEY) === "openai" ? "openai" : "anthropic";
}

function keyField(provider: ProviderId): "anthropicKey" | "openaiKey" {
  return provider === "openai" ? "openaiKey" : "anthropicKey";
}

export const useAiProviderStore = create<AiProviderState>((set, get) => ({
  anthropicKey: readKey("anthropic"),
  openaiKey: readKey("openai"),
  openaiModel: readRaw(MODEL_KEY) ?? DEFAULT_OPENAI_MODEL,
  preferredProvider: readPreferred(),

  saveKey(provider, key) {
    const trimmed = key.trim();
    writeKey(provider, trimmed);
    set({ [keyField(provider)]: trimmed || null } as Partial<AiProviderState>);
  },

  clearKey(provider) {
    writeKey(provider, null);
    set({ [keyField(provider)]: null } as Partial<AiProviderState>);
  },

  setOpenAiModel(model) {
    const trimmed = model.trim();
    writeRaw(MODEL_KEY, trimmed && trimmed !== DEFAULT_OPENAI_MODEL ? trimmed : null);
    set({ openaiModel: trimmed || DEFAULT_OPENAI_MODEL });
  },

  setPreferredProvider(provider) {
    writeRaw(PREFERRED_KEY, provider === "openai" ? "openai" : null);
    set({ preferredProvider: provider });
  },

  hasAnyKey() {
    const s = get();
    return !!s.anthropicKey || !!s.openaiKey;
  }
}));

/** The provider that will draft, with the key and model to use. */
export interface DraftProviderSelection {
  provider: ProviderId;
  apiKey: string;
  model?: string;
}

/**
 * Pick the drafting provider. Preferred provider wins when it has a
 * key; otherwise fall back to the other provider's key; otherwise
 * null (the UI then shows the "add a key" hint — never a fake draft).
 */
export function selectDraftProvider(s: {
  anthropicKey: string | null;
  openaiKey: string | null;
  openaiModel: string;
  preferredProvider: ProviderId;
}): DraftProviderSelection | null {
  const openai: DraftProviderSelection | null = s.openaiKey
    ? { provider: "openai", apiKey: s.openaiKey, model: s.openaiModel || DEFAULT_OPENAI_MODEL }
    : null;
  const anthropic: DraftProviderSelection | null = s.anthropicKey
    ? { provider: "anthropic", apiKey: s.anthropicKey }
    : null;
  return s.preferredProvider === "openai" ? openai ?? anthropic : anthropic ?? openai;
}

/** Synchronous read for use outside React (services). */
export function readAnthropicKey(): string | null {
  return readKey("anthropic");
}
