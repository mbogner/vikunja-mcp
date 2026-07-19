import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadEnv } from './env.js';
import { VikunjaClient } from './vikunja.js';
import { registerDiagnosticsTools } from './tools/diagnostics.js';
import { registerProjectTools } from './tools/projects.js';
import { registerTaskTools } from './tools/tasks.js';
import { registerLabelTools } from './tools/labels.js';
import { registerCommentTools } from './tools/comments.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const client = new VikunjaClient(env);

  const server = new McpServer({ name: 'vikunja', version: '0.1.0' });

  registerDiagnosticsTools(server, client);
  registerProjectTools(server, client);
  registerTaskTools(server, client);
  registerLabelTools(server, client);
  registerCommentTools(server, client);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('[vikunja-mcp] fatal:', err?.stack ?? err);
  process.exit(1);
});
