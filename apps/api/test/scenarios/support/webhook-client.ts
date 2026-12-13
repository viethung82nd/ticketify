import { Agent, request } from 'node:http';
import { performance } from 'node:perf_hooks';
import { SCENARIO_MAX_SOCKETS } from './hold-client';

/** One SePay webhook delivery: the exact bytes and the two headers SePay signs them with. */
export interface WebhookDelivery {
  raw: string;
  timestamp: string;
  signature: string;
}

/** One `POST /payments/sepay/webhook` as the scenario saw it. */
export interface WebhookOutcome {
  /** HTTP status; 0 when the request never got an answer (`networkError`). */
  status: number;
  /** `success` of the JSON body SePay reads. */
  success?: boolean;
  /** Wall time from sending the request to the end of the response body. */
  ms: number;
  networkError?: string;
}

/**
 * A plain `node:http` client for webhook bursts, the counterpart of `holdClient`: one keep-alive
 * agent, no supertest in between, so a request's time is the API's time plus the socket.
 */
export function webhookClient(baseUrl: string, maxSockets = SCENARIO_MAX_SOCKETS) {
  const agent = new Agent({ keepAlive: true, maxSockets });

  function send(delivery: WebhookDelivery): Promise<WebhookOutcome> {
    const url = new URL('/payments/sepay/webhook', baseUrl);
    const started = performance.now();
    return new Promise((resolve) => {
      const req = request(
        url,
        {
          method: 'POST',
          agent,
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'x-sepay-timestamp': delivery.timestamp,
            'x-sepay-signature': delivery.signature,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const ms = performance.now() - started;
            let success: boolean | undefined;
            try {
              const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
                success?: unknown;
              };
              success = typeof parsed.success === 'boolean' ? parsed.success : undefined;
            } catch {
              // Not JSON: only the status is reported.
            }
            resolve({ status: res.statusCode ?? 0, success, ms });
          });
          res.on('error', (error) =>
            resolve({ status: 0, ms: performance.now() - started, networkError: error.message }),
          );
        },
      );
      req.on('error', (error) =>
        resolve({ status: 0, ms: performance.now() - started, networkError: error.message }),
      );
      req.end(delivery.raw);
    });
  }

  return { send, maxSockets, destroy: () => agent.destroy() };
}

/** `{ "200": 40 }`, `{ "401": 20 }`: how many answers of each status. */
export function tallyWebhooks(outcomes: readonly WebhookOutcome[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const outcome of outcomes) {
    const key =
      outcome.status === 0
        ? `network ${outcome.networkError ?? ''}`.trim()
        : String(outcome.status);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}
