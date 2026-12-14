import { assertDemoTarget, UnsafeDemoTarget } from './guard';

const ok = {
  databaseUrl: 'postgresql://ticketify:ticketify@localhost:5432/ticketify_demo',
  redisUrl: 'redis://localhost:6379/13',
  nodeEnv: 'development',
};

describe('assertDemoTarget', () => {
  it('accepts the local demo database and a dedicated Redis database', () => {
    expect(assertDemoTarget(ok)).toEqual({
      database: 'ticketify_demo',
      template: 'ticketify_demo_template',
      redisDb: 13,
    });
  });

  it.each([
    ['production', { nodeEnv: 'production' }],
    ['the dev database', { databaseUrl: 'postgresql://u:p@localhost:5432/ticketify' }],
    ['a load-test database', { databaseUrl: 'postgresql://u:p@localhost:5432/ticketify_load01' }],
    ['the template itself', { databaseUrl: 'postgresql://u:p@localhost/ticketify_demo_template' }],
    ['a remote database host', { databaseUrl: 'postgresql://u:p@db.example.com/ticketify_demo' }],
    ['a non-postgres URL', { databaseUrl: 'mysql://u:p@localhost/ticketify_demo' }],
    ['not a URL', { databaseUrl: 'ticketify_demo' }],
    ['the dev Redis database', { redisUrl: 'redis://localhost:6379' }],
    ['Redis database 0', { redisUrl: 'redis://localhost:6379/0' }],
    ['a remote Redis', { redisUrl: 'redis://cache.example.com:6379/13' }],
  ])('refuses %s', (_name, override) => {
    expect(() => assertDemoTarget({ ...ok, ...override })).toThrow(UnsafeDemoTarget);
  });
});
