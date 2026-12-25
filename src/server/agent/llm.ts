import { config, getActiveLlmProvider } from "../config";

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  /** Preserved verbatim for providers like Gemini 3.x that require thought_signature round-tripping. */
  extra_content?: unknown;
  thought_signature?: string;
}

export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_call_id?: string;
  tool_calls?: LlmToolCall[];
}

export interface LlmResponse {
  content: string;
  toolCalls: LlmToolCall[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    estimatedCostUsd: number;
  };
  provider: string;
  model: string;
}

const PROVIDER_COST_PER_1M_TOKENS: Record<string, { in: number; out: number }> = {
  gemini: { in: 0, out: 0 }, // free tier
  groq: { in: 0, out: 0 }, // free tier
  openrouter: { in: 0, out: 0 }, // :free models
  mock: { in: 0, out: 0 },
};

/** OpenAI-compatible tool-calling chat request (works with Gemini OpenAI endpoint, Groq, and OpenRouter). */
export async function callLlmWithTools(
  messages: LlmMessage[],
  tools: LlmToolDefinition[]
): Promise<LlmResponse> {
  const provider = getActiveLlmProvider();
  if (provider === "mock") {
    throw new Error("MOCK_PROVIDER_ACTIVE");
  }

  let endpoint = "";
  let apiKey = "";
  let model = "";
  const extraHeaders: Record<string, string> = {};

  if (provider === "gemini") {
    endpoint = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
    apiKey = config.geminiApiKey;
    model = config.geminiModel;
  } else if (provider === "groq") {
    endpoint = "https://api.groq.com/openai/v1/chat/completions";
    apiKey = config.groqApiKey;
    model = config.groqModel;
  } else {
    endpoint = "https://openrouter.ai/api/v1/chat/completions";
    apiKey = config.openrouterApiKey;
    model = config.openrouterModel;
    extraHeaders["HTTP-Referer"] = "https://twiggy-genie.local";
    extraHeaders["X-Title"] = "Twiggy Genie";
  }

  const openAiMessages = messages.map((m) => {
    if (m.role === "tool") {
      return {
        role: "tool",
        tool_call_id: m.tool_call_id,
        content: m.content,
      };
    }
    if (m.role === "assistant" && m.tool_calls && m.tool_calls.length > 0) {
      return {
        role: "assistant",
        content: m.content || null,
        tool_calls: m.tool_calls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
          ...(tc.extra_content !== undefined ? { extra_content: tc.extra_content } : {}),
          ...(tc.thought_signature !== undefined ? { thought_signature: tc.thought_signature } : {}),
        })),
      };
    }
    return { role: m.role, content: m.content };
  });

  const openAiTools = tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  const resp = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      messages: openAiMessages,
      tools: openAiTools,
      tool_choice: "auto",
      temperature: 0.2,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`LLM API error (${provider} ${resp.status}): ${errText.slice(0, 400)}`);
  }

  const data = (await resp.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
          extra_content?: unknown;
          thought_signature?: string;
        }>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

  const msg = data.choices?.[0]?.message;
  const toolCalls: LlmToolCall[] = (msg?.tool_calls ?? []).map((tc, idx) => {
    let parsedArgs: Record<string, unknown> = {};
    try {
      parsedArgs = JSON.parse(tc.function?.arguments ?? "{}") as Record<string, unknown>;
    } catch {
      parsedArgs = {};
    }
    return {
      id: tc.id || `call_${Date.now()}_${idx}`,
      name: tc.function?.name ?? "",
      arguments: parsedArgs,
      ...(tc.extra_content !== undefined ? { extra_content: tc.extra_content } : {}),
      ...(tc.thought_signature !== undefined ? { thought_signature: tc.thought_signature } : {}),
    };
  });

  const promptTokens = data.usage?.prompt_tokens ?? 0;
  const completionTokens = data.usage?.completion_tokens ?? 0;
  const rates = PROVIDER_COST_PER_1M_TOKENS[provider] ?? { in: 0, out: 0 };
  const estimatedCostUsd =
    (promptTokens / 1_000_000) * rates.in + (completionTokens / 1_000_000) * rates.out;

  return {
    content: msg?.content ?? "",
    toolCalls,
    usage: { promptTokens, completionTokens, estimatedCostUsd },
    provider,
    model,
  };
}
