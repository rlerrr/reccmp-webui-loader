import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import yaml from 'js-yaml'
import { WebSocketServer } from 'ws'
import type { WebSocket } from 'ws'

const execFileAsync = promisify(execFile)
const app = express()
const port = Number(process.env.API_PORT ?? 8787)
const projectFilename = 'reccmp-project.yml'
const buildFilename = 'reccmp-build.yml'
const watchDebounceMs = 300

type ReccmpTarget = {
  filename?: string
}

type ReccmpProject = {
  targets?: Record<string, ReccmpTarget | undefined>
}

type ReccmpBuildTarget = {
  path?: string
  pdb?: string
}

type ReccmpBuild = {
  targets?: Record<string, ReccmpBuildTarget | undefined>
}

type WatchedFile = {
  filePath: string
  lastMtimeMs: number
  existed: boolean
}

type WatchSubscription = {
  projectPath: string
  target: string
  watchedFiles: WatchedFile[]
  watchers: fsSync.FSWatcher[]
  debounceTimer?: NodeJS.Timeout
}

const subscriptions = new Map<WebSocket, WatchSubscription>()

app.use(express.json())

function isProjectFile(projectPath: string): boolean {
  return path.basename(projectPath).toLowerCase() === projectFilename
}

async function loadProject(projectPath: string): Promise<ReccmpProject> {
  const contents = await fs.readFile(projectPath, 'utf8')
  return (yaml.load(contents) as ReccmpProject | undefined) ?? {}
}

async function loadBuildFile(projectPath: string): Promise<ReccmpBuild> {
  const buildPath = path.join(path.dirname(projectPath), buildFilename)
  const contents = await fs.readFile(buildPath, 'utf8')
  return (yaml.load(contents) as ReccmpBuild | undefined) ?? {}
}

async function resolveWatchFiles(projectPath: string, target: string): Promise<string[]> {
  const buildData = await loadBuildFile(projectPath)
  const targetEntry = buildData.targets?.[target]
  const binaryPath = targetEntry?.path
  const pdbPath = targetEntry?.pdb

  if (!binaryPath) {
    throw new Error(`Target "${target}" is missing path in ${buildFilename}.`)
  }

  const files = [binaryPath, pdbPath].filter(Boolean).map((file) => path.resolve(String(file)))

  return Array.from(new Set(files))
}

async function getFileState(filePath: string): Promise<WatchedFile> {
  try {
    const stat = await fs.stat(filePath)
    return {
      filePath,
      lastMtimeMs: stat.mtimeMs,
      existed: true,
    }
  } catch {
    return {
      filePath,
      lastMtimeMs: 0,
      existed: false,
    }
  }
}

function sendWsMessage(socket: WebSocket, payload: unknown): void {
  if (socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify(payload))
  }
}

function clearSubscription(socket: WebSocket): void {
  const existing = subscriptions.get(socket)

  if (!existing) {
    return
  }

  if (existing.debounceTimer) {
    clearTimeout(existing.debounceTimer)
  }

  for (const watcher of existing.watchers) {
    watcher.close()
  }

  subscriptions.delete(socket)
}

async function subscribeToTarget(
  socket: WebSocket,
  projectPath: string,
  target: string,
): Promise<void> {
  clearSubscription(socket)

  if (!isProjectFile(projectPath)) {
    throw new Error(`File must be named ${projectFilename}.`)
  }

  const watchFiles = await resolveWatchFiles(projectPath, target)
  const watchedFiles = await Promise.all(watchFiles.map((filePath) => getFileState(filePath)))
  const watchBaseNames = new Set(watchedFiles.map((entry) => path.basename(entry.filePath).toLowerCase()))
  const watchDirs = Array.from(new Set(watchedFiles.map((entry) => path.dirname(entry.filePath))))

  const watchers = watchDirs.map((watchDir) =>
    fsSync.watch(watchDir, async (_eventType, changedFileName) => {
      if (!changedFileName) {
        return
      }

      const changedBase = changedFileName.toString().toLowerCase()
      if (!watchBaseNames.has(changedBase)) {
        return
      }

      const current = subscriptions.get(socket)
      if (!current) {
        return
      }

      if (current.debounceTimer) {
        clearTimeout(current.debounceTimer)
      }

      current.debounceTimer = setTimeout(async () => {
        try {
          const changedFiles: string[] = []

          for (const watchedFile of current.watchedFiles) {
            const nextState = await getFileState(watchedFile.filePath)
            const changed =
              watchedFile.existed !== nextState.existed ||
              watchedFile.lastMtimeMs !== nextState.lastMtimeMs

            if (!changed) {
              continue
            }

            watchedFile.existed = nextState.existed
            watchedFile.lastMtimeMs = nextState.lastMtimeMs
            changedFiles.push(watchedFile.filePath)
          }

          if (changedFiles.length === 0) {
            return
          }

          sendWsMessage(socket, {
            type: 'target-changed',
            target,
            filePaths: changedFiles,
            timestamp: new Date().toISOString(),
          })
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Unknown error'
          sendWsMessage(socket, { type: 'watch-error', error: `Watch failure: ${message}` })
        }
      }, watchDebounceMs)
    }),
  )

  subscriptions.set(socket, {
    projectPath,
    target,
    watchedFiles,
    watchers,
  })

  sendWsMessage(socket, {
    type: 'subscribed',
    target,
    filePaths: watchedFiles.map((entry) => entry.filePath),
  })
}

