type ReccmpRow = {
  address: string
  [key: string]: unknown
}

type ReccmpReport = {
  data: ReccmpRow[]
  [key: string]: unknown
}

type ReccmpStateLike = {
  state: {
    expanded: Record<string, boolean>
  }
  dataset: ReccmpRow[]
  updateResults: () => void
}

type ReccmpProviderLike = HTMLElement & {
  reccmp?: ReccmpStateLike
  callListeners?: () => void
  tables?: Array<(state: unknown) => void>
}

type ReccmpWindowLike = Window & {
  __reccmpDataDict?: Record<string, ReccmpRow>
  global_reccmp_report?: ReccmpReport
}

function extractReportFromHtml(html: string, win: ReccmpWindowLike): ReccmpReport | null {
  const parser = new DOMParser()
  const parsedDoc = parser.parseFromString(html, 'text/html')
  const scriptNodes = Array.from(parsedDoc.querySelectorAll('script'))

  const reportScript = scriptNodes.find((scriptNode) =>
    /window\.global_reccmp_report\s*=/.test(scriptNode.textContent ?? ''),
  )

  const scriptText = reportScript?.textContent
  if (!scriptText) {
    return null
  }

  const previous = win.global_reccmp_report
  const hadValue = typeof previous !== 'undefined'

  try {
    const patchScript = win.document.createElement('script')
    patchScript.textContent = scriptText
    win.document.head.appendChild(patchScript)
    patchScript.remove()

    if (!win.global_reccmp_report || !Array.isArray(win.global_reccmp_report.data)) {
      return null
    }

    return win.global_reccmp_report
  } catch {
    return null
  } finally {
    if (hadValue) {
      win.global_reccmp_report = previous
    } else {
      // Keep the runtime window clean when there was no prior value.
      delete win.global_reccmp_report
    }
  }
}

export function applyIncrementalReportUpdate(
  iframe: HTMLIFrameElement | null,
  reportHtmlInput: string,
): boolean {
  const doc = iframe?.contentDocument
  const win = iframe?.contentWindow as ReccmpWindowLike | null

  if (!doc || !win) {
    return false
  }

  const provider = doc.querySelector('reccmp-provider') as ReccmpProviderLike | null
  const reccmp = provider?.reccmp
  if (!provider || !reccmp || typeof reccmp.updateResults !== 'function') {
    return false
  }

  const parsedReport = extractReportFromHtml(reportHtmlInput, win)
  if (!parsedReport || !Array.isArray(parsedReport.data)) {
    return false
  }

  const validAddresses = new Set(parsedReport.data.map((row) => row.address))
  const nextExpanded = Object.fromEntries(
    Object.entries(reccmp.state.expanded ?? {}).filter(([address]) => validAddresses.has(address)),
  )

  reccmp.dataset = parsedReport.data
  reccmp.state.expanded = nextExpanded
  reccmp.updateResults()

  win.global_reccmp_report = parsedReport
  win.__reccmpDataDict = Object.fromEntries(parsedReport.data.map((row) => [row.address, row]))
  const patchScript = doc.createElement('script')
  patchScript.textContent = 'getDataByAddr = (addr) => window.__reccmpDataDict[addr];'
  doc.head.appendChild(patchScript)
  patchScript.remove()

  if (typeof provider.callListeners === 'function') {
    provider.callListeners()
  }

  if (Array.isArray(provider.tables)) {
    for (const tableListener of provider.tables) {
      tableListener(reccmp.state)
    }
  }

  return true
}
