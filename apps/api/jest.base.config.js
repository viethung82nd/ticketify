/** Shared Jest settings for the unit and integration projects. */
/** @type {import('jest').Config} */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  transform: {
    '^.+\\.ts$': [
      '@swc/jest',
      {
        jsc: {
          parser: { syntax: 'typescript', decorators: true },
          transform: { legacyDecorator: true, decoratorMetadata: true },
          target: 'es2023',
        },
        module: { type: 'commonjs' },
      },
    ],
  },
  moduleFileExtensions: ['ts', 'js', 'json'],
  // The generated Prisma client uses NodeNext-style '.js' specifiers for its .ts files.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  clearMocks: true,
  // Under --experimental-vm-modules (needed: NestJS 12 and @ticketify/shared are ES modules), Node
  // never frees a test file's modules: after GC, ~85 MB more heap per integration suite, ~12 MB per
  // unit suite (17/12/2026: an empty spec importing only pg + ioredis grows 3 MB a file with the
  // flag, 0 without it; no process listener or open handle is left behind). One process running
  // every suite passes the ~4 GB heap limit, so the test:* scripts (package.json) pass
  // --workerIdleMemoryLimit=1GB: a worker holding more is replaced. It is set there because Jest
  // refuses it in a project config (jest.coverage.config.js runs these files as projects).
  // --runInBand runs in the main process and ignores it: use --maxWorkers=1 for one suite at a time.
};
