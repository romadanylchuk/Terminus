import { z } from 'zod'

const SettingsV1 = z.object({
  version: z.literal(1),
  overview: z
    .object({
      tileSize: z.enum(['compact', 'comfortable', 'large']).default('comfortable'),
      waitingTier2ThresholdMs: z.number().default(60000),
      waitingTier3ThresholdMs: z.number().default(300000),
      tier3NotificationsEnabled: z.boolean().default(false),
    })
    .default({}),
  commandPresets: z.array(z.string()).default([]),
  detection: z
    .object({
      idleTimeoutMs: z.number().default(9000),
      logByteSamples: z.boolean().default(false),
    })
    .default({}),
  rendering: z
    .object({
      webglEnabled: z.boolean().default(false),
      fontFamily: z.string().default(`Cascadia Mono, Consolas, 'Courier New', monospace`),
      fontLigatures: z.boolean().default(false),
      scrollbackLines: z.number().min(1000).max(100000).default(5000),
    })
    .default({}),
  defaultShell: z.string().nullable().default(null),
})

export const SettingsFile = z.discriminatedUnion('version', [SettingsV1])
export type SettingsFile = z.infer<typeof SettingsFile>
export const DEFAULT_SETTINGS_FILE: SettingsFile = SettingsFile.parse({ version: 1 })
