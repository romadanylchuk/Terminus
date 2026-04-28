import fs from 'node:fs'
import path from 'node:path'

import { app } from 'electron'
import winston from 'winston'
import 'winston-daily-rotate-file'

const isDev = !!process.env.ELECTRON_RENDERER_URL
const isE2E = process.env.TERMINUS_E2E === '1'

const logsDir = path.join(app.getPath('userData'), 'logs')
fs.mkdirSync(logsDir, { recursive: true })

const transports: winston.transport[] = [
  new winston.transports.DailyRotateFile({
    filename: 'terminus-%DATE%.log',
    dirname: logsDir,
    datePattern: 'YYYY-MM-DD',
    maxSize: '10m',
    maxFiles: '14d',
  }),
]

if (isDev && !isE2E) transports.push(new winston.transports.Console())

export const logger = winston.createLogger({
  level: isDev ? 'debug' : 'info',
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports,
})
