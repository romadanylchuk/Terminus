import { z } from 'zod'

const PANE_COUNTS: Record<string, number> = { '1col': 1, '2col': 2, '3col': 3, '4col': 4 }

const SessionRecordV1 = z.object({
  id: z.string(),
  name: z.string(),
  folderPath: z.string(),
  model: z.string().nullable(),
  createdAt: z.string(),
  isPinned: z.boolean(),
  pinOrder: z.number().int().nullable(),
  restartCount: z.number().int().nonnegative(),
  lastRestartAt: z.string().nullable(),
  restoreError: z.union([z.literal('folder-missing'), z.null()]),
})

const LayoutV1 = z
  .object({
    activeMode: z.enum(['1col', '2col', '3col', '4col']),
    panes: z.array(z.string().nullable()),
    sizes: z.array(z.number()),
  })
  .superRefine((layout, ctx) => {
    if (layout.panes.length !== layout.sizes.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'panes.length must equal sizes.length' })
    }
    const expected = PANE_COUNTS[layout.activeMode] ?? 0
    if (layout.panes.length !== expected) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `activeMode ${layout.activeMode} requires ${expected} panes, got ${layout.panes.length}`,
      })
    }
    if (layout.sizes.length > 0) {
      const sum = layout.sizes.reduce((acc, n) => acc + n, 0)
      if (Math.abs(sum - 1.0) > 0.01) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `sizes must sum to 1.0 (got ${sum})` })
      }
    }
  })

const SessionsV1 = z.object({
  version: z.literal(1),
  sessions: z.array(SessionRecordV1),
  layout: LayoutV1,
})

export const SessionsFile = z.discriminatedUnion('version', [SessionsV1])
export type SessionsFile = z.infer<typeof SessionsFile>

export const DEFAULT_SESSIONS_FILE: SessionsFile = {
  version: 1,
  sessions: [],
  layout: { activeMode: '2col', panes: [null, null], sizes: [0.5, 0.5] },
}
