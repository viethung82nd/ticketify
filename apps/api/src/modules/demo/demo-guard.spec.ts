import { assertDemoMode, DemoModeRefused } from '../../../prisma/demo/guard';

const ok = {
  demoMode: true,
  nodeEnv: 'development',
  databaseUrl: 'postgresql://ticketify:ticketify@localhost:5432/ticketify',
  allowedDatabases: [] as string[],
  webhookSecret: 'real-sepay-webhook-secret-0123',
  demoWebhookSecret: 'demo-sepay-webhook-secret-0123',
};

describe('assertDemoMode (prisma/demo/guard.ts)', () => {
  it('accepts DEMO_MODE on the local dev or demo database', () => {
    expect(assertDemoMode(ok)).toBe('ticketify');
    expect(
      assertDemoMode({ ...ok, databaseUrl: 'postgresql://u:p@127.0.0.1/ticketify_demo' }),
    ).toBe('ticketify_demo');
    expect(assertDemoMode({ ...ok, demoMode: 'true' })).toBe('ticketify');
  });

  it('accepts a database named in DEMO_DATABASES, and then only those', () => {
    const allowed = { ...ok, allowedDatabases: ['ticketify_demo_bench'] };
    expect(
      assertDemoMode({
        ...allowed,
        databaseUrl: 'postgresql://u:p@localhost/ticketify_demo_bench',
      }),
    ).toBe('ticketify_demo_bench');
    expect(() => assertDemoMode(allowed)).toThrow(DemoModeRefused);
  });

  it.each([
    ['DEMO_MODE off', { demoMode: false }],
    ['DEMO_MODE unset', { demoMode: undefined }],
    ['DEMO_MODE not "true"', { demoMode: 'yes' }],
    ['production', { nodeEnv: 'production' }],
    ['a database not in the list', { databaseUrl: 'postgresql://u:p@localhost/ticketify_prod' }],
    ['a remote host', { databaseUrl: 'postgresql://u:p@db.example.com/ticketify' }],
    ['a non-postgres URL', { databaseUrl: 'mysql://u:p@localhost/ticketify' }],
    ['not a URL', { databaseUrl: 'ticketify' }],
    ['no demo webhook secret', { demoWebhookSecret: undefined }],
    ['a blank demo webhook secret', { demoWebhookSecret: '' }],
    ['the demo webhook secret equal to the real one', { demoWebhookSecret: ok.webhookSecret }],
  ])('refuses %s', (_name, override) => {
    expect(() => assertDemoMode({ ...ok, ...override })).toThrow(DemoModeRefused);
  });
});
