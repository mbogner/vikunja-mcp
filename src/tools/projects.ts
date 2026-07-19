import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { VikunjaClient, VikunjaError } from '../vikunja.js';
import { okResult, errorResult } from './result.js';

interface RawProject {
  id: number;
  title: string;
  description?: string;
  identifier?: string;
  hex_color?: string;
  parent_project_id?: number;
  is_archived?: boolean;
  is_favorite?: boolean;
  position?: number;
}

function shape(p: RawProject) {
  return {
    id: p.id,
    title: p.title,
    description: p.description ?? '',
    identifier: p.identifier ?? '',
    parentId: p.parent_project_id ?? 0,
    archived: !!p.is_archived,
    favorite: !!p.is_favorite,
    color: p.hex_color ?? '',
  };
}

function mergeBody(current: RawProject, patch: Partial<RawProject>): Record<string, unknown> {
  return {
    title: patch.title ?? current.title,
    description: patch.description ?? current.description ?? '',
    identifier: patch.identifier ?? current.identifier ?? '',
    hex_color: patch.hex_color ?? current.hex_color ?? '',
    parent_project_id: patch.parent_project_id ?? current.parent_project_id ?? 0,
    is_archived: patch.is_archived ?? current.is_archived ?? false,
    is_favorite: patch.is_favorite ?? current.is_favorite ?? false,
  };
}

export function registerProjectTools(server: McpServer, client: VikunjaClient): void {
  server.registerTool(
    'list_projects',
    {
      description: 'List all projects (excludes archived by default).',
      inputSchema: { include_archived: z.boolean().optional().default(false) },
    },
    async ({ include_archived }) => {
      try {
        const all = await client.request<RawProject[]>('GET', '/projects');
        const arr = Array.isArray(all) ? all : [];
        const filtered = include_archived ? arr : arr.filter((p) => !p.is_archived);
        return okResult(filtered.map(shape));
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'get_project',
    { description: 'Get one project by ID.', inputSchema: { project_id: z.number().int() } },
    async ({ project_id }) => {
      try {
        const p = await client.request<RawProject>('GET', `/projects/${project_id}`);
        return okResult(shape(p));
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'create_project',
    {
      description: 'Create a new project. Pass parent_project_id to nest under another project.',
      inputSchema: {
        title: z.string(),
        description: z.string().optional(),
        identifier: z.string().optional().describe('Short prefix for task identifiers, e.g. "OEM"'),
        hex_color: z.string().optional(),
        parent_project_id: z.number().int().optional(),
      },
    },
    async (args) => {
      try {
        if (!args.title?.trim()) return errorResult('title required');
        const body: Record<string, unknown> = { title: args.title.trim() };
        if (args.description !== undefined) body.description = args.description;
        if (args.identifier) body.identifier = args.identifier;
        if (args.hex_color) body.hex_color = args.hex_color;
        if (args.parent_project_id !== undefined) body.parent_project_id = args.parent_project_id;
        const created = await client.request<RawProject>('PUT', '/projects', { body });
        return okResult(shape(created));
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'update_project',
    {
      description:
        'Partial update of a project. Vikunja POST is a full replace, so this fetches first and merges.',
      inputSchema: {
        project_id: z.number().int(),
        title: z.string().optional(),
        description: z.string().optional(),
        identifier: z.string().optional(),
        hex_color: z.string().optional(),
        parent_project_id: z.number().int().optional(),
        is_favorite: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const current = await client.request<RawProject>('GET', `/projects/${args.project_id}`);
        const body = mergeBody(current, {
          title: args.title,
          description: args.description,
          identifier: args.identifier,
          hex_color: args.hex_color,
          parent_project_id: args.parent_project_id,
          is_favorite: args.is_favorite,
        });
        const updated = await client.request<RawProject>('POST', `/projects/${args.project_id}`, {
          body,
        });
        return okResult(shape(updated));
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'archive_project',
    {
      description: 'Set a project as archived (reversible). Pass restore=true to un-archive.',
      inputSchema: {
        project_id: z.number().int(),
        restore: z.boolean().optional().default(false),
      },
    },
    async ({ project_id, restore }) => {
      try {
        const current = await client.request<RawProject>('GET', `/projects/${project_id}`);
        const body = mergeBody(current, { is_archived: !restore });
        const updated = await client.request<RawProject>('POST', `/projects/${project_id}`, { body });
        return okResult(shape(updated));
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );
}
