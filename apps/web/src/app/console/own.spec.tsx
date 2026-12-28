import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConsoleLangProvider } from './lang-context';
import { Own } from './own';

const shown = (lang: 'fa' | 'en', text: string) =>
  renderToStaticMarkup(
    <ConsoleLangProvider lang={lang}>
      <Own>{text}</Own>
    </ConsoleLangProvider>,
  );

describe('a text the data brought, inside a line of the console (T-2407)', () => {
  it('is set apart in both languages, so a mark in it that turns text round ends with it', () => {
    expect(shown('fa', 'رئال \u202Eمادرید')).toBe('<bdi dir="rtl">رئال \u202Eمادرید</bdi>');
    expect(shown('en', 'Real Madrid')).toBe('<bdi dir="ltr">Real Madrid</bdi>');
  });

  it('reads a Latin name as one on the Persian console', () => {
    expect(shown('fa', '2. Bundesliga')).toBe('<bdi dir="ltr">2. Bundesliga</bdi>');
    expect(shown('fa', '2–1')).toBe('<bdi dir="rtl">2–1</bdi>');
  });

  it('keeps the page’s direction whatever its first word is, and its own on the other console', () => {
    expect(shown('fa', 'AFC قرعه را اعلام کرد')).toBe('<bdi dir="rtl">AFC قرعه را اعلام کرد</bdi>');
    expect(shown('en', 'استقلال')).toBe('<bdi dir="rtl">استقلال</bdi>');
  });
});
