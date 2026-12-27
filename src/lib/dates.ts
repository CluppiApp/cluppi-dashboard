// Days are 'YYYY-MM-DD' and times 'HH:MM', always as on a clock in Kyiv.
const ZONE = 'Europe/Kyiv'

function kyivParts(at: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)!.value
  return { day: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}

export const kyivNow = () => kyivParts(new Date())
export const kyivFromISO = (iso: string) => kyivParts(new Date(iso))

/** The instant at which a clock in Kyiv shows this day and time. */
export function kyivToISO(day: string, time: string): string {
  const wanted = Date.parse(`${day}T${time}:00Z`)
  let at = wanted
  // Two steps settle the offset on the days when the clocks change.
  for (let i = 0; i < 2; i++) {
    const seen = kyivParts(new Date(at))
    at += wanted - Date.parse(`${seen.day}T${seen.time}:00Z`)
  }
  return new Date(at).toISOString()
}

/** Whole days between two days. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Monday of the week of this day. */
export function weekStart(day: string): string {
  const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7
  return addDays(day, -weekday)
}

const fmt = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', ...options })
  return (day: string) => f.format(new Date(`${day}T00:00:00Z`))
}
export const weekdayShort = fmt({ weekday: 'short' })
export const dayMonth = fmt({ day: 'numeric', month: 'short' })
export const dayLong = fmt({ weekday: 'long', day: 'numeric', month: 'long' })
