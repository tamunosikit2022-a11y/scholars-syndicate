import { z } from 'zod';

const optionalEnvString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.string().min(1, 'is required (see apps/api/.env.example)'),
    CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
    // Google sign-in is switched off until this is set (see docs/ACCOUNTS.md for how to get one).
    GOOGLE_CLIENT_ID: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().trim().min(1).optional(),
    ),
    // Optional S3-compatible storage. Notes upload stays switched off until all fields are set.
    NOTE_STORAGE_ENDPOINT: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z
        .string()
        .url()
        .refine((value) => {
          const endpoint = new URL(value);
          return (
            ['http:', 'https:'].includes(endpoint.protocol) &&
            !endpoint.username &&
            !endpoint.password &&
            !endpoint.search &&
            !endpoint.hash
          );
        }, 'must not contain credentials, query parameters or a fragment')
        .optional(),
    ),
    NOTE_STORAGE_BUCKET: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z
        .string()
        .regex(/^[a-z0-9.-]{3,63}$/)
        .optional(),
    ),
    NOTE_STORAGE_REGION: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z
        .string()
        .regex(/^[a-z0-9-]{2,32}$/)
        .optional(),
    ),
    NOTE_STORAGE_ACCESS_KEY_ID: optionalEnvString,
    NOTE_STORAGE_SECRET_ACCESS_KEY: optionalEnvString,
    // Optional private storage for the course library (PDFs). Uses presigned PUT/GET links only, which is
    // what Backblaze B2 documents as supported. The library stays switched off until all five are set.
    LIBRARY_STORAGE_ENDPOINT: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z
        .string()
        .url()
        .refine((value) => {
          const endpoint = new URL(value);
          return (
            ['http:', 'https:'].includes(endpoint.protocol) &&
            !endpoint.username &&
            !endpoint.password &&
            !endpoint.search &&
            !endpoint.hash
          );
        }, 'must not contain credentials, query parameters or a fragment')
        .optional(),
    ),
    LIBRARY_STORAGE_BUCKET: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z
        .string()
        .regex(/^[a-z0-9.-]{3,63}$/)
        .optional(),
    ),
    LIBRARY_STORAGE_REGION: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z
        .string()
        .regex(/^[a-z0-9-]{2,32}$/)
        .optional(),
    ),
    LIBRARY_STORAGE_ACCESS_KEY_ID: optionalEnvString,
    LIBRARY_STORAGE_SECRET_ACCESS_KEY: optionalEnvString,
    // Free AI providers for note processing. Leave AI_PROVIDERS empty to keep it switched off.
    // Model names change often on free tiers, so they are settings (never guessed in code).
    AI_PROVIDERS: z.preprocess(
      (value) => (typeof value === 'string' ? value.trim() : value),
      z
        .string()
        .default('')
        .transform((value) =>
          value
            .split(',')
            .map((part) => part.trim().toLowerCase())
            .filter(Boolean),
        )
        .pipe(z.array(z.enum(['groq', 'gemini'])).max(2)),
    ),
    GROQ_API_KEY: optionalEnvString,
    GROQ_VISION_MODEL: optionalEnvString,
    GROQ_ZERO_DATA_RETENTION_CONFIRMED: optionalEnvString,
    GEMINI_API_KEY: optionalEnvString,
    GEMINI_MODEL: optionalEnvString,
    // Google's free tier may use prompts for product improvement and let humans read them.
    // Students' photos go there only if the owner has read that and typed "yes".
    GEMINI_FREE_TIER_DATA_USE_ACKNOWLEDGED: optionalEnvString,
    // Calls per provider per UTC day. Deliberately low: free quotas change without notice.
    AI_DAILY_LIMIT_PER_PROVIDER: z.coerce.number().int().min(1).max(100_000).default(100),
    AI_BATCH_SIZE: z.coerce.number().int().min(1).max(20).default(3),
    // How many proxies sit in front of the API (0 = none). Needed so rate limits see the real visitor IP.
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  })
  .superRefine((config, context) => {
    const storageFields = [
      config.NOTE_STORAGE_ENDPOINT,
      config.NOTE_STORAGE_BUCKET,
      config.NOTE_STORAGE_REGION,
      config.NOTE_STORAGE_ACCESS_KEY_ID,
      config.NOTE_STORAGE_SECRET_ACCESS_KEY,
    ];
    for (const provider of config.AI_PROVIDERS) {
      const key = provider === 'groq' ? config.GROQ_API_KEY : config.GEMINI_API_KEY;
      const model = provider === 'groq' ? config.GROQ_VISION_MODEL : config.GEMINI_MODEL;
      const keyName = provider === 'groq' ? 'GROQ_API_KEY' : 'GEMINI_API_KEY';
      const modelName = provider === 'groq' ? 'GROQ_VISION_MODEL' : 'GEMINI_MODEL';
      if (!key) {
        context.addIssue({
          code: 'custom',
          path: [keyName],
          message: `is required when AI_PROVIDERS includes ${provider}`,
        });
      }
      if (!model) {
        context.addIssue({
          code: 'custom',
          path: [modelName],
          message: `is required when AI_PROVIDERS includes ${provider} (copy the current model id from the provider's model page)`,
        });
      }
    }
    if (
      config.AI_PROVIDERS.includes('groq') &&
      config.GROQ_ZERO_DATA_RETENTION_CONFIRMED?.toLowerCase() !== 'yes'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['GROQ_ZERO_DATA_RETENTION_CONFIRMED'],
        message:
          'must be "yes" to use Groq after enabling Zero Data Retention in its console (see docs/AI_NOTES.md)',
      });
    }
    if (
      config.AI_PROVIDERS.includes('gemini') &&
      config.GEMINI_FREE_TIER_DATA_USE_ACKNOWLEDGED?.toLowerCase() !== 'yes'
    ) {
      context.addIssue({
        code: 'custom',
        path: ['GEMINI_FREE_TIER_DATA_USE_ACKNOWLEDGED'],
        message:
          'must be "yes" to use Gemini: on the free tier Google may use prompts to improve its products and humans may read them (see docs/AI_NOTES.md)',
      });
    }
    const libraryFields = [
      config.LIBRARY_STORAGE_ENDPOINT,
      config.LIBRARY_STORAGE_BUCKET,
      config.LIBRARY_STORAGE_REGION,
      config.LIBRARY_STORAGE_ACCESS_KEY_ID,
      config.LIBRARY_STORAGE_SECRET_ACCESS_KEY,
    ];
    const libraryConfigured = libraryFields.filter(Boolean).length;
    if (libraryConfigured > 0 && libraryConfigured !== libraryFields.length) {
      context.addIssue({
        code: 'custom',
        path: ['LIBRARY_STORAGE_ENDPOINT'],
        message: 'set all LIBRARY_STORAGE_* values together, or leave them all empty',
      });
    }
    const configured = storageFields.filter(Boolean).length;
    if (config.AI_PROVIDERS.length > 0 && configured !== storageFields.length) {
      context.addIssue({
        code: 'custom',
        path: ['AI_PROVIDERS'],
        message: 'AI note processing needs private note storage: set all NOTE_STORAGE_* values',
      });
    }
    if (configured > 0 && configured !== storageFields.length) {
      context.addIssue({
        code: 'custom',
        path: ['NOTE_STORAGE_ENDPOINT'],
        message: 'set all NOTE_STORAGE_* values together, or leave them all empty',
      });
    }
  });

