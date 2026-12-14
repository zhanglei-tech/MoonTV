export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  const proxyConfigured = Boolean(
    process.env.https_proxy ||
      process.env.HTTPS_PROXY ||
      process.env.http_proxy ||
      process.env.HTTP_PROXY
  );
  if (!proxyConfigured) return;

  // Keep undici out of Next.js's Webpack bundle; it relies on Node built-ins.
  const { EnvHttpProxyAgent, setGlobalDispatcher } = await import(
    /* webpackIgnore: true */ 'undici'
  );
  setGlobalDispatcher(new EnvHttpProxyAgent());
}
