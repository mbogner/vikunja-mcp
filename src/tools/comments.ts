import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VikunjaClient, VikunjaError, isoToMs } from '../vikunja.js';
import { okResult, errorResult } from './result.js';

interface RawComment {
  id: number;
  comment: string;
  author?: { id: number; username?: string };
  created?: string;
  updated?: string;
}

function shape(c: RawComment) {
  return {
    id: c.id,
    text: c.comment,
    authorId: c.author?.id ?? null,
    authorUsername: c.author?.username ?? '',
    created: isoToMs(c.created),
    updated: isoToMs(c.updated),
  };
}

export function registerCommentTools(server: McpServer, client: VikunjaClient): void {
  server.registerTool(
    'list_comments',
    {
      description: 'List comments on a task, oldest first.',
      inputSchema: { task_id: z.number().int() },
    },
    async ({ task_id }) => {
      try {
        const raw = await client.request<RawComment[]>('GET', `/tasks/${task_id}/comments`);
        return okResult((raw ?? []).map(shape));
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'create_comment',
    {
      description: 'Add a comment to a task. Markdown supported.',
      inputSchema: { task_id: z.number().int(), text: z.string() },
    },
    async ({ task_id, text }) => {
      try {
        if (!text?.trim()) return errorResult('text required');
        const created = await client.request<RawComment>('PUT', `/tasks/${task_id}/comments`, {
          body: { comment: text },
        });
        return okResult(shape(created));
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'delete_comment',
    {
      description: 'Delete a comment by ID.',
      inputSchema: { task_id: z.number().int(), comment_id: z.number().int() },
    },
    async ({ task_id, comment_id }) => {
      try {
        await client.request('DELETE', `/tasks/${task_id}/comments/${comment_id}`);
        return okResult({ ok: true });
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );
}
