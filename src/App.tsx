import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import './App.css'
import { applyIncrementalReportUpdate } from './reccmpIframePatch'

const PROJECT_PATH_STORAGE_KEY = 'reccmp.projectPath'
const WATCH_ENABLED_STORAGE_KEY = 'reccmp.watchEnabled'

function App() {
  const [projectPath, setProjectPath] = useState(() => localStorage.getItem(PROJECT_PATH_STORAGE_KEY) ?? '')
  const [watchEnabled, setWatchEnabled] = useState(
    () => localStorage.getItem(WATCH_ENABLED_STORAGE_KEY) === '1',
  )
  const [targets, setTargets] = useState<string[]>([])
  const [selectedTarget, setSelectedTarget] = useState('')
  const [reportHtml, setReportHtml] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [commandOutput, setCommandOutput] = useState('')
  const [loadingTargets, setLoadingTargets] = useState(false)
  const [runningReport, setRunningReport] = useState(false)
  const [watchStatus, setWatchStatus] = useState('')
  const [hasInitialHtmlLoaded, setHasInitialHtmlLoaded] = useState(false)
  const pendingWatchRerunRef = useRef(false)
  const runningReportRef = useRef(false)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)

  const canRunReport = useMemo(
    () => Boolean(projectPath.trim() && selectedTarget && !runningReport),
    [projectPath, selectedTarget, runningReport],
  )

  function updateProjectPath(value: string) {
    setProjectPath(value)
    localStorage.setItem(PROJECT_PATH_STORAGE_KEY, value)
  }

  function updateWatchEnabled(checked: boolean) {
    setWatchEnabled(checked)
    localStorage.setItem(WATCH_ENABLED_STORAGE_KEY, checked ? '1' : '0')
  }

  async function loadTargets(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    setLoadingTargets(true)
    setError('')
    setStatus('Loading targets...')
    setReportHtml('')
    setHasInitialHtmlLoaded(false)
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

  const runReport = useCallback(async (trigger: 'manual' | 'watch' = 'manual') => {
    if (!projectPath.trim() || !selectedTarget || runningReportRef.current) {
      return
    }

    runningReportRef.current = true
    setRunningReport(true)
    setError('')
    setStatus(
      trigger === 'watch'
        ? `Detected change. Running report for ${selectedTarget}...`
        : `Running report for ${selectedTarget}...`,
    )

    try {
      const response = await fetch('/api/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: projectPath.trim(),
          target: selectedTarget,
          includeHtml: !hasInitialHtmlLoaded,
        }),
      })

      const payload = (await response.json()) as {
        report?: unknown
        html?: string
        stdout?: string
        stderr?: string
        command?: string
        error?: string
      }

      if (!response.ok) {
        throw new Error(payload.error ?? 'Unknown error while running report.')
      }

      if (!applyIncrementalReportUpdate(iframeRef.current, payload.report)) {
        if (payload.html) {
          setReportHtml(payload.html)
          setHasInitialHtmlLoaded(true)
        } else {
          throw new Error('Incremental update failed and no HTML payload was returned.')
        }
      } else if (!hasInitialHtmlLoaded && payload.html) {
        setReportHtml(payload.html)
        setHasInitialHtmlLoaded(true)
      }
      setCommandOutput(
        [payload.command, payload.stdout, payload.stderr].filter(Boolean).join('\n\n').trim(),
      )
      const completedAt = new Date().toLocaleString()
      setStatus(
        trigger === 'watch'
          ? `Auto-report completed for ${selectedTarget} at ${completedAt}.`
          : `Report completed for ${selectedTarget} at ${completedAt}.`,
      )
    } catch (runError) {
      const message = runError instanceof Error ? runError.message : 'Unknown error'
      setError(message)
      setStatus('')
      setReportHtml('')
      setHasInitialHtmlLoaded(false)
      setCommandOutput('')
    } finally {
      runningReportRef.current = false
      setRunningReport(false)
    }
  }, [projectPath, selectedTarget, hasInitialHtmlLoaded])

  useEffect(() => {
    if (!watchEnabled || !projectPath.trim() || !selectedTarget) {
      setWatchStatus('')
      return
    }

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(`${wsProtocol}//${window.location.host}/ws`)

    socket.addEventListener('open', () => {
      socket.send(
        JSON.stringify({
          action: 'subscribe',
          projectPath: projectPath.trim(),
          target: selectedTarget,
        }),
      )
    })

    socket.addEventListener('message', (event) => {
      let payload: {
        type?: string
        error?: string
        target?: string
        filePath?: string
        filePaths?: string[]
      }

      try {
        payload = JSON.parse(String(event.data)) as {
          type?: string
          error?: string
          target?: string
          filePath?: string
          filePaths?: string[]
        }
      } catch {
        setError('Received malformed websocket payload.')
        return
      }

      if (payload.type === 'subscribed') {
        const watched = payload.filePaths?.length
          ? payload.filePaths.join(', ')
          : payload.filePath ?? selectedTarget
        setWatchStatus(`Watching ${watched}`)
        return
      }

      if (payload.type === 'unsubscribed') {
        setWatchStatus('')
        return
      }

      if (payload.type === 'watch-error') {
        setError(payload.error ?? 'Unknown watch error.')
        setWatchStatus('')
        return
      }

      if (payload.type === 'target-changed') {
        if (runningReportRef.current) {
          pendingWatchRerunRef.current = true
          setStatus(`Detected change for ${payload.target ?? selectedTarget}. Waiting for current run...`)
          return
        }

        void runReport('watch')
      }
    })

    socket.addEventListener('error', () => {
      setWatchStatus('Watch connection failed.')
    })

    socket.addEventListener('close', () => {
      setWatchStatus('')
    })

    return () => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ action: 'unsubscribe' }))
      }
      socket.close()
    }
  }, [watchEnabled, projectPath, selectedTarget, runReport])

  useEffect(() => {
    if (!runningReport && pendingWatchRerunRef.current) {
      pendingWatchRerunRef.current = false
      void runReport('watch')
    }
  }, [runningReport, runReport])

  return (
    <main className="app">
      <details open>
        <summary>Inputs</summary>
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
            <button type="button" onClick={() => void runReport('manual')} disabled={!canRunReport}>
              {runningReport ? 'Running...' : 'Run report'}
            </button>
          </div>

          <label className="watchOption">
            <input
              type="checkbox"
              checked={watchEnabled}
              onChange={(event) => updateWatchEnabled(event.target.checked)}
              disabled={!projectPath.trim() || !selectedTarget}
            />
            Watch target binary for changes
          </label>
        </form>
      </details>

      {status && <p className="status">{status}</p>}
      {error && <p className="error">{error}</p>}
      {watchStatus && <p className="watchStatus">{watchStatus}</p>}

      {commandOutput && (
        <details>
          <summary>Command output</summary>
          <pre>{commandOutput}</pre>
        </details>
      )}

      <div className="frameWrap">
        {runningReport && (
          <div className="reloadIndicator" aria-live="polite">
            Refreshing report...
          </div>
        )}
        <iframe
          ref={iframeRef}
          title="reccmp report"
          srcDoc={
            reportHtml ||
            '<!doctype html><html><body style="margin:0;background:rgb(32,32,32);color:#f0f0f0;font-family:sans-serif;display:grid;place-items:center;height:100vh;"><p>No report loaded yet.</p></body></html>'
          }
        />
      </div>
    </main>
  )
}

export default App
