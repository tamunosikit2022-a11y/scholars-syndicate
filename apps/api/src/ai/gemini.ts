import { postJson, type FetchLike } from './http';
import { buildUserText, NOTE_RESPONSE_SCHEMA, NOTE_SYSTEM_PROMPT } from './prompt';
import {
  AiBadOutputError,
  parseModelOutput,
  type NoteAiProvider,
  type NoteContext,
  type NoteImage,
} from './types';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_OUTPUT_TOKENS = 4096;

export interface GeminiConfig {
  apiKey: string;
  model: string;
  fetchImpl?: FetchLike;
}

interface GeminiReply {
  promptFeedback?: { blockReason?: string };
  candidates?: { finishReason?: string; content?: { parts?: { text?: string }[] } }[];
}

export class GeminiNoteProvider implements NoteAiProvider {
  readonly name = 'gemini';
  readonly maxImageBytes = 8 * 1024 * 1024;
  readonly model: string;
  private readonly fetchImpl: FetchLike;

  constructor(private readonly config: GeminiConfig) {
    this.model = config.model;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async analyse(image: NoteImage, context: NoteContext, signal?: AbortSignal) {
    const reply = (await postJson(
      this.fetchImpl,
      `${ENDPOINT}/${encodeURIComponent(this.model)}:generateContent`,
      { 'x-goog-api-key': this.config.apiKey },
      {
        systemInstruction: { parts: [{ text: NOTE_SYSTEM_PROMPT }] },
        contents: [
          {
            role: 'user',
            parts: [
              { text: buildUserText(context) },
              {
                inline_data: { mime_type: image.contentType, data: image.bytes.toString('base64') },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          responseMimeType: 'application/json',
          responseSchema: NOTE_RESPONSE_SCHEMA,
        },
      },
      signal,
    )) as GeminiReply;

    if (reply.promptFeedback?.blockReason) throw new AiBadOutputError('output_blocked');
    const candidate = reply.candidates?.[0];
    if (!candidate) throw new AiBadOutputError('output_empty');
    // A reply cut off by the token limit is truncated JSON; never accept a partial answer.
    if (candidate.finishReason && candidate.finishReason !== 'STOP') {
      throw new AiBadOutputError('output_incomplete');
    }
    const text = (candidate.content?.parts ?? []).map((part) => part.text ?? '').join('');
    if (!text.trim()) throw new AiBadOutputError('output_empty');
    return parseModelOutput(text);
  }
}
