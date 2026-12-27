import { useT } from '#console-t';
import { setConsoleLang } from '@/lib/console-lang-action';

/**
 * The button that reads the console in the other language (T-2320, D-584). It
 * is named in the language it leads to, so whoever landed in the wrong one can
 * read it. A form of its own: it works without the page's script too, but on an
 * invitation, which names no origin (its address is a key).
 */
export function LangSwitch() {
  const other = useT().lang === 'fa' ? 'en' : 'fa';
  return (
    <form action={setConsoleLang}>
      <input type="hidden" name="lang" value={other} />
      <button
        type="submit"
        lang={other}
        dir={other === 'fa' ? 'rtl' : 'ltr'}
        className="min-h-touch rounded-control border border-strong px-3 text-sm text-fg"
      >
        {other === 'en' ? 'English' : 'فارسی'}
      </button>
    </form>
  );
}
