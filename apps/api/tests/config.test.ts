import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

describe('loadConfig', () => {
  it('reads valid settings and applies defaults', () => {
    const c = loadConfig({ DATABASE_URL: 'postgres://u:p@h:5432/d' });
    expect(c.PORT).toBe(4000);
    expect(c.NODE_ENV).toBe('development');
    expect(c.CORS_ORIGIN).toBe('http://localhost:5173');
  });

  it('turns PORT into a number', () => {
    expect(loadConfig({ DATABASE_URL: 'x', PORT: '8080' }).PORT).toBe(8080);
  });

  it('fails with a readable message when DATABASE_URL is missing', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });

  it('rejects an invalid PORT', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x', PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ DATABASE_URL: 'x', PORT: '99999' })).toThrow(/PORT/);
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x', NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('keeps Google sign-in off until a client id is given', () => {
    expect(loadConfig({ DATABASE_URL: 'x' }).GOOGLE_CLIENT_ID).toBeUndefined();
    expect(
      loadConfig({ DATABASE_URL: 'x', GOOGLE_CLIENT_ID: '' }).GOOGLE_CLIENT_ID,
    ).toBeUndefined();
    expect(
      loadConfig({ DATABASE_URL: 'x', GOOGLE_CLIENT_ID: '  abc.apps.googleusercontent.com ' })
        .GOOGLE_CLIENT_ID,
    ).toBe('abc.apps.googleusercontent.com');
  });

  it('reads how many proxies sit in front of the API', () => {
    expect(loadConfig({ DATABASE_URL: 'x' }).TRUST_PROXY).toBe(0);
    expect(loadConfig({ DATABASE_URL: 'x', TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
    expect(() => loadConfig({ DATABASE_URL: 'x', TRUST_PROXY: '-1' })).toThrow(/TRUST_PROXY/);
  });
});

describe('loadConfig in production', () => {
  const safe = {
    DATABASE_URL: 'postgres://u:p@db.example.com:5432/d',
    NODE_ENV: 'production',
    CORS_ORIGIN: 'https://app.scholars.example',
    TRUST_PROXY: '1',
  };

  it('accepts a safe production setup', () => {
    const c = loadConfig(safe);
    expect(c.NODE_ENV).toBe('production');
    expect(c.CORS_ORIGIN).toBe('https://app.scholars.example');
  });

  it('accepts several https website addresses', () => {
    expect(() =>
      loadConfig({ ...safe, CORS_ORIGIN: 'https://a.example.com, https://b.example.com' }),
    ).not.toThrow();
  });

  it('refuses to start without a real website address (no silent localhost default)', () => {
    const { CORS_ORIGIN: _omit, ...rest } = safe;
    void _omit;
    expect(() => loadConfig(rest)).toThrow(/CORS_ORIGIN must be set/);
    expect(() => loadConfig({ ...safe, CORS_ORIGIN: '   ' })).toThrow(/CORS_ORIGIN must be set/);
  });

  it('refuses plain http, localhost and nonsense addresses', () => {
    expect(() => loadConfig({ ...safe, CORS_ORIGIN: 'http://app.example.com' })).toThrow(/https/);
    expect(() => loadConfig({ ...safe, CORS_ORIGIN: 'https://localhost:5173' })).toThrow(
      /localhost/,
    );
    expect(() => loadConfig({ ...safe, CORS_ORIGIN: 'https://127.0.0.1' })).toThrow(/localhost/);
    expect(() => loadConfig({ ...safe, CORS_ORIGIN: 'not a url' })).toThrow(/https/);
    expect(() =>
      loadConfig({ ...safe, CORS_ORIGIN: 'https://ok.example.com,http://bad.example.com' }),
    ).toThrow(/bad\.example\.com/);
  });

  it('makes the person decide about TRUST_PROXY, because rate limits depend on it', () => {
    const { TRUST_PROXY: _omit, ...rest } = safe;
    void _omit;
    expect(() => loadConfig(rest)).toThrow(/TRUST_PROXY must be set/);
    expect(() => loadConfig({ ...safe, TRUST_PROXY: '' })).toThrow(/TRUST_PROXY must be set/);
    expect(() => loadConfig({ ...safe, TRUST_PROXY: '0' })).not.toThrow(); // "no proxy" is a valid, explicit answer
  });

  it('reports every problem at once, so they can be fixed in one go', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x', NODE_ENV: 'production' })).toThrow(
      /CORS_ORIGIN[\s\S]*TRUST_PROXY/,
    );
  });

  it('does not bother developers on their laptop', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x' })).not.toThrow();
    expect(() => loadConfig({ DATABASE_URL: 'x', NODE_ENV: 'test' })).not.toThrow();
  });
});

