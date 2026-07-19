import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  VikunjaClient,
  VikunjaError,
  isoLocalMidnight,
  isoToDay,
  isoToMs,
  isZeroTime,
  todayLocalDateStr,
} from '../vikunja.js';
import { okResult, errorResult } from './result.js';

interface RawTask {
  id: number;
  title: string;
  description?: string;
  done?: boolean;
  done_at?: string;
  due_date?: string;
  start_date?: string;
  end_date?: string;
  priority?: number;
  project_id?: number;
  labels?: Array<{ id: number; title: string; hex_color?: string }> | null;
  hex_color?: string;
  percent_done?: number;
  identifier?: string;
  position?: number;
  bucket_id?: number;
  is_favorite?: boolean;
  repeat_after?: number;
  repeat_mode?: number;
  assignees?: Array<{ id: number; username?: string }> | null;
  created?: string;
  updated?: string;
  created_by?: { id: number; username?: string };
}

function shape(t: RawTask) {
  return {
    id: t.id,
    title: t.title,
    description: t.description ?? '',
    done: !!t.done,
    doneAt: isoToMs(t.done_at),
    dueDay: isoToDay(t.due_date),
    dueAt: isoToMs(t.due_date),
    startDay: isoToDay(t.start_date),
    startAt: isoToMs(t.start_date),
    endDay: isoToDay(t.end_date),
    priority: t.priority ?? 0,
    projectId: t.project_id ?? 0,
    labels: (t.labels ?? []).map((l) => ({ id: l.id, title: l.title })),
    percentDone: t.percent_done ?? 0,
    identifier: t.identifier ?? '',
    isFavorite: !!t.is_favorite,
    bucketId: t.bucket_id ?? 0,
    assignees: (t.assignees ?? []).map((a) => ({ id: a.id, username: a.username ?? '' })),
    created: isoToMs(t.created),
    updated: isoToMs(t.updated),
  };
}

async function listProjectTasks(
  client: VikunjaClient,
  projectId: number,
  filter?: string,
): Promise<RawTask[]> {
  const out: RawTask[] = [];
  let page = 1;
  for (;;) {
    const q: Record<string, string | number> = { page, per_page: 50 };
    if (filter) q.filter = filter;
    const batch = await client.request<RawTask[]>('GET', `/projects/${projectId}/tasks`, { query: q });
    if (!Array.isArray(batch) || batch.length === 0) break;
    out.push(...batch);
    if (batch.length < 50) break;
    page++;
    if (page > 40) break;
  }
  return out;
}