export type Config = z.infer<typeof schema>;

/** Reads and validates environment variables. Fails fast with a readable message. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  const config = parsed.data;
  if (config.NODE_ENV === 'production') {
    const problems = productionProblems(env, config);
    if (problems.length > 0) {
      throw new Error(
        `Unsafe production configuration (the server refuses to start):\n${problems.map((p) => `  - ${p}`).join('\n')}`,
      );
    }
  }
  return config;
}

/** Settings that are fine on a laptop but unsafe once real students use the site. */
function productionProblems(env: NodeJS.ProcessEnv, config: Config): string[] {
  const problems: string[] = [];
  const origins = config.CORS_ORIGIN.split(',').map((o) => o.trim());
  if (!env.CORS_ORIGIN?.trim()) {
    problems.push(
      'CORS_ORIGIN must be set to your real website address (it defaults to localhost).',
    );
  } else {
    for (const origin of origins) {
      let url: URL | null = null;
      try {
        url = new URL(origin);
      } catch {
        /* reported below */
      }
      if (!url || url.protocol !== 'https:') {
        problems.push(`CORS_ORIGIN "${origin}" must be an https:// address.`);
      } else if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
        problems.push(`CORS_ORIGIN "${origin}" must not point at localhost in production.`);
      }
    }
  }
  if (env.TRUST_PROXY === undefined || env.TRUST_PROXY.trim() === '') {
    problems.push(
      'TRUST_PROXY must be set (1 when the host puts one proxy in front of the API, 0 if none). ' +
        'Without it, rate limits see the proxy instead of the visitor.',
    );
  }
  if (config.NOTE_STORAGE_ENDPOINT) {
    const storageUrl = new URL(config.NOTE_STORAGE_ENDPOINT);
    if (storageUrl.protocol !== 'https:') {
      problems.push('NOTE_STORAGE_ENDPOINT must use https:// in production.');
    }
  }
  if (config.LIBRARY_STORAGE_ENDPOINT) {
    const storageUrl = new URL(config.LIBRARY_STORAGE_ENDPOINT);
    if (storageUrl.protocol !== 'https:') {
      problems.push('LIBRARY_STORAGE_ENDPOINT must use https:// in production.');
    }
  }
  return problems;
}
