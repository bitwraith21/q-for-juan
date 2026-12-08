export type Branch = { id: number; code: string; name: string; location: string; timezone: string }
export type Identity = { id: number; name: string; role: 'hq_admin' | 'hq_it' | 'manager' | 'operator' | 'kiosk' | 'tv' }
export type Socket = { enabled: boolean; key: string }
export type KioskField = { key: string; label: string; type: 'text' | 'digits' | 'select' | 'date'; required: boolean; placeholder: string; options: string[] }
export type Service = { id: number; name: string; prefix: string; description: string; senior_enabled: boolean; open: boolean; preset: string; version: number; kiosk_revision: number; kiosk_fields: KioskField[] }
export type Counter = { id: number; name: string; senior_only: boolean; is_open: boolean }
export type Ticket = { id: number; number: string; state: string; priority: string; verification: string; counter_id: number | null; service_id: number; service: string; stage: string; queued_at: string; has_kiosk_answers?: boolean }
export type KioskAnswer = { key: string; label: string; value: string }
export type Receipt = { id: number; number: string; service: string; branch: string; issued_at: string }
export type PublicCall = { id: number; number: string; counter: string }
export type Priority = { enabled: boolean; verification_required: boolean; eligibility: string }
export type Playlist = { id: number; name: string; loop: boolean; items: { id: number; title: string; url: string }[] }
export type Snapshot = {
  calls: PublicCall[]; server_time: string; services: Service[]; priority: Priority
  playlist?: Playlist; tv_displays?: Playlist[]
  waiting?: Ticket[]; active?: Ticket[]; counters?: Counter[]; waiting_total?: number; serving_total?: number; completed_today?: number
  hourly?: Record<number, number>; eligible_stages?: { counter_id: number; stage_id: number }[]
  waiting_stages?: Record<number, number>; activity?: { id: number; action: string; created_at: string; number: string | null }[]
}
