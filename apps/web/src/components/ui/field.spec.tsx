import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Checkbox, Radio, Select, TextArea, TextField, controlClasses } from './field';

/**
 * The fields (T-603): a label tied to its control, and a hint and an error a
 * screen reader hears on focus because the control names them.
 */

function attr(html: string, tag: string, name: string): string | undefined {
  const element = new RegExp(`<${tag}\\b[^>]*>`).exec(html)?.[0] ?? '';
  return new RegExp(`\\s${name}="([^"]*)"`).exec(element)?.[1];
}

describe('TextField', () => {
  it('labels its control by id', () => {
    const html = renderToStaticMarkup(<TextField label="Username" id="f-user" name="username" />);
    expect(html).toContain('<label for="f-user" class="text-sm font-medium">Username</label>');
    expect(attr(html, 'input', 'id')).toBe('f-user');
    expect(attr(html, 'input', 'type')).toBe('text');
    expect(attr(html, 'input', 'aria-describedby')).toBeUndefined();
    expect(attr(html, 'input', 'aria-invalid')).toBeUndefined();
  });

  it('makes up an id when none is given, and still ties the label to it', () => {
    const html = renderToStaticMarkup(<TextField label="Question" name="question" />);
    const id = attr(html, 'input', 'id');
    expect(id).toMatch(/^field/);
    expect(attr(html, 'label', 'for')).toBe(id);
  });

  it('names its hint and its error, and is invalid only with an error', () => {
    const html = renderToStaticMarkup(
      <TextField label="Email" id="f-mail" hint="We never show it." error="Not an address." />,
    );
    expect(attr(html, 'input', 'aria-describedby')).toBe('f-mail-hint f-mail-error');
    expect(attr(html, 'input', 'aria-invalid')).toBe('true');
    expect(html).toContain('<p id="f-mail-hint" class="text-sm text-muted">We never show it.</p>');
    expect(html).toContain(
      '<p id="f-mail-error" class="text-sm text-danger" aria-live="polite">Not an address.</p>',
    );

    const hinted = renderToStaticMarkup(<TextField label="Email" id="f-mail" hint="Optional." />);
    expect(attr(hinted, 'input', 'aria-describedby')).toBe('f-mail-hint');
    expect(attr(hinted, 'input', 'aria-invalid')).toBeUndefined();
  });

  it('keeps a description the caller already had', () => {
    const html = renderToStaticMarkup(
      <TextField label="Days" id="f-days" aria-describedby="rules" error="Too many." />,
    );
    expect(attr(html, 'input', 'aria-describedby')).toBe('rules f-days-error');
  });

  it('hides the label visually, never from a screen reader', () => {
    const html = renderToStaticMarkup(<TextField label="Search" id="q" hideLabel />);
    expect(html).toContain('<label for="q" class="sr-only">Search</label>');
  });

  it('draws the field edge in the strong border token, with logical alignment', () => {
    const html = renderToStaticMarkup(
      <TextField label="Days" id="d" size="sm" controlClassName="w-24" />,
    );
    const cls = attr(html, 'input', 'class') ?? '';
    expect(cls).toContain('border-strong');
    expect(cls).toContain('text-start');
    expect(cls).toContain('w-24');
    expect(cls).toContain('text-sm');
    expect(controlClasses()).toContain('px-3 py-2');
  });

  it('is a 44px touch target: md everywhere, sm on a phone (T-1573)', () => {
    expect(controlClasses('md').split(' ')).toContain('min-h-touch');
    expect(controlClasses('sm').split(' ')).toContain('max-md:min-h-touch');
    expect(controlClasses('sm').split(' ')).not.toContain('min-h-touch');
  });
});

