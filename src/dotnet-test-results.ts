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
