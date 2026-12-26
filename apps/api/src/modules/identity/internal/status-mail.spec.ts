import { describe, expect, it } from 'vitest';
import { contactEmailFromEnv } from '../identity.module';
import { type StatusMailInput, statusMail } from './status-mail';

const base: StatusMailInput = {
  to: 'sara@example.test',
  displayName: 'Sara',
  language: 'en',
  status: 'suspended',
  reason: 'Spam in match discussion.',
  contactEmail: 'contact@example.test',
  webBaseUrl: 'https://site.test',
};

describe('the message about an account (T-2287)', () => {
  it('says the reason, what is kept, how to appeal and where the rules are', () => {
    const mail = statusMail(base);
    expect(mail.to).toBe('sara@example.test');
    expect(mail.subject).toBe('Your Stadiomind account is suspended');
    expect(mail.text).toContain('Spam in match discussion.');
    expect(mail.text).toContain('Your predictions and your rating are kept.');
    expect(mail.text).toContain('write to contact@example.test');
    expect(mail.text).toContain('https://site.test/en/rules');
  });

  it('names no mailbox where the deployment has none', () => {
    const mail = statusMail({ ...base, contactEmail: null });
    expect(mail.text).not.toContain('appeal');
    expect(mail.text).not.toContain('null');
  });

  it('reads Persian for a member who reads Persian', () => {
    const mail = statusMail({ ...base, language: 'fa', reason: 'هرزنامه در گفتگوی مسابقه' });
    expect(mail.subject).toBe('حساب شما در Stadiomind تعلیق شد');
    expect(mail.text).toContain('دلیل: هرزنامه در گفتگوی مسابقه');
    expect(mail.text).toContain('https://site.test/fa/rules');
  });

  it('says an account is open again, with no word of an appeal', () => {
    for (const language of ['en', 'fa']) {
      const mail = statusMail({ ...base, language, status: 'active' });
      expect(mail.text).toContain(base.reason);
      expect(mail.text).not.toContain('contact@example.test');
    }
  });
});

describe('contactEmailFromEnv (T-2287)', () => {
  it('takes one plain address and nothing else', () => {
    expect(contactEmailFromEnv({ SITE_CONTACT_EMAIL: ' contact@example.test ' })).toBe(
      'contact@example.test',
    );
    expect(contactEmailFromEnv({})).toBeNull();
    expect(contactEmailFromEnv({ SITE_CONTACT_EMAIL: '' })).toBeNull();
    expect(contactEmailFromEnv({ SITE_CONTACT_EMAIL: 'not an address' })).toBeNull();
    expect(contactEmailFromEnv({ SITE_CONTACT_EMAIL: 'a@b.test, c@d.test' })).toBeNull();
  });
});