describe('TextArea and Select', () => {
  it('wire the same way as a text field', () => {
    const area = renderToStaticMarkup(
      <TextArea label="Why" id="why" name="reason" required error="Say why." />,
    );
    expect(attr(area, 'textarea', 'aria-describedby')).toBe('why-error');
    expect(attr(area, 'textarea', 'aria-invalid')).toBe('true');
    expect(area).toContain('name="reason"');
    expect(area).toContain('required=""');

    const select = renderToStaticMarkup(
      <Select label="Scope" id="scope" name="scope" hint="What it restricts.">
        <option value="a">A</option>
      </Select>,
    );
    expect(attr(select, 'select', 'aria-describedby')).toBe('scope-hint');
    expect(select).toContain('<option value="a">A</option>');
    // A long option never widens a phone's page (T-605): the select fits its
    // row, and a percentage width lets it be narrower than its longest
    // option, so that option never sets the form's narrowest width (T-1969).
    expect(attr(select, 'select', 'class')).toContain('max-w-full');
    expect(attr(select, 'select', 'class')?.split(' ')).toContain('w-full');
    expect(select).toMatch(/^<div class="flex min-w-0 max-w-full flex-col gap-1">/);
  });
});

describe('a text field with a control after it (T-1737)', () => {
  it('grows the input from nothing, so its own 20-character width never sets the row’s narrowest (T-1969)', () => {
    const html = renderToStaticMarkup(
      <TextField
        label="Password"
        id="pw"
        name="password"
        after={<button type="button">Show</button>}
      />,
    );
    expect(attr(html, 'input', 'class')?.split(' ')).toEqual(
      expect.arrayContaining(['w-0', 'min-w-0', 'grow']),
    );
    expect(html).toContain('<div class="flex items-stretch gap-2">');
  });
});

describe('Checkbox and Radio', () => {
  it('put the box first and the words beside it, inside one label', () => {
    const box = renderToStaticMarkup(<Checkbox label="Permanent" id="perm" name="permanent" />);
    expect(box).toMatch(
      /<label for="perm"[^>]*><input type="checkbox"[^>]*><span>Permanent<\/span><\/label>/,
    );

    const radio = renderToStaticMarkup(
      <Radio label="Draw" id="o-draw" name="outcome" value="draw" error="Pick one." />,
    );
    expect(attr(radio, 'input', 'type')).toBe('radio');
    expect(radio).toContain('name="outcome" value="draw"');
    expect(attr(radio, 'input', 'aria-describedby')).toBe('o-draw-error');
  });
});

/**
 * After a refused submit (T-2031, des-2026-12-06-01): a required control says
 * so without a visible mark, and its error sits in a polite live region.
 */
describe('required and refused fields', () => {
  it('marks a required text field, text area, select and checkbox with aria-required', () => {
    const html = renderToStaticMarkup(
      <>
        <TextField label="Email" id="r-mail" required />
        <TextArea label="Note" id="r-note" required />
        <Select label="Zone" id="r-zone" required>
          <option value="a">A</option>
        </Select>
        <Checkbox label="Rules" id="r-rules" required />
      </>,
    );
    for (const id of ['r-mail', 'r-note', 'r-zone', 'r-rules']) {
      const control = new RegExp(`<(input|textarea|select)\\b[^>]*id="${id}"[^>]*>`).exec(
        html,
      )?.[0];
      expect(control, id).toContain('aria-required="true"');
      expect(control, id).toContain('required=""');
    }
  });

  it('leaves an optional field and a radio without aria-required', () => {
    const optional = renderToStaticMarkup(<TextField label="Name" id="o-name" />);
    expect(attr(optional, 'input', 'aria-required')).toBeUndefined();
    const radio = renderToStaticMarkup(<Radio label="Draw" id="o-draw" name="o" required />);
    expect(attr(radio, 'input', 'aria-required')).toBeUndefined();
  });

  it('ties the error to the control and puts it in a polite live region', () => {
    const html = renderToStaticMarkup(
      <TextField label="Email" id="e-mail" required error="Not an address." />,
    );
    expect(attr(html, 'input', 'aria-invalid')).toBe('true');
    expect(attr(html, 'input', 'aria-describedby')).toBe('e-mail-error');
    expect(attr(html, 'p', 'id')).toBe('e-mail-error');
    expect(attr(html, 'p', 'aria-live')).toBe('polite');
  });
});
