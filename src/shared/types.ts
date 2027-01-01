export interface Line {
  id: string
  name: string
  prefix: string
  note: string
  enabled: boolean
  attempts: number
  successes: number
  totalMs: number
}

export interface Policy {
  blocked: string[]
  noReferer: boolean
}

export type ProbeResult =
  | { status: 'queued' | 'checking' | 'timeout' | 'cancelled' }
  | { status: 'failed'; reason: string }
  | { status: 'ready'; ms: number }

export interface SubLine {
  id: string
  name: string
  active?: boolean
  result: ProbeResult
}

export interface Candidate {
  id: string
  url: string
}

export interface Progress {
  run: string
  id: string
  result?: ProbeResult
  subLines?: SubLine[]
}
