/**
 * Counts the tests a `dotnet test` run executed from the TRX files its `trx` logger writes, one per
 * test assembly, so a pipeline can fail when fewer tests or fewer assemblies ran than expected. A
 * test project left out of the run, or a filter that drops tests, then turns the run red instead of
 * quietly green. Console output is not read: parallel assemblies interleave it, and any line can
 * imitate a summary.
 */

/** The tests one run executed, summed over its TRX files. */
export interface TestCount {
  /** TRX files read: one per test assembly that ran. */
  assemblies: number
  total: number
  /** Tests that ran: the TRX `executed` counter, which leaves out skipped tests. */
  executed: number
}

/** Sums the `<Counters>` of each TRX file's contents. Throws on a file that has none. */
export function countTrx(files: readonly string[]): TestCount {
  let total = 0
  let executed = 0
  for (const contents of files) {
    const counters = /<Counters\b[^>]*>/.exec(contents)?.[0]
    const attribute = (name: string) => counters && new RegExp(`\\b${name}="(\\d+)"`).exec(counters)?.[1]
    const fileTotal = attribute("total")
    const fileExecuted = attribute("executed")
    if (!fileTotal || !fileExecuted) throw new Error("A TRX file has no <Counters> with total and executed.")
    total += Number(fileTotal)
    executed += Number(fileExecuted)
  }
  return { assemblies: files.length, total, executed }
}

/** When one TRX file's test assembly ran, from its `<Times>` element. */
export interface AssemblyTime {
  assembly: string
  start: Date
  finish: Date
}

/** Each TRX file's assembly and run window; files without `<Times>` start and finish are left out. */
export function trxTimes(files: readonly string[]): AssemblyTime[] {
  return files.flatMap((contents) => {
    const times = /<Times\b[^>]*>/.exec(contents)?.[0]
    const at = (name: string) => times && new RegExp(`\\b${name}="([^"]+)"`).exec(times)?.[1]
    const start = at("start")
    const finish = at("finish")
    const storage = /\bstorage="([^"]+)"/.exec(contents)?.[1]
    if (!start || !finish) return []
    return [{ assembly: storage?.split(/[\\/]/).pop() ?? "(unknown assembly)", start: new Date(start), finish: new Date(finish) }]
  })
}

/**
 * One line per test assembly, in start order: seconds from the first start to its own start and
 * finish, and how long it ran. The last line to finish is the run's critical path.
 */
export function timeline(times: readonly AssemblyTime[]): string {
  if (times.length === 0) return "No TRX file recorded when its assembly ran."
  const origin = Math.min(...times.map((time) => time.start.getTime()))
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1).padStart(6)}s`
  return [...times]
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .map(({ assembly, start, finish }) => {
      const from = seconds(start.getTime() - origin)
      const to = seconds(finish.getTime() - origin)
      return `${from} → ${to}  ${seconds(finish.getTime() - start.getTime())}  ${assembly}`
    })
    .join("\n")
}

/**
 * Throws unless `count` reaches both floors, saying what ran either way. A floor of 0 checks
 * nothing.
 */
export function assertTestFloor(count: TestCount, minTests: number, minAssemblies: number): string {
  const ran =
    `dotnet test executed ${count.executed} test(s) (${count.total} total) across ` +
    `${count.assemblies} test assembly(ies); floors: ${minTests} test(s), ${minAssemblies} assembly(ies).`
  if (count.executed < minTests || count.assemblies < minAssemblies)
    throw new Error(`${ran} Below a floor: a test project left out of the run, or a filter, drops tests without failing any.`)
  return ran
}
