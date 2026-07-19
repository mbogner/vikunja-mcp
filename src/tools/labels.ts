import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VikunjaClient, VikunjaError } from '../vikunja.js';
import { okResult, errorResult } from './result.js';
import { attachLabelByTitle, findLabelByTitle } from './tasks.js';

interface RawLabel {
  id: number;
  title: string;
  hex_color?: string;
}

export function registerLabelTools(server: McpServer, client: VikunjaClient): void {
  server.registerTool(
    'list_labels',
    {
      description: 'List all labels available in the Vikunja workspace.',
      inputSchema: { search: z.string().optional() },
    },
    async ({ search }) => {
      try {
        const labels = await client.request<RawLabel[]>('GET', '/labels', {
          query: { s: search, per_page: 100 },
        });
        return okResult(
          (labels ?? []).map((l) => ({ id: l.id, title: l.title, hex_color: l.hex_color ?? '' })),
        );
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'create_label',
    {
      description: 'Create a label (idempotent — returns existing one if title already taken).',
      inputSchema: { title: z.string(), hex_color: z.string().optional() },
    },
    async ({ title, hex_color }) => {
      try {
        const existing = await findLabelByTitle(client, title);
        if (existing) return okResult(existing);
        const body: Record<string, unknown> = { title };
        if (hex_color) body.hex_color = hex_color;
        const created = await client.request<RawLabel>('PUT', '/labels', { body });
        return okResult(created);
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'add_label_to_task',
    {
      description: 'Attach a label to a task by title. Creates the label if missing. Idempotent.',
      inputSchema: { task_id: z.number().int(), label: z.string() },
    },
    async ({ task_id, label }) => {
      try {
        const lbl = await attachLabelByTitle(client, task_id, label);
        return okResult(lbl);
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'remove_label_from_task',
    {
      description: 'Detach a label from a task by title.',
      inputSchema: { task_id: z.number().int(), label: z.string() },
    },
    async ({ task_id, label }) => {
      try {
        const lbl = await findLabelByTitle(client, label);
        if (!lbl) return errorResult(`Label not found: ${label}`);
        await client.request('DELETE', `/tasks/${task_id}/labels/${lbl.id}`);
        return okResult({ ok: true, taskId: task_id, labelId: lbl.id });
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );
}
