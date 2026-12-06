import { GoogleGenerativeAI, type GenerationConfig } from '@google/generative-ai';

// Current Gemini model names (November 2026) — ordered by preference.
// Gemini 3.8 Flash first (balance of speed and quality), Flash-Lite as the fast fallback.
// Only models with a free tier, since users bring their own API key.
export const FALLBACK_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-4-hydrogen',
];

// Time budget kept safely under the route's maxDuration (60s) so we always answer with JSON ourselves
const TOTAL_BUDGET_MS = 52_000;
const PER_ATTEMPT_MS = 35_000;
const MIN_ATTEMPT_MS = 8_000;

export class GeminiTimeoutError extends Error {}

/**
 * Try each model in turn until one returns non-empty text.
 * Throws GeminiTimeoutError when the time budget runs out, otherwise the last model error.
 */
export async function generateWithFallback(
  apiKey: string,
  systemInstruction: string,
  userContent: string,
  generationConfig?: GenerationConfig
): Promise<string> {
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const genAI = new GoogleGenerativeAI(apiKey.trim());
  let lastError: unknown = null;

  for (const modelName of FALLBACK_MODELS) {
    // Stop before the platform kills the function — a killed function returns a
    // plain-text error page instead of JSON, which the client cannot parse.
    const remaining = deadline - Date.now();
    if (remaining < MIN_ATTEMPT_MS) throw new GeminiTimeoutError();

    try {
      const model = genAI.getGenerativeModel(
        { model: modelName, systemInstruction, generationConfig },
        { timeout: Math.min(PER_ATTEMPT_MS, remaining) }
      );
      const response = await model.generateContent(userContent);
      const text = response.response.text();
      if (text && text.trim()) {
        console.log(`Successfully generated using model: ${modelName}`);
        return text.trim();
      }
    } catch (err) {
      console.warn(`Model ${modelName} encountered error (trying fallback):`, err);
      lastError = err;
    }
  }

  if (Date.now() >= deadline - MIN_ATTEMPT_MS) throw new GeminiTimeoutError();
  throw lastError || new Error('Hệ thống máy chủ Google AI đang bận. Vui lòng thử lại sau giây lát.');
}
