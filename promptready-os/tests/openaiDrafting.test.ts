/**
 * OpenAI drafting path + provider selection · mocked network only.
 * No live OpenAI call is made here.
 */

import { describe, expect, it, vi } from "vitest";
import { draftReplyOpenAI, extractOpenAiText } from "@/services/drafting/openaiDraft";
import { DEFAULT_OPENAI_MODEL, selectDraftProvider } from "@/store/aiProvider";
import type { DraftRequest } from "@/services/drafting/types";

const REQ: DraftRequest = {
  context: {
    customerName: "Ada",
    customerEmail: "ada@example.com",
    threadMessages: [],
    daysSinceLastInbound: 4,
    subject: "Pricing"
  },
  founderFirstName: "Tunç",
  intent: "follow-up"
};

function okResponse(json: unknown): Response {
  return new Response(JSON.stringify(json), { status: 200, headers: { "content-type": "application/json" } });
}

describe("extractOpenAiText", () => {
  it("reads output_text parts from message items", () => {
    expect(
      extractOpenAiText({
        output: [
          { type: "reasoning", content: [] },
          { type: "message", content: [{ type: "output_text", text: "Hi Ada, any update?\n— Tunç" }] }
        ]
      })
    ).toBe("Hi Ada, any update?\n— Tunç");
  });
  it("falls back to the output_text convenience field", () => {
    expect(extractOpenAiText({ output_text: "  hello  " })).toBe("hello");
  });
  it("returns empty string when nothing usable", () => {
    expect(extractOpenAiText({ output: [] })).toBe("");
  });
});

describe("draftReplyOpenAI", () => {
  it("refuses without a key and never calls the network", async () => {
    const f = vi.fn();
    const r = await draftReplyOpenAI(REQ, null, DEFAULT_OPENAI_MODEL, f as unknown as typeof fetch);
    expect(r.ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("sends a Responses API request and returns the draft", async () => {
    const f = vi.fn().mockResolvedValue(
      okResponse({
        output: [{ type: "message", content: [{ type: "output_text", text: "Draft body" }] }],
        usage: { input_tokens: 12, output_tokens: 5 }
      })
    );
    const r = await draftReplyOpenAI(REQ, "sk-test", "my-model", f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sk-test");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("my-model");
    expect(body.store).toBe(false);
    expect(typeof body.instructions).toBe("string");
    expect(body.input).toContain("ada@example.com");
    expect(r).toEqual({
      ok: true,
      draft: {
        to: "ada@example.com",
        subject: "Re: Pricing",
        body: "Draft body",
        customerEmail: "ada@example.com",
        promptVersion: expect.any(String),
        model: "my-model"
      },
      usage: { inputTokens: 12, outputTokens: 5 }
    });
  });

  it("surfaces HTTP errors without inventing a draft", async () => {
    const f = vi.fn().mockResolvedValue(new Response("bad key", { status: 401 }));
    const r = await draftReplyOpenAI(REQ, "sk-bad", "m", f as unknown as typeof fetch);
    expect(r).toEqual({ ok: false, error: "OpenAI API 401: bad key" });
  });

  it("treats an empty reply as an error", async () => {
    const f = vi.fn().mockResolvedValue(okResponse({ output: [] }));
    const r = await draftReplyOpenAI(REQ, "sk", "m", f as unknown as typeof fetch);
    expect(r.ok).toBe(false);
  });

  it("reports network failures", async () => {
    const f = vi.fn().mockRejectedValue(new Error("offline"));
    const r = await draftReplyOpenAI(REQ, "sk", "m", f as unknown as typeof fetch);
    expect(r).toEqual({ ok: false, error: "OpenAI request failed: offline" });
  });
});

describe("selectDraftProvider", () => {
  const base = { anthropicKey: null, openaiKey: null, openaiModel: "m1", preferredProvider: "anthropic" as const };
  it("returns null with no keys", () => {
    expect(selectDraftProvider(base)).toBeNull();
  });
  it("uses the preferred provider when it has a key", () => {
    expect(
      selectDraftProvider({ ...base, anthropicKey: "a", openaiKey: "o", preferredProvider: "openai" })
    ).toEqual({ provider: "openai", apiKey: "o", model: "m1" });
    expect(selectDraftProvider({ ...base, anthropicKey: "a", openaiKey: "o" })).toEqual({
      provider: "anthropic",
      apiKey: "a"
    });
  });
  it("falls back to the other provider when the preferred one has no key", () => {
    expect(selectDraftProvider({ ...base, openaiKey: "o" })?.provider).toBe("openai");
    expect(selectDraftProvider({ ...base, anthropicKey: "a", preferredProvider: "openai" })?.provider).toBe(
      "anthropic"
    );
  });
});
