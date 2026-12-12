import { type Locator, expect, test } from '@playwright/test';

/**
 * T-2106: a refused sign-up keeps what the reader typed. React resets a form
 * after every `action` submission, so a refusal used to empty the register
 * form and the reader had to type it all again. Needs the API behind the web
 * app (without one the page draws no form). Nothing is created: both answers
 * here are refusals.
 */

async function expectKept(form: Locator, values: Record<string, string>): Promise<void> {
  for (const [name, value] of Object.entries(values)) {
    await expect(form.locator(`[name="${name}"]`).first()).toHaveValue(value);
  }
  await expect(form.getByLabel('I accept the platform rules')).toBeChecked();
}

test('keeps every field when the country is missing', async ({ page }) => {
  await page.goto('/en/register');
  const form = page.getByTestId('register-form');
  await form.getByLabel('Username').fill('kept_values_a');
  await form.getByLabel('Email').fill('kept.values.a@example.test');
  await form.getByLabel('Password', { exact: true }).fill('a long enough password 42');
  await form.getByLabel('I accept the platform rules').check();
  await form.getByRole('button', { name: 'Create account' }).click();

  await expect(form.getByRole('alert').first()).toBeVisible();
  await expectKept(form, {
    username: 'kept_values_a',
    email: 'kept.values.a@example.test',
    password: 'a long enough password 42',
  });
});

test('keeps every field, the country included, when the API refuses the password', async ({
  page,
}) => {
  await page.goto('/en/register');
  const form = page.getByTestId('register-form');
  await form.getByLabel('Username').fill('kept_values_b');
  await form.getByLabel('Email').fill('kept.values.b@example.test');
  await form.getByLabel('Password', { exact: true }).fill('short');
  await form.getByLabel('Country or territory').selectOption({ label: 'England' });
  await form.getByLabel('I accept the platform rules').check();
  const country = await form.getByLabel('Country or territory').inputValue();
  await form.getByRole('button', { name: 'Create account' }).click();

  await expect(form.getByRole('alert').first()).toBeVisible();
  await expectKept(form, {
    username: 'kept_values_b',
    email: 'kept.values.b@example.test',
    password: 'short',
    country_id: country,
  });
});
