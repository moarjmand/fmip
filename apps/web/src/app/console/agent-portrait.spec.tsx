import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentPortrait, hasPortrait } from './agent-portrait';
import { AGENT_TITLES } from './ui';

/** The agents' portraits (T-2278): one for every agent, and drawings only. */

const DIR = join(__dirname, 'portraits');

describe('the portraits', () => {
  it('has one for every agent of the team, and no other', () => {
    const names = Object.keys(AGENT_TITLES).sort();
    expect(names.filter((name) => !hasPortrait(name))).toEqual([]);
    expect(readdirSync(DIR).sort()).toEqual(names.map((name) => `${name}.svg`).sort());
    expect(names.every((name) => existsSync(join(DIR, `${name}.svg`)))).toBe(true);
  });

  it('holds shapes alone: no script, no link, no text, nothing fetched', () => {
    for (const file of readdirSync(DIR)) {
      const svg = readFileSync(join(DIR, file), 'utf8');
      expect(svg, file).toMatch(
        /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 96 96">/,
      );
      expect(svg, file).not.toMatch(
        /<(script|style|text|image|foreignObject|a|use)\b|\son\w+=|href/i,
      );
    }
  });

  it('is silent beside a name, described by itself, and nothing for an agent it does not know', () => {
    expect(renderToStaticMarkup(<AgentPortrait name="designer" size={56} />)).toContain('alt=""');
    expect(renderToStaticMarkup(<AgentPortrait name="designer" size={96} described />)).toMatch(
      /alt="[آ-ی]/,
    );
    expect(renderToStaticMarkup(<AgentPortrait name="constructor" size={56} />)).toBe('');
  });
});
