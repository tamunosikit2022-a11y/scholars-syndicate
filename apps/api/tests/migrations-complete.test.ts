import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A copy of the project where a migration file is missing (or an extra one is not listed) cannot build its
 * database: migrations stop part-way and almost every test then fails. This says so in plain words instead.
 */
const drizzleDir = path.join(__dirname, '..', 'drizzle');
const journal = JSON.parse(
  readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
) as {
  entries: { idx: number; tag: string }[];
};

describe('database migrations are complete', () => {
  it('has a .sql file and a snapshot for every migration the journal lists', () => {
    const missing = journal.entries.flatMap(({ idx, tag }) => [
      ...(existsSync(path.join(drizzleDir, `${tag}.sql`)) ? [] : [`${tag}.sql`]),
      ...(existsSync(path.join(drizzleDir, 'meta', `${String(idx).padStart(4, '0')}_snapshot.json`))
        ? []
        : [`meta/${String(idx).padStart(4, '0')}_snapshot.json`]),
    ]);
    expect(missing).toEqual([]);
  });

  it('lists every .sql file in the folder in the journal', () => {
    const listed = new Set(journal.entries.map((entry) => `${entry.tag}.sql`));
    const unlisted = readdirSync(drizzleDir).filter(
      (file) => file.endsWith('.sql') && !listed.has(file),
    );
    expect(unlisted).toEqual([]);
  });

  it('numbers the migrations 0, 1, 2 ... with no gaps', () => {
    expect(journal.entries.map((entry) => entry.idx)).toEqual(
      journal.entries.map((_, index) => index),
    );
    journal.entries.forEach((entry, index) => {
      expect(entry.tag.startsWith(String(index).padStart(4, '0'))).toBe(true);
    });
  });
});
