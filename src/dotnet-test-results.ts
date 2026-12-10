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
  const assemblies = new Set<string>()
  for (let i = 0; i < files.length; i++) {
    const contents = files[i]!
    const counters = /<Counters\b[^>]*>/.exec(contents)?.[0]
    const attribute = (name: string) => counters && new RegExp(`\\b${name}="(\\d+)"`).exec(counters)?.[1]
    const fileTotal = attribute("total")
    const fileExecuted = attribute("executed")
    if (!fileTotal || !fileExecuted) throw new Error("A TRX file has no <Counters> with total and executed.")
    total += Number(fileTotal)
    executed += Number(fileExecuted)
    const storage = /\bstorage="([^"]+)"/.exec(contents)?.[1]
    assemblies.add(storage?.split(/[\\/]/).pop() ?? `#${i}`)
  }
  return { assemblies: assemblies.size, total, executed }
}

/** Parses `path[:shards]` from `firstTestProjects`. Rejects non-positive or non-numeric shard counts. */
export function parseFirstTestProject(spec: string, normalize: (p: string) => string): { path: string; shards: number } {
  const trimmed = spec.trim()
  const colon = trimmed.lastIndexOf(":")
  if (colon === -1) return { path: normalize(trimmed), shards: 1 }
  const rawShards = trimmed.slice(colon + 1)
  if (!/^[1-9]\d*$/.test(rawShards))
    throw new Error(`Invalid shard count in firstTestProjects entry "${spec}": expected a positive integer after ":"`)
  return { path: normalize(trimmed.slice(0, colon)), shards: Number(rawShards) }
}

/** Extracts sorted unique fully-qualified class names from `dotnet test --list-tests` stdout. */
export function parseListedClasses(stdout: string): string[] {
  const marker = "The following Tests are available:"
  const start = stdout.indexOf(marker)
  if (start === -1) return []
  const classes = new Set<string>()
  for (const raw of stdout.slice(start + marker.length).split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const paren = line.indexOf("(")
    const methodFqn = paren === -1 ? line : line.slice(0, paren)
    const dot = methodFqn.lastIndexOf(".")
    if (dot > 0) classes.add(methodFqn.slice(0, dot))
  }
  return [...classes].sort()
}

/**
 * Partitions test class names into up to `shards` disjoint buckets for `FullyQualifiedName~<class>.`
 * filters. Any pair of classes where one could substring-match the other is kept in the same bucket
 * so no test executes in more than one shard.
 */
export function partitionClasses(classes: readonly string[], shards: number): string[][] {
  if (classes.length === 0) return []
  const sorted = [...new Set(classes)].sort()
  // Group any class whose `<class>.` token appears inside another class's `<class>.` token.
  const units: string[][] = []
  for (const cls of sorted) {
    const token = `${cls}.`
    const group = units.find((u) => u.some((other) => `${other}.`.includes(token) || token.includes(`${other}.`)))
    if (group) group.push(cls)
    else units.push([cls])
  }
  const count = Math.min(shards, units.length)
  const buckets: string[][] = Array.from({ length: count }, () => [])
  for (let i = 0; i < units.length; i++) {
    buckets[i % count]!.push(...units[i]!)
  }
  return buckets
}

const escapeXml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")

/** Builds a VSTest `.runsettings` document selecting only tests in `classes`. */
export function shardRunSettings(classes: readonly string[]): string {
  const filter = classes.map((cls) => `FullyQualifiedName~${cls}.`).join("|")
  return (
    `<?xml version="1.0" encoding="utf-8"?>\n` +
    `<RunSettings>\n` +
    `  <RunConfiguration>\n` +
    `    <TestCaseFilter>${escapeXml(filter)}</TestCaseFilter>\n` +
    `  </RunConfiguration>\n` +
    `</RunSettings>\n`
  )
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
