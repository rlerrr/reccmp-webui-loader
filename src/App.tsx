import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import './App.css'

const PROJECT_PATH_STORAGE_KEY = 'reccmp.projectPath'

function App() {
  const [projectPath, setProjectPath] = useState(() => localStorage.getItem(PROJECT_PATH_STORAGE_KEY) ?? '')
  const [targets, setTargets] = useState<string[]>([])
  const [selectedTarget, setSelectedTarget] = useState('')
  const [reportHtml, setReportHtml] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [commandOutput, setCommandOutput] = useState('')
  const [loadingTargets, setLoadingTargets] = useState(false)
  const [runningReport, setRunningReport] = useState(false)

  const canRunReport = useMemo(
    () => Boolean(projectPath.trim() && selectedTarget && !runningReport),
    [projectPath, selectedTarget, runningReport],
  )

  function updateProjectPath(value: string) {
    setProjectPath(value)
    localStorage.setItem(PROJECT_PATH_STORAGE_KEY, value)
  }

  async function loadTargets(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    setLoadingTargets(true)
    setError('')
    setStatus('Loading targets...')
    setReportHtml('')
    setCommandOutput('')

    try {
      const response = await fetch(`/api/targets?projectPath=${encodeURIComponent(projectPath.trim())}`)
      const payload = (await response.json()) as { targets?: string[]; error?: string }

      if (!response.ok) {
        throw new Error(payload.error ?? 'Unknown error while loading targets.')
      }

      const loadedTargets = payload.targets ?? []
      setTargets(loadedTargets)
      setSelectedTarget(loadedTargets[0] ?? '')
      setStatus(`Loaded ${loadedTargets.length} targets.`)
    } catch (fetchError) {
      const message = fetchError instanceof Error ? fetchError.message : 'Unknown error'
      setError(message)
      setStatus('')
      setTargets([])
      setSelectedTarget('')
    } finally {
      setLoadingTargets(false)
    }
  }

  async function runReport() {
    if (!canRunReport) {
      return
    }

    setRunningReport(true)
    setError('')
    setStatus(`Running report for ${selectedTarget}...`)
    setCommandOutput('')

    try {
      const response = await fetch('/api/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: projectPath.trim(),
          target: selectedTarget,
        }),
      })

      const payload = (await response.json()) as {
        html?: string
        stdout?: string
        stderr?: string
        command?: string
        error?: string
      }

      if (!response.ok) {
        throw new Error(payload.error ?? 'Unknown error while running report.')
      }

      setReportHtml(payload.html ?? '')
      setCommandOutput(
        [payload.command, payload.stdout, payload.stderr].filter(Boolean).join('\n\n').trim(),
      )
      setStatus(`Report completed for ${selectedTarget}.`)
    } catch (runError) {
      const message = runError instanceof Error ? runError.message : 'Unknown error'
      setError(message)
      setStatus('')
      setReportHtml('')
      setCommandOutput('')
    } finally {
      setRunningReport(false)
    }
  }

  return (
    <main className="app">
      <form className="controls" onSubmit={loadTargets}>
        <label htmlFor="projectPath">Project file</label>
        <div className="row">
          <input
            id="projectPath"
            type="text"
            value={projectPath}
            onChange={(event) => updateProjectPath(event.target.value)}
            placeholder="C:\\path\\to\\reccmp-project.yml"
          />
          <button type="submit" disabled={loadingTargets || !projectPath.trim()}>
            {loadingTargets ? 'Loading...' : 'Load targets'}
          </button>
        </div>

        <label htmlFor="target">Target</label>
        <div className="row">
          <select
            id="target"
            value={selectedTarget}
            onChange={(event) => setSelectedTarget(event.target.value)}
            disabled={targets.length === 0}
          >
            {targets.map((target) => (
              <option key={target} value={target}>
                {target}
              </option>
            ))}
          </select>
          <button type="button" onClick={runReport} disabled={!canRunReport}>
            {runningReport ? 'Running...' : 'Run report'}
          </button>
        </div>
      </form>

      {status && <p className="status">{status}</p>}
      {error && <p className="error">{error}</p>}

      {commandOutput && (
        <details>
          <summary>Command output</summary>
          <pre>{commandOutput}</pre>
        </details>
      )}

      <div className="frameWrap">
        <iframe title="reccmp report" srcDoc={reportHtml || '<p>No report loaded yet.</p>'} />
      </div>
    </main>
  )
}

export default App
