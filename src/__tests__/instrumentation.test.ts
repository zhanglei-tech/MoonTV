/** @jest-environment node */

import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';

import { register } from '../instrumentation';

jest.mock('undici', () => ({
  EnvHttpProxyAgent: jest.fn(),
  setGlobalDispatcher: jest.fn(),
}));

const proxyEnvKeys = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
] as const;
const originalProxyEnv = proxyEnvKeys.map(
  (key) => [key, process.env[key]] as const
);
const originalNextRuntime = process.env.NEXT_RUNTIME;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_RUNTIME = 'nodejs';
  for (const key of proxyEnvKeys) delete process.env[key];
});

afterAll(() => {
  if (originalNextRuntime === undefined) delete process.env.NEXT_RUNTIME;
  else process.env.NEXT_RUNTIME = originalNextRuntime;
  for (const [key, value] of originalProxyEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('server proxy instrumentation', () => {
  it.each(['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'])(
    'configures the global dispatcher when %s is set',
    async (key) => {
      process.env[key] = 'http://proxy.example:7890';

      await register();

      expect(EnvHttpProxyAgent).toHaveBeenCalledTimes(1);
      expect(setGlobalDispatcher).toHaveBeenCalledWith(
        expect.any(EnvHttpProxyAgent)
      );
    }
  );

  it('leaves the default dispatcher in place without a proxy', async () => {
    await register();

    expect(EnvHttpProxyAgent).not.toHaveBeenCalled();
    expect(setGlobalDispatcher).not.toHaveBeenCalled();
  });

  it('does not configure a proxy for the Edge runtime', async () => {
    process.env.NEXT_RUNTIME = 'edge';
    process.env.HTTPS_PROXY = 'http://proxy.example:7890';

    await register();

    expect(EnvHttpProxyAgent).not.toHaveBeenCalled();
    expect(setGlobalDispatcher).not.toHaveBeenCalled();
  });
});
