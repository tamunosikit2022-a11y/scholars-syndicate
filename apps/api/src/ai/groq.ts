import { postJson, type FetchLike } from './http';
import { buildUserText, NOTE_SYSTEM_PROMPT } from './prompt';
import {
  AiBadOutputError,
  parseModelOutput,
  type NoteAiProvider,
  type NoteContext,
  type NoteImage,
} from './types';

const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const MAX_OUTPUT_TOKENS = 4096;
// Groq limits inline (base64) images to about 4 MB; base64 adds a third, so keep the original under 3 MB.
const GROQ_MAX_ORIGINAL_BYTES = 3 * 1024 * 1024;

export interface GroqConfig {
  apiKey: string;
  model: string;
  fetchImpl?: FetchLike;
}

interface GroqReply {
  choices?: { finish_reason?: string; message?: { content?: string | null } }[];
}

export class GroqNoteProvider implements NoteAiProvider {
  readonly name = 'groq';
  readonly maxImageBytes = GROQ_MAX_ORIGINAL_BYTES;
  readonly model: string;
  private readonly fetchImpl: FetchLike;

  constructor(private readonly config: GroqConfig) {
    this.model = config.model;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async analyse(image: NoteImage, context: NoteContext, signal?: AbortSignal) {
    const reply = (await postJson(
      this.fetchImpl,
      ENDPOINT,
      { authorization: `Bearer ${this.config.apiKey}` },
      {
        model: this.model,
        temperature: 0.2,
        max_completion_tokens: MAX_OUTPUT_TOKENS,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: NOTE_SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: buildUserText(context) },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${image.contentType};base64,${image.bytes.toString('base64')}`,
                },
              },
            ],
          },
        ],
      },
      signal,
    )) as GroqReply;

    const choice = reply.choices?.[0];
    if (!choice) throw new AiBadOutputError('output_empty');
    if (choice.finish_reason && choice.finish_reason !== 'stop') {
      throw new AiBadOutputError('output_incomplete');
    }
    const text = choice.message?.content ?? '';
    if (!text.trim()) throw new AiBadOutputError('output_empty');
    return parseModelOutput(text);
  }
}