describe('loadConfig: AI note processing', () => {
  const STORAGE = {
    NOTE_STORAGE_ENDPOINT: 'https://s3.example.com',
    NOTE_STORAGE_BUCKET: 'notes-bucket',
    NOTE_STORAGE_REGION: 'auto',
    NOTE_STORAGE_ACCESS_KEY_ID: 'id',
    NOTE_STORAGE_SECRET_ACCESS_KEY: 'secret',
  };
  const base = { DATABASE_URL: 'x', ...STORAGE };

  it('is off by default, even with blank values from .env', () => {
    const c = loadConfig({
      DATABASE_URL: 'x',
      AI_PROVIDERS: '',
      GROQ_API_KEY: '',
      GEMINI_API_KEY: '',
    });
    expect(c.AI_PROVIDERS).toEqual([]);
    expect(c.AI_DAILY_LIMIT_PER_PROVIDER).toBe(100);
    expect(c.AI_BATCH_SIZE).toBe(3);
  });

  it('keeps the order of providers, ignoring case and spaces', () => {
    const c = loadConfig({
      ...base,
      AI_PROVIDERS: ' Groq , gemini ',
      GROQ_API_KEY: 'g',
      GROQ_VISION_MODEL: 'm1',
      GROQ_ZERO_DATA_RETENTION_CONFIRMED: 'yes',
      GEMINI_API_KEY: 'k',
      GEMINI_MODEL: 'm2',
      GEMINI_FREE_TIER_DATA_USE_ACKNOWLEDGED: 'yes',
    });
    expect(c.AI_PROVIDERS).toEqual(['groq', 'gemini']);
  });

  it('refuses an unknown provider name', () => {
    expect(() => loadConfig({ ...base, AI_PROVIDERS: 'openai' })).toThrow(/AI_PROVIDERS/);
  });

  it('requires both a key and a model for each chosen provider (models are never guessed)', () => {
    expect(() => loadConfig({ ...base, AI_PROVIDERS: 'groq', GROQ_API_KEY: 'g' })).toThrow(
      /GROQ_VISION_MODEL/,
    );
    expect(() => loadConfig({ ...base, AI_PROVIDERS: 'groq', GROQ_VISION_MODEL: 'm' })).toThrow(
      /GROQ_API_KEY/,
    );
  });

  it('refuses Gemini until the owner acknowledges how its free tier treats data', () => {
    const gemini = { ...base, AI_PROVIDERS: 'gemini', GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm' };
    expect(() => loadConfig(gemini)).toThrow(/GEMINI_FREE_TIER_DATA_USE_ACKNOWLEDGED/);
    expect(() =>
      loadConfig({ ...gemini, GEMINI_FREE_TIER_DATA_USE_ACKNOWLEDGED: 'maybe' }),
    ).toThrow(/GEMINI_FREE_TIER_DATA_USE_ACKNOWLEDGED/);
    expect(
      loadConfig({ ...gemini, GEMINI_FREE_TIER_DATA_USE_ACKNOWLEDGED: 'YES' }).AI_PROVIDERS,
    ).toEqual(['gemini']);
  });

  it('does not ask for the Gemini acknowledgement when Gemini is not used', () => {
    expect(() =>
      loadConfig({
        ...base,
        AI_PROVIDERS: 'groq',
        GROQ_API_KEY: 'g',
        GROQ_VISION_MODEL: 'm',
        GROQ_ZERO_DATA_RETENTION_CONFIRMED: 'yes',
      }),
    ).not.toThrow();
  });

  it('requires Groq zero data retention to be enabled before using the provider', () => {
    const groq = { ...base, AI_PROVIDERS: 'groq', GROQ_API_KEY: 'g', GROQ_VISION_MODEL: 'm' };
    expect(() => loadConfig(groq)).toThrow(/GROQ_ZERO_DATA_RETENTION_CONFIRMED/);
    expect(() => loadConfig({ ...groq, GROQ_ZERO_DATA_RETENTION_CONFIRMED: 'yes' })).not.toThrow();
  });

  it('needs private note storage, because there is nothing to process without it', () => {
    expect(() =>
      loadConfig({
        DATABASE_URL: 'x',
        AI_PROVIDERS: 'groq',
        GROQ_API_KEY: 'g',
        GROQ_VISION_MODEL: 'm',
      }),
    ).toThrow(/NOTE_STORAGE/);
  });

  it('keeps the daily cap and batch size within sane bounds', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x', AI_DAILY_LIMIT_PER_PROVIDER: '0' })).toThrow();
    expect(() => loadConfig({ DATABASE_URL: 'x', AI_BATCH_SIZE: '500' })).toThrow();
  });
});

