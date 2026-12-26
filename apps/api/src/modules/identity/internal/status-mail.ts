import type { OutboundMail } from './mailer';

/** What the message about an account's status needs to know (T-2287, D-574). */
export interface StatusMailInput {
  to: string;
  displayName: string;
  /** The member's own language: Persian has its text, every other reads English. */
  language: string;
  status: 'active' | 'suspended';
  /** Written by the administrator for the member to read. */
  reason: string;
  /** The site's contact mailbox, or null when the deployment has none. */
  contactEmail: string | null;
  webBaseUrl: string;
}

/**
 * The message a member gets when their account is suspended or opened again:
 * what happened, why, what is kept, and how to ask for a second look. A
 * suspended member cannot sign in, so this is the only place they read it
 * (D-464's promise, for the one decision Settings cannot show them).
 */
export function statusMail(input: StatusMailInput): OutboundMail {
  const persian = input.language === 'fa';
  const suspended = input.status === 'suspended';
  const rules = `${input.webBaseUrl}/${persian ? 'fa' : 'en'}/rules`;
  if (persian) {
    return {
      to: input.to,
      subject: suspended
        ? 'حساب شما در Stadiomind تعلیق شد'
        : 'حساب شما در Stadiomind دوباره باز شد',
      text: [
        `${input.displayName}، سلام`,
        '',
        suspended
          ? 'حساب شما تعلیق شده است و تا وقتی دوباره باز نشود نمی‌توانید وارد شوید. پیش‌بینی‌ها و امتیاز شما پاک نمی‌شود.'
          : 'حساب شما دوباره باز شده است و می‌توانید وارد شوید.',
        '',
        `دلیل: ${input.reason}`,
        ...(suspended && input.contactEmail !== null
          ? [
              '',
              `اگر این تصمیم را درست نمی‌دانید، یک بار می‌توانید به آن اعتراض کنید: به ${input.contactEmail} بنویسید. یک نفر ظرف ۷ روز پاسخ می‌دهد.`,
            ]
          : []),
        '',
        `قوانین سایت: ${rules}`,
      ].join('\n'),
    };
  }
  return {
    to: input.to,
    subject: suspended
      ? 'Your Stadiomind account is suspended'
      : 'Your Stadiomind account is open again',
    text: [
      `Hello ${input.displayName},`,
      '',
      suspended
        ? 'Your account is suspended, and you cannot sign in until it is opened again. Your predictions and your rating are kept.'
        : 'Your account is open again, and you can sign in.',
      '',
      `The reason: ${input.reason}`,
      ...(suspended && input.contactEmail !== null
        ? [
            '',
            `If you think this is wrong, you can appeal once: write to ${input.contactEmail}. A person answers within 7 days.`,
          ]
        : []),
      '',
      `The rules: ${rules}`,
    ].join('\n'),
  };
}
