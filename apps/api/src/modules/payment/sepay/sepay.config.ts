import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../../config/app-config.service';

/** Everything the SePay flow needs; only the webhook secrets are secret. */
export interface SepaySettings {
  webhookSecret: string;
  /**
   * DEMO_SEPAY_WEBHOOK_SECRET, only with DEMO_MODE=true (else null): a delivery signed with it
   * may settle an order of a @demo.local customer only (docs/development/demo.md).
   */
  demoWebhookSecret: string | null;
  accountNumber: string;
  bankCode: string;
  accountHolder: string | null;
  paymentCodePrefix: string;
  /** DEMO_MODE: customers reach the demo cinemas only with it (shown-cinema.ts). */
  demoMode: boolean;
}

/**
 * The SePay settings, read per call. `null` when
 * the webhook secret, the account number or the bank is missing: SePay is then off as a whole — a
 * QR whose transfer could never be verified is not handed out, and the webhook settles nothing.
 */
@Injectable()
export class SepayConfig {
  constructor(private readonly config: AppConfig) {}

  settings(): SepaySettings | null {
    const webhookSecret = this.config.get('SEPAY_WEBHOOK_SECRET');
    const accountNumber = this.config.get('SEPAY_BANK_ACCOUNT_NUMBER');
    const bankCode = this.config.get('SEPAY_BANK_CODE');
    if (!webhookSecret || !accountNumber || !bankCode) return null;
    const demoWebhookSecret = this.config.get('DEMO_MODE')
      ? this.config.get('DEMO_SEPAY_WEBHOOK_SECRET')
      : undefined;
    return {
      webhookSecret,
      // Never the real secret: a delivery it signs must not be held to the demo-only rule.
      demoWebhookSecret:
        demoWebhookSecret && demoWebhookSecret !== webhookSecret ? demoWebhookSecret : null,
      accountNumber,
      bankCode,
      accountHolder: this.config.get('SEPAY_ACCOUNT_HOLDER') ?? null,
      paymentCodePrefix: this.config.get('SEPAY_PAYMENT_CODE_PREFIX'),
      demoMode: this.config.get('DEMO_MODE'),
    };
  }
}
