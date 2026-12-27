import type { DeliveryChannelState, DeliveryHealth } from '@fmip/contracts';
import type { PostgresPushSubscriptionStore } from './internal/push-subscriptions';
import { SmtpEmailChannel, smtpSettingsFromEnv } from './internal/smtp-email';
import { WebPushChannel, vapidSettingsFromEnv } from './internal/webpush';

/** Which addresses a push subscription may name: for the modules that take one from a caller. */
export { isPushServiceEndpoint } from './internal/push-endpoint';

/**
 * Thrown by a channel that exists when this member has nowhere to receive
 * on it -- no device registered for push. The port records it as `skipped`:
 * neither the channel's absence nor its failure, and saying either would be
 * a lie about what happened (rule 3). An e-mail address the provider refuses
 * as unknown (`SendFailed` with scope `recipient`) is the same outcome.
 */
export class NoRecipient extends Error {}

/**
 * What the log may show of a send the provider refused (T-1967): whether the
 * refusal concerns the channel or only this recipient (no such mailbox), the
 * provider's error code (`EAUTH`, `ECONNECTION`, `EENVELOPE`), the reply code
 * and the command it answered (`AUTH PLAIN`, `RCPT TO`), and its reply or
 * message with every URL cut to its host, every address to its domain and
 * every token-like run masked. Never a credential, a token or a recipient in
 * full.
 */
export interface SendFailureDetail {
  scope: 'channel' | 'recipient';
  code: string | null;
  responseCode: number | null;
  command: string | null;
  reason: string;
}

/**
 * Thrown by a channel whose provider refused a send, carrying only the
 * detail above. The provider's own error is not kept, not even as a `cause`:
 * its message can name the recipient.
 */
export class SendFailed extends Error {
  constructor(readonly detail: SendFailureDetail) {
    super(
      [
        `code=${detail.code ?? 'none'}`,
        `response_code=${detail.responseCode === null ? 'none' : String(detail.responseCode)}`,
        `command=${JSON.stringify(detail.command ?? 'none')}`,
        `reason=${JSON.stringify(detail.reason)}`,
      ].join(' '),
    );
    this.name = 'SendFailed';
  }
}

/**
 * Delivery behind one port (T-330, blueprint 12.2): e-mail and push, with a
 * provider chosen at deployment and **a deployment that has none saying so**.
 *
 * The `LogMailer` shape the product already uses (T-043, D-026), made
 * explicit: a channel is present or absent, `/health/delivery` reports
 * which, and an absent channel delivers nothing rather than appearing to.
 * A notification system that looks healthy and delivers nothing is the
 * worst failure in this phase, because nobody complains -- the people who
 * would complain never got the message.
 */
export interface OutboundEmail {
  to: string;
  subject: string;
  text: string;
}

export interface OutboundPush {
  userId: string;
  title: string;
  body: string;
  /** The deep link: the same subject the inbox already opens (T-324). */
  url: string;
}

export interface EmailChannel {
  readonly provider: string;
  send(mail: OutboundEmail): Promise<void>;
}

export interface PushChannel {
  readonly provider: string;
  send(push: OutboundPush): Promise<void>;
}

export interface OutboundDelivery {
  readonly email: EmailChannel | null;
  readonly push: PushChannel | null;
}

export const OUTBOUND_DELIVERY = Symbol('OUTBOUND_DELIVERY');

/** Both channels absent: what every deployment is until a provider is chosen. */
export class AbsentDelivery implements OutboundDelivery {
  readonly email = null;
  readonly push = null;
}

export function channelState(channel: { provider: string } | null): DeliveryChannelState {
  return channel === null
    ? { state: 'absent' }
    : { state: 'configured', provider: channel.provider };
}

export function describeDelivery(delivery: OutboundDelivery, now = new Date()): DeliveryHealth {
  return {
    checked_at: now.toISOString(),
    email: channelState(delivery.email),
    push: channelState(delivery.push),
    in_product_only: delivery.email === null && delivery.push === null,
  };
}

/**
 * The provider names this build knows how to drive. E-mail: `smtp`, which
 * every transactional service speaks and no vendor owns (D-073), so the
 * deployment chooses the service and this build does not. Push: none yet.
 */
export const KNOWN_EMAIL_PROVIDERS: readonly string[] = ['smtp'];
/** Push: `webpush`, the standard every browser's push service speaks, signed with the deployment's VAPID keys (D-074). */
export const KNOWN_PUSH_PROVIDERS: readonly string[] = ['webpush'];

/**
 * The delivery a deployment configured. `off` or unset is an honest
 * absence. A name this build cannot drive **refuses to start**: a typo in a
 * provider name that silently fell back to "absent" would be the silent
 * failure the port exists to prevent, discovered weeks later by nobody
 * having been told anything.
 */
export function deliveryFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  subscriptions: PostgresPushSubscriptionStore | null = null,
): OutboundDelivery {
  const email = (env.DELIVERY_EMAIL_PROVIDER ?? 'off').trim().toLowerCase();
  const push = (env.DELIVERY_PUSH_PROVIDER ?? 'off').trim().toLowerCase();
  if (email !== 'off' && email !== '' && !KNOWN_EMAIL_PROVIDERS.includes(email)) {
    throw new Error(
      `DELIVERY_EMAIL_PROVIDER=${email} is not a provider this build can drive` +
        ` (known: ${KNOWN_EMAIL_PROVIDERS.join(', ') || 'none'}; use "off" for none)`,
    );
  }
  if (push !== 'off' && push !== '' && !KNOWN_PUSH_PROVIDERS.includes(push)) {
    throw new Error(
      `DELIVERY_PUSH_PROVIDER=${push} is not a provider this build can drive` +
        ` (known: ${KNOWN_PUSH_PROVIDERS.join(', ') || 'none'}; use "off" for none)`,
    );
  }
  const emailChannel =
    email === 'smtp' ? SmtpEmailChannel.fromSettings(smtpSettingsFromEnv(env)) : null;
  let pushChannel: WebPushChannel | null = null;
  if (push === 'webpush') {
    const settings = vapidSettingsFromEnv(env);
    if (subscriptions === null) {
      throw new Error(
        'DELIVERY_PUSH_PROVIDER=webpush needs the subscription store; the module provides it',
      );
    }
    pushChannel = WebPushChannel.fromSettings(settings, subscriptions);
  }
  if (emailChannel === null && pushChannel === null) return new AbsentDelivery();
  return { email: emailChannel, push: pushChannel };
}
