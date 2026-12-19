import type { Config } from '../config';
import { GeminiNoteProvider } from './gemini';
import { GroqNoteProvider } from './groq';
import type { NoteAiProvider } from './types';

/** Builds the providers named in AI_PROVIDERS, in that order (first = preferred, the rest = fallback). */
export function createNoteAiProviders(config: Config): NoteAiProvider[] {
  const providers: NoteAiProvider[] = [];
  for (const name of config.AI_PROVIDERS) {
    if (name === 'groq' && config.GROQ_API_KEY && config.GROQ_VISION_MODEL) {
      providers.push(
        new GroqNoteProvider({ apiKey: config.GROQ_API_KEY, model: config.GROQ_VISION_MODEL }),
      );
    }
    if (name === 'gemini' && config.GEMINI_API_KEY && config.GEMINI_MODEL) {
      providers.push(
        new GeminiNoteProvider({ apiKey: config.GEMINI_API_KEY, model: config.GEMINI_MODEL }),
      );
    }
  }
  return providers;
}