app.get('/api/targets', async (req, res) => {
  const projectPath = String(req.query.projectPath ?? '')

  if (!projectPath) {
    res.status(400).json({ error: 'Missing projectPath query parameter.' })
    return
  }

  if (!isProjectFile(projectPath)) {
    res.status(400).json({ error: `File must be named ${projectFilename}.` })
    return
  }

  try {
    const parsed = await loadProject(projectPath)
    const targets = Object.keys(parsed?.targets ?? {})

    if (targets.length === 0) {
      res.status(400).json({ error: 'No targets found in project file.' })
      return
    }

    res.json({ targets })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    res.status(500).json({ error: `Failed to read targets: ${message}` })
  }
})

app.post('/api/report', async (req, res) => {
  const projectPath = String(req.body?.projectPath ?? '')
  const target = String(req.body?.target ?? '')
  const includeHtml = Boolean(req.body?.includeHtml)

  if (!projectPath || !target) {
    res.status(400).json({ error: 'projectPath and target are required.' })
    return
  }

  if (!isProjectFile(projectPath)) {
    res.status(400).json({ error: `File must be named ${projectFilename}.` })
    return
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'reccmp-webui-'))
  const htmlPath = path.join(tempDir, 'report.html')
  const jsonPath = path.join(tempDir, 'report.json')

  try {
    const args = ['--target', target, '--json', jsonPath]
    if (includeHtml) {
      args.push('--html', htmlPath)
    }

    const result = await execFileAsync(
      'reccmp-reccmp',
      args,
      {
        cwd: path.dirname(projectPath),
        maxBuffer: 20 * 1024 * 1024,
        windowsHide: true,
      },
    )

    const jsonText = await fs.readFile(jsonPath, 'utf8')
    const report = JSON.parse(jsonText) as unknown
    const html = includeHtml ? await fs.readFile(htmlPath, 'utf8') : undefined

    res.json({
      report,
      html,
      stdout: result.stdout,
      stderr: result.stderr,
      command: `reccmp-reccmp ${args.join(' ')}`,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    res.status(500).json({ error: `Failed to run reccmp-reccmp: ${message}` })
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true })
  }
})

const server = http.createServer(app)
const wsServer = new WebSocketServer({ server, path: '/ws' })

wsServer.on('connection', (socket) => {
  sendWsMessage(socket, { type: 'ready' })

  socket.on('message', async (rawMessage) => {
    try {
      const message = JSON.parse(rawMessage.toString()) as {
        action?: string
        projectPath?: string
        target?: string
      }

      if (message.action === 'subscribe') {
        const projectPath = String(message.projectPath ?? '')
        const target = String(message.target ?? '')

        if (!projectPath || !target) {
          sendWsMessage(socket, {
            type: 'watch-error',
            error: 'projectPath and target are required to subscribe.',
          })
          return
        }

        await subscribeToTarget(socket, projectPath, target)
        return
      }

      if (message.action === 'unsubscribe') {
        clearSubscription(socket)
        sendWsMessage(socket, { type: 'unsubscribed' })
        return
      }

      sendWsMessage(socket, { type: 'watch-error', error: 'Unknown websocket action.' })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      sendWsMessage(socket, { type: 'watch-error', error: message })
    }
  })

  socket.on('close', () => {
    clearSubscription(socket)
  })

  socket.on('error', () => {
    clearSubscription(socket)
  })
})

server.listen(port, () => {
  console.log(`API + WS listening on http://localhost:${port}`)
})
