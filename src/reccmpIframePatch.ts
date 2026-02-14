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

function coerceReport(input: unknown): ReccmpReport | null {
  if (!input || typeof input !== 'object') {
    return null
  }

  const candidate = input as ReccmpReport
  if (!Array.isArray(candidate.data)) {
    return null
  }

  return candidate
}

/** 
 * Apply a JSON report to existing reccmp iframe without reloading.
 * Makes several assumptions about reccmp's JavaScript that are likely fragile.
 */
export function applyIncrementalReportUpdate(
  iframe: HTMLIFrameElement | null,
  reportInput: unknown,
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

  const parsedReport = coerceReport(reportInput)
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
