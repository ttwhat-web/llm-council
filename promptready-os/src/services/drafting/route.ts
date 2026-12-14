/**
 * Drafting router · sends a draft request to whichever provider the
 * operator picked in Settings (see `selectDraftProvider`).
 */

import type { DraftRequest, DraftResult } from "./types";
import { draftReply } from "./draftReply";
import { draftReplyOpenAI } from "./openaiDraft";
import type { DraftProviderSelection } from "@/store/aiProvider";

export async function draftWithProvider(
  req: DraftRequest,
  selection: DraftProviderSelection | null
): Promise<DraftResult> {
  if (!selection) {
    return {
      ok: false,
      error: "No AI key. Add an Anthropic or OpenAI key in Settings → AI Keys to enable drafts."
    };
  }
  if (selection.provider === "openai") {
    return draftReplyOpenAI(req, selection.apiKey, selection.model);
  }
  return draftReply(req, selection.apiKey);
}
