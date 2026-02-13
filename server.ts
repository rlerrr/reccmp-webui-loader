import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import yaml from 'js-yaml'

const execFileAsync = promisify(execFile)
const app = express()
const port = Number(process.env.API_PORT ?? 8787)
const projectFilename = 'reccmp-project.yml'

app.use(express.json())

function isProjectFile(projectPath: string): boolean {
  return path.basename(projectPath).toLowerCase() === projectFilename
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
    const contents = await fs.readFile(projectPath, 'utf8')
    const parsed = yaml.load(contents) as { targets?: Record<string, unknown> } | undefined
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

  try {
    const result = await execFileAsync(
      'reccmp-reccmp',
      ['--target', target, '--html', htmlPath],
      {
        cwd: path.dirname(projectPath),
        maxBuffer: 20 * 1024 * 1024,
        windowsHide: true,
      },
    )

    const html = await fs.readFile(htmlPath, 'utf8')

    res.json({
      html,
      stdout: result.stdout,
      stderr: result.stderr,
      command: `reccmp-reccmp --target ${target} --html ${htmlPath}`,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    res.status(500).json({ error: `Failed to run reccmp-reccmp: ${message}` })
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true })
  }
})

app.listen(port, () => {
  console.log(`API listening on http://localhost:${port}`)
})