export function registerTaskTools(server: McpServer, client: VikunjaClient): void {
  server.registerTool(
    'get_tasks',
    {
      description:
        'List tasks from a Vikunja project (default: configured project). Filters apply server-side via Vikunja filter language plus client-side helpers.',
      inputSchema: {
        project_id: z.number().int().optional(),
        filter: z
          .string()
          .optional()
          .describe(
            'Vikunja filter expression, e.g. `done = false && due_date < now`. Combined with helper filters via &&.',
          ),
        include_done: z.boolean().optional().default(false),
        label: z.string().optional().describe('Filter by label title (case-insensitive, exact match)'),
        overdue: z.boolean().optional().default(false),
        unscheduled: z.boolean().optional().default(false),
        planned_for_today: z.boolean().optional().default(false).describe('start_date == today (local)'),
        due_today_or_earlier: z.boolean().optional().default(false),
        search_query: z.string().optional().describe('Case-insensitive substring on title/description'),
        fields: z.array(z.string()).optional(),
      },
    },
    async (args) => {
      try {
        const projectId = args.project_id ?? client.defaults.defaultProjectId;
        const filters: string[] = [];
        if (args.filter) filters.push(`(${args.filter})`);
        if (!args.include_done) filters.push('done = false');
        const filterExpr = filters.length ? filters.join(' && ') : undefined;

        const raw = await listProjectTasks(client, projectId, filterExpr);
        const today = todayLocalDateStr();
        let filtered = raw;

        if (args.overdue) {
          filtered = filtered.filter((t) => {
            const d = isoToDay(t.due_date);
            return d != null && d < today;
          });
        }
        if (args.unscheduled) {
          filtered = filtered.filter((t) => isZeroTime(t.due_date) && isZeroTime(t.start_date));
        }
        if (args.planned_for_today) {
          filtered = filtered.filter((t) => isoToDay(t.start_date) === today);
        }
        if (args.due_today_or_earlier) {
          filtered = filtered.filter((t) => {
            const d = isoToDay(t.due_date);
            return d != null && d <= today;
          });
        }
        if (args.label) {
          const lbl = args.label.toLowerCase();
          filtered = filtered.filter((t) =>
            (t.labels ?? []).some((l) => l.title.toLowerCase() === lbl),
          );
        }
        if (args.search_query) {
          const q = args.search_query.toLowerCase();
          filtered = filtered.filter(
            (t) =>
              t.title?.toLowerCase().includes(q) || t.description?.toLowerCase().includes(q),
          );
        }

        const shaped = filtered.map(shape);
        if (args.fields?.length) {
          const fset = new Set(args.fields);
          return okResult(
            shaped.map((s) => {
              const obj: Record<string, unknown> = {};
              for (const k of Object.keys(s)) {
                if (fset.has(k)) obj[k] = (s as Record<string, unknown>)[k];
              }
              return obj;
            }),
          );
        }
        return okResult(shaped);
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'get_task',
    {
      description: 'Fetch a single task by ID.',
      inputSchema: { task_id: z.number().int() },
    },
    async ({ task_id }) => {
      try {
        const raw = await client.request<RawTask>('GET', `/tasks/${task_id}`);
        return okResult(shape(raw));
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'create_task',
    {
      description:
        'Create a task. Tags are added in a second step via add_label_to_task or labels[] (resolved by title, created if missing).',
      inputSchema: {
        title: z.string(),
        notes: z.string().optional(),
        priority: z.number().int().min(0).max(5).optional().describe('0=none 1=low 2=medium 3=high 4=urgent 5=DO NOW'),
        due_date: z.string().optional().describe('YYYY-MM-DD / today / tomorrow'),
        start_date: z.string().optional().describe('YYYY-MM-DD / today (use today for planned-for-today)'),
        labels: z.array(z.string()).optional().describe('Label titles. Created on demand.'),
        project_id: z.number().int().optional(),
        hex_color: z.string().optional(),
      },
    },
    async (args) => {
      try {
        if (!args.title?.trim()) return errorResult('title required');
        const projectId = args.project_id ?? client.defaults.defaultProjectId;
        const body: Record<string, unknown> = { title: args.title.trim() };
        if (args.notes !== undefined) body.description = args.notes;
        if (args.priority !== undefined) body.priority = args.priority;
        if (args.hex_color) body.hex_color = args.hex_color;
        if (args.due_date) {
          const iso = isoLocalMidnight(args.due_date);
          if (!iso) return errorResult(`Invalid due_date: ${args.due_date}`);
          body.due_date = iso;
        }
        if (args.start_date) {
          const iso = isoLocalMidnight(args.start_date);
          if (!iso) return errorResult(`Invalid start_date: ${args.start_date}`);
          body.start_date = iso;
        }

        const created = await client.request<RawTask>('PUT', `/projects/${projectId}/tasks`, { body });

        if (args.labels?.length) {
          for (const title of args.labels) {
            await attachLabelByTitle(client, created.id, title);
          }
          const refreshed = await client.request<RawTask>('GET', `/tasks/${created.id}`);
          return okResult(shape(refreshed));
        }
        return okResult(shape(created));
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'update_task',
    {
      description:
        'Partial update of a task. Vikunja POST is a full replace, so this fetches first and merges. Pass null for date fields to clear them.',
      inputSchema: {
        task_id: z.number().int(),
        title: z.string().optional(),
        notes: z.string().optional(),
        priority: z.number().int().min(0).max(5).optional(),
        done: z.boolean().optional(),
        percent_done: z.number().int().min(0).max(100).optional(),
        due_date: z.string().nullable().optional(),
        start_date: z.string().nullable().optional(),
        end_date: z.string().nullable().optional(),
        is_favorite: z.boolean().optional(),
        hex_color: z.string().optional(),
        project_id: z.number().int().optional().describe('Move the task to another project'),
      },
    },
    async (args) => {
      try {
        const current = await client.request<RawTask>('GET', `/tasks/${args.task_id}`);
        const merged: Record<string, unknown> = {
          title: current.title,
          description: current.description ?? '',
          done: current.done ?? false,
          due_date: current.due_date,
          start_date: current.start_date,
          end_date: current.end_date,
          priority: current.priority ?? 0,
          percent_done: current.percent_done ?? 0,
          hex_color: current.hex_color ?? '',
          is_favorite: !!current.is_favorite,
          repeat_after: current.repeat_after ?? 0,
          repeat_mode: current.repeat_mode ?? 0,
          project_id: current.project_id,
        };

        if (args.title !== undefined) merged.title = args.title;
        if (args.notes !== undefined) merged.description = args.notes;
        if (args.priority !== undefined) merged.priority = args.priority;
        if (args.done !== undefined) merged.done = args.done;
        if (args.percent_done !== undefined) merged.percent_done = args.percent_done;
        if (args.is_favorite !== undefined) merged.is_favorite = args.is_favorite;
        if (args.hex_color !== undefined) merged.hex_color = args.hex_color;
        if (args.project_id !== undefined) merged.project_id = args.project_id;

        for (const key of ['due_date', 'start_date', 'end_date'] as const) {
          const v = args[key];
          if (v === undefined) continue;
          if (v === null) merged[key] = '0001-01-01T00:00:00Z';
          else {
            const iso = isoLocalMidnight(v);
            if (!iso) return errorResult(`Invalid ${key}: ${v}`);
            merged[key] = iso;
          }
        }

        const updated = await client.request<RawTask>('POST', `/tasks/${args.task_id}`, {
          body: merged,
        });
        return okResult(shape(updated));
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'complete_task',
    {
      description: 'Mark a task as done.',
      inputSchema: { task_id: z.number().int() },
    },
    async ({ task_id }) => {
      try {
        const current = await client.request<RawTask>('GET', `/tasks/${task_id}`);
        const merged: Record<string, unknown> = {
          title: current.title,
          description: current.description ?? '',
          done: true,
          due_date: current.due_date,
          start_date: current.start_date,
          end_date: current.end_date,
          priority: current.priority ?? 0,
          percent_done: 100,
          hex_color: current.hex_color ?? '',
          is_favorite: !!current.is_favorite,
          repeat_after: current.repeat_after ?? 0,
          repeat_mode: current.repeat_mode ?? 0,
          project_id: current.project_id,
        };
        const updated = await client.request<RawTask>('POST', `/tasks/${task_id}`, { body: merged });
        return okResult(shape(updated));
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'delete_task',
    {
      description: 'Delete a task permanently.',
      inputSchema: { task_id: z.number().int() },
    },
    async ({ task_id }) => {
      try {
        await client.request('DELETE', `/tasks/${task_id}`);
        return okResult({ ok: true, taskId: task_id });
      } catch (e) {
        return errorResult(e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e));
      }
    },
  );

  server.registerTool(
    'plan_tasks_for_today',
    {
      description: 'Pin each task as planned for today by setting start_date to today 00:00 local.',
      inputSchema: { task_ids: z.array(z.number().int()).min(1) },
    },
    async ({ task_ids }) => {
      const today = isoLocalMidnight('today')!;
      const results: Array<{ task_id: number; ok: boolean; error?: string }> = [];
      for (const id of task_ids) {
        try {
          const current = await client.request<RawTask>('GET', `/tasks/${id}`);
          const merged: Record<string, unknown> = {
            title: current.title,
            description: current.description ?? '',
            done: current.done ?? false,
            due_date: current.due_date,
            start_date: today,
            end_date: current.end_date,
            priority: current.priority ?? 0,
            percent_done: current.percent_done ?? 0,
            hex_color: current.hex_color ?? '',
            is_favorite: !!current.is_favorite,
            repeat_after: current.repeat_after ?? 0,
            repeat_mode: current.repeat_mode ?? 0,
            project_id: current.project_id,
          };
          await client.request('POST', `/tasks/${id}`, { body: merged });
          results.push({ task_id: id, ok: true });
        } catch (e) {
          results.push({
            task_id: id,
            ok: false,
            error: e instanceof VikunjaError ? e.message : String((e as Error)?.message ?? e),
          });
        }
      }
      return okResult({ plannedFor: todayLocalDateStr(), results });
    },
  );
}

interface RawLabel {
  id: number;
  title: string;
  hex_color?: string;
}

async function findLabelByTitle(client: VikunjaClient, title: string): Promise<RawLabel | null> {
  const labels = await client.request<RawLabel[]>('GET', '/labels', {
    query: { s: title, per_page: 50 },
  });
  if (!Array.isArray(labels)) return null;
  const exact = labels.find((l) => l.title.toLowerCase() === title.toLowerCase());
  return exact ?? null;
}

async function createLabel(client: VikunjaClient, title: string): Promise<RawLabel> {
  return await client.request<RawLabel>('PUT', '/labels', { body: { title } });
}

async function attachLabelByTitle(
  client: VikunjaClient,
  taskId: number,
  title: string,
): Promise<RawLabel> {
  let lbl = await findLabelByTitle(client, title);
  if (!lbl) lbl = await createLabel(client, title);
  await client.request('PUT', `/tasks/${taskId}/labels`, { body: { label_id: lbl.id } });
  return lbl;
}

export { attachLabelByTitle, findLabelByTitle, createLabel };
