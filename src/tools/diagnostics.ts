import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VikunjaClient, VikunjaError } from '../vikunja.js';
import { okResult, errorResult } from './result.js';

export function registerDiagnosticsTools(server: McpServer, client: VikunjaClient): void {
  server.registerTool(
    'check_connection',
    {
      description: 'Check Vikunja reachability and current user.',
      inputSchema: {},
    },
    async () => {
      try {
        const user = await client.request<unknown>('GET', '/user');
        return okResult({ status: 'connected', defaults: client.defaults, user });
      } catch (e) {
        if (e instanceof VikunjaError) return errorResult(e.message);
        return errorResult(String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'debug_defaults',
    { description: 'Show resolved server defaults (base URL, project id).', inputSchema: {} },
    async () => okResult(client.defaults),
  );
}
