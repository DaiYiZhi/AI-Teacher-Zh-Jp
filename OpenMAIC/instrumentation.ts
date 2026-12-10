/** Keep the Node-only classroom agent and its storage drivers out of the Edge bundle. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerNode } = await import('./lib/server/register-node');
    await registerNode();
  }
}