describe('course library storage settings', () => {
  const base = { DATABASE_URL: 'x' };
  const all = {
    LIBRARY_STORAGE_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
    LIBRARY_STORAGE_BUCKET: 'scholars-syndicate-materials',
    LIBRARY_STORAGE_REGION: 'us-west-004',
    LIBRARY_STORAGE_ACCESS_KEY_ID: 'keyid',
    LIBRARY_STORAGE_SECRET_ACCESS_KEY: 'secret',
  };

  it('stays off when nothing is set, and on when all five are', () => {
    expect(loadConfig(base).LIBRARY_STORAGE_BUCKET).toBeUndefined();
    expect(loadConfig({ ...base, ...all }).LIBRARY_STORAGE_BUCKET).toBe(
      'scholars-syndicate-materials',
    );
  });

  it('refuses a half-filled set', () => {
    for (const missing of Object.keys(all)) {
      const partial = { ...all } as Record<string, string>;
      delete partial[missing];
      expect(() => loadConfig({ ...base, ...partial })).toThrow(
        /all LIBRARY_STORAGE_\* values together/,
      );
    }
  });

  it('refuses an endpoint with credentials or a query string', () => {
    expect(() =>
      loadConfig({ ...base, ...all, LIBRARY_STORAGE_ENDPOINT: 'https://u:p@s3.example.com' }),
    ).toThrow(/LIBRARY_STORAGE_ENDPOINT/);
    expect(() =>
      loadConfig({ ...base, ...all, LIBRARY_STORAGE_ENDPOINT: 'https://s3.example.com/?a=1' }),
    ).toThrow(/LIBRARY_STORAGE_ENDPOINT/);
  });

  it('refuses a plain http endpoint in production', () => {
    const production = {
      ...base,
      ...all,
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://site.example.com',
      TRUST_PROXY: '1',
    };
    expect(loadConfig(production).NODE_ENV).toBe('production');
    expect(() =>
      loadConfig({ ...production, LIBRARY_STORAGE_ENDPOINT: 'http://s3.example.com' }),
    ).toThrow(/LIBRARY_STORAGE_ENDPOINT must use https/);
  });

  it('is independent of the note photo storage settings', () => {
    const config = loadConfig({ ...base, ...all });
    expect(config.NOTE_STORAGE_ENDPOINT).toBeUndefined();
  });
});
