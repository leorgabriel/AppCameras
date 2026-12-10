// ONVIF motion events over WS-BaseNotification PullPoint. Cheap XMeye/iCSee
// cameras expose a "MotionDetector" rule whose SimpleItem IsMotion flips
// true/false. We subscribe, long-poll PullMessages, and report the rising and
// falling edges. Only the camera decides motion, so this costs us almost nothing.
import crypto from 'node:crypto';

const EVENTS = 'http://www.onvif.org/ver10/events/wsdl';
const ADDRESSING = 'http://www.w3.org/2005/08/addressing';

export type MotionWatch = { stop: () => Promise<void> };

type Creds = { host: string; port?: number; user: string; password: string };

const security = (user: string, password: string) => {
  const nonce = crypto.randomBytes(16);
  const created = new Date().toISOString();
  const digest = crypto
    .createHash('sha1')
    .update(Buffer.concat([nonce, Buffer.from(created, 'ascii'), Buffer.from(password, 'ascii')]))
    .digest('base64');
  return (
    `<wsse:Security s:mustUnderstand="1" xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd">` +
    `<wsse:UsernameToken><wsse:Username>${user}</wsse:Username>` +
    `<wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordDigest">${digest}</wsse:Password>` +
    `<wsse:Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">${nonce.toString('base64')}</wsse:Nonce>` +
    `<wsu:Created xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">${created}</wsu:Created>` +
    `</wsse:UsernameToken></wsse:Security>`
  );
};

async function soap(url: string, creds: Creds, body: string, action: string, to: string, timeoutMs: number): Promise<string> {
  const addressing =
    `<wsa:Action s:mustUnderstand="1">${action}</wsa:Action>` +
    `<wsa:To s:mustUnderstand="1">${to}</wsa:To>` +
    `<wsa:MessageID>urn:uuid:${crypto.randomUUID()}</wsa:MessageID>` +
    `<wsa:ReplyTo><wsa:Address>${ADDRESSING}/anonymous</wsa:Address></wsa:ReplyTo>`;
  const env =
    `<?xml version="1.0"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:wsa="${ADDRESSING}" ` +
    `xmlns:tev="${EVENTS}" xmlns:tt="http://www.onvif.org/ver10/schema">` +
    `<s:Header>${addressing}${security(creds.user, creds.password)}</s:Header><s:Body>${body}</s:Body></s:Envelope>`;
  const reply = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': `application/soap+xml; charset=utf-8; action="${action}"` },
    body: env,
    signal: AbortSignal.timeout(timeoutMs),
  });
  return await reply.text();
}

/** A pulled batch may hold several notifications; any IsMotion decides the state. */
function motionIn(xml: string): boolean | null {
  let state: boolean | null = null;
  for (const m of xml.matchAll(/<tt:SimpleItem\s+Name="([^"]+)"\s+Value="([^"]+)"/g)) {
    if (/IsMotion|MotionAlarm|^State$|^Motion$/i.test(m[1])) state = /^(true|1)$/i.test(m[2]);
  }
  return state;
}

export function watchMotion(creds: Creds, onMotion: (active: boolean) => void, log: (line: string) => void = () => {}): MotionWatch {
  const port = creds.port ?? 8899;
  const base = `http://${creds.host}:${port}`;
  const eventService = `${base}/onvif/event_service`;
  let stopped = false;
  let active = false;
  let subscription: string | null = null;

  const toLocal = (ref: string) => ref.replace(/^https?:\/\/[^/]+/, base);

  const subscribe = async () => {
    const reply = await soap(
      eventService,
      creds,
      `<tev:CreatePullPointSubscription><tev:InitialTerminationTime>PT300S</tev:InitialTerminationTime></tev:CreatePullPointSubscription>`,
      `${EVENTS}/CreatePullPointSubscription`,
      eventService,
      8000,
    );
    const ref = /<wsa5?:?Address>([^<]+)<\/wsa5?:?Address>|<[^>]*Address>([^<]*[Ss]ubscription[^<]*)</.exec(reply);
    subscription = ref ? (ref[1] || ref[2]) : null;
    if (!subscription) throw new Error('camera did not return a subscription reference');
  };

  const loop = async () => {
    while (!stopped) {
      try {
        if (!subscription) await subscribe();
        const url = toLocal(subscription!);
        const t0 = Date.now();
        const reply = await soap(
          url,
          creds,
          `<tev:PullMessages><tev:Timeout>PT8S</tev:Timeout><tev:MessageLimit>20</tev:MessageLimit></tev:PullMessages>`,
          `${EVENTS}/PullMessages`,
          subscription!,
          15000,
        );
        if (!/PullMessagesResponse/.test(reply)) {
          if (/Fault|NotFound|InvalidMessage|terminat/i.test(reply)) subscription = null; // expired: resubscribe
          continue;
        }
        const state = motionIn(reply);
        if (state !== null && state !== active) {
          active = state;
          onMotion(active);
        }
        // Cameras that answer at once instead of long-polling must not be hammered.
        if (Date.now() - t0 < 1000) await new Promise(r => setTimeout(r, 800));
      } catch (error) {
        if (stopped) break;
        const name = (error as Error).name;
        if (name === 'TimeoutError' || name === 'AbortError') {
          // No events arrived in time: pull again, keep the subscription.
          await new Promise(r => setTimeout(r, 500));
          continue;
        }
        log(`motion of ${creds.host}: ${(error as Error).message}`);
        subscription = null;
        await new Promise(r => setTimeout(r, 4000));
      }
    }
  };

  void loop();

  return {
    async stop() {
      stopped = true;
      if (subscription) {
        await soap(
          toLocal(subscription),
          creds,
          `<tev:Unsubscribe/>`,
          'http://docs.oasis-open.org/wsn/bw-2/SubscriptionManager/UnsubscribeRequest',
          subscription,
          4000,
        ).catch(() => undefined);
      }
    },
  };
}
