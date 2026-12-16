import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('scaffold smoke', () => {
  it('loads index shell without legacy claude meta tag', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('STN. Mumbai');
    expect(html).not.toContain('claude:search');
  });

  it('uses bundled fonts and valid root-relative PWA manifest', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).not.toContain('fonts.googleapis.com');
    expect(html).toContain('/src/main.ts');

    const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
    expect(manifest.start_url).toBe('./');
    expect(manifest.icons).toHaveLength(2);
  });
});
