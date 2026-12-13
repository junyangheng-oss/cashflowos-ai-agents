// 🎌 Gazetted public holidays for the states our clinics are in (2026–2027).
// Source: payroll.autocountcloud.com/public-holidays (per-state "observed in"),
// cleaned up. Islamic dates are provisional (moon sighting) — admins can add or
// delete days in HR → Holidays when the government confirms or announces extra ones.
export type StateCode = 'SGR' | 'KUL' | 'JHR' | 'PNG'
export type Holiday = { id?: number; date: string; name: string; states: StateCode[]; provisional: boolean }

// Which state each branch follows. Cheras = Bandar Mahkota Cheras (Selangor).
export const BRANCH_STATE: Record<string, StateCode> = { CHERAS: 'SGR', KL: 'KUL', ECO: 'JHR', SUTERA: 'JHR', PENANG: 'PNG', HQ: 'SGR' }
export const STATE_NAME: Record<StateCode, string> = { SGR: 'Selangor', KUL: 'Kuala Lumpur', JHR: 'Johor', PNG: 'Penang' }

const A: StateCode[] = ['SGR', 'KUL', 'JHR', 'PNG']
const noJ: StateCode[] = ['SGR', 'KUL', 'PNG']
const h = (date: string, name: string, states: StateCode[], provisional = false): Holiday => ({ date, name, states, provisional })

export const GAZETTED: Holiday[] = [
  // 2026
  h('2026-01-01', "New Year's Day", noJ),
  h('2026-02-01', 'Thaipusam', A),
  h('2026-02-01', 'Federal Territory Day', ['KUL']),
  h('2026-02-02', 'Thaipusam (replacement)', A),
  h('2026-02-17', 'Chinese New Year', A),
  h('2026-02-18', 'Chinese New Year (2nd day)', A),
  h('2026-02-19', 'Awal Ramadan', ['JHR'], true),
  h('2026-03-07', 'Nuzul Al-Quran', noJ, true),
  h('2026-03-21', 'Hari Raya Aidilfitri', A, true),
  h('2026-03-22', 'Hari Raya Aidilfitri (2nd day)', A, true),
  h('2026-03-23', 'Hari Raya Aidilfitri (replacement)', noJ, true),
  h('2026-03-23', "Sultan of Johor's Birthday", ['JHR']),
  h('2026-03-24', 'Hari Raya Aidilfitri (replacement)', ['JHR'], true),
  h('2026-05-01', 'Labour Day', A),
  h('2026-05-27', 'Hari Raya Haji', A, true),
  h('2026-05-31', 'Wesak Day', A),
  h('2026-06-01', "Agong's Birthday", A),
  h('2026-06-02', 'Wesak Day (replacement)', A),
  h('2026-06-17', 'Awal Muharram', A, true),
  h('2026-07-07', 'George Town World Heritage City Day', ['PNG']),
  h('2026-07-11', "Penang Governor's Birthday", ['PNG']),
  h('2026-07-21', 'Hari Hol Almarhum Sultan Iskandar', ['JHR']),
  h('2026-08-25', "Prophet Muhammad's Birthday", A, true),
  h('2026-08-31', 'Merdeka Day', A),
  h('2026-09-16', 'Malaysia Day', A),
  h('2026-11-08', 'Deepavali', A),
  h('2026-11-09', 'Deepavali (replacement)', A),
  h('2026-12-11', "Sultan of Selangor's Birthday", ['SGR']),
  h('2026-12-25', 'Christmas Day', A),
  // 2027
  h('2027-01-01', "New Year's Day", noJ),
  h('2027-01-22', 'Thaipusam', A),
  h('2027-02-01', 'Federal Territory Day', ['KUL']),
  h('2027-02-06', 'Chinese New Year', A),
  h('2027-02-07', 'Chinese New Year (2nd day)', A),
  h('2027-02-08', 'Chinese New Year (replacement)', A),
  h('2027-02-08', 'Awal Ramadan', ['JHR'], true),
  h('2027-02-24', 'Nuzul Al-Quran', noJ, true),
  h('2027-03-10', 'Hari Raya Aidilfitri', A, true),
  h('2027-03-11', 'Hari Raya Aidilfitri (2nd day)', A, true),
  h('2027-03-23', "Sultan of Johor's Birthday", ['JHR']),
  h('2027-05-01', 'Labour Day', A),
  h('2027-05-17', 'Hari Raya Haji', A, true),
  h('2027-05-20', 'Wesak Day', A),
  h('2027-06-06', 'Awal Muharram', A, true),
  h('2027-06-07', "Agong's Birthday", A),
  h('2027-06-08', 'Awal Muharram (replacement)', A, true),
  h('2027-07-07', 'George Town World Heritage City Day', ['PNG']),
  h('2027-07-10', "Penang Governor's Birthday", ['PNG']),
  h('2027-07-11', 'Hari Hol Almarhum Sultan Iskandar', ['JHR']),
  h('2027-08-15', "Prophet Muhammad's Birthday", A, true),
  h('2027-08-16', "Prophet Muhammad's Birthday (replacement)", A, true),
  h('2027-08-31', 'Merdeka Day', A),
  h('2027-09-16', 'Malaysia Day', A),
  h('2027-10-28', 'Deepavali', A),
  h('2027-12-11', "Sultan of Selangor's Birthday", ['SGR']),
  h('2027-12-25', 'Christmas Day', A),
]

// The holiday(s) a branch has on a date (joined name), or undefined.
export function holidayFor(list: Holiday[], branch: string, date: string): string | undefined {
  const st = BRANCH_STATE[branch] ?? 'SGR'
  const names = list.filter(x => x.date === date && x.states.includes(st)).map(x => x.name)
  return names.length ? names.join(' / ') : undefined
}
