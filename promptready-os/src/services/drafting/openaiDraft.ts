/**
 * Drafting service · OpenAI (Responses API) for short follow-up replies.
 *
 * Same prompt, same honesty rules as the Anthropic path in
 * `draftReply.ts`: no key → ok:false, no fallback fake draft, body
 * only. Tested against mocked fetch responses; the live call is
 * UNVERIFIED from the sandbox and must be checked on the Mac with a
 * real OpenAI key.
 */

import type { DraftRequest, DraftResult } from "./types";
import { OPERATOR_SYSTEM_PROMPT } from "@/services/operator/voice";
import { CURRENT_PROMPT_VERSION } from "./promptVersions";
import { buildDraftPrompt, buildDraftSubject } from "./draftReply";
import { DEFAULT_OPENAI_MODEL } from "@/store/aiProvider";

const API_URL = "https://api.openai.com/v1/responses";
const MAX_OUTPUT_TOKENS = 400;

interface RawOpenAiResponse {
  output_text?: string;
  output?: Array<{
    type?: string;
    content?: Array<{ type?: string; text?: string }>;
  }>;
  error?: { message?: string } | null;
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** Pull the assistant text out of a Responses API payload. */
export function extractOpenAiText(raw: RawOpenAiResponse): string {
  const fromOutput = (raw.output ?? [])
    .filter((o) => o.type === "message")
    .flatMap((o) => o.content ?? [])
    .filter((c) => c.type === "output_text" && typeof c.text === "string")
    .map((c) => c.text as string)
    .join("\n")
    .trim();
  if (fromOutput) return fromOutput;
  return typeof raw.output_text === "string" ? raw.output_text.trim() : "";
}

export async function draftReplyOpenAI(
  req: DraftRequest,
  apiKey: string | null,
  model: string = DEFAULT_OPENAI_MODEL,
  fetchImpl: typeof fetch = fetch
): Promise<DraftResult> {
  if (!apiKey) {
    return {
      ok: false,
      error: "No OpenAI API key. Add one in Settings → AI Keys to enable drafts."
    };
  }
  const useModel = model.trim() || DEFAULT_OPENAI_MODEL;
  let raw: RawOpenAiResponse;
  try {
    const res = await fetchImpl(API_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: useModel,
        instructions: OPERATOR_SYSTEM_PROMPT,
        input: buildDraftPrompt(req),
        max_output_tokens: MAX_OUTPUT_TOKENS,
        store: false
      })
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        error: `OpenAI API ${res.status}: ${text.slice(0, 200) || res.statusText}`
      };
    }
    raw = (await res.json()) as RawOpenAiResponse;
  } catch (e) {
    return { ok: false, error: `OpenAI request failed: ${(e as Error).message}` };
  }
  if (raw.error) {
    return { ok: false, error: raw.error.message ?? "OpenAI returned an error." };
  }
  const body = extractOpenAiText(raw);
  if (!body) {
    return { ok: false, error: "OpenAI returned an empty response." };
  }
  return {
    ok: true,
    draft: {
      to: req.context.customerEmail,
      subject: buildDraftSubject(req.context),
      body,
      customerEmail: req.context.customerEmail,
      promptVersion: CURRENT_PROMPT_VERSION,
      model: useModel
    },
    usage: raw.usage
      ? { inputTokens: raw.usage.input_tokens ?? 0, outputTokens: raw.usage.output_tokens ?? 0 }
      : undefined
  };
}
