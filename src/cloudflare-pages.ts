/**
 * Cloudflare Pages deploy pipeline functions for Dagger
 *
 * Deploys a pre-built static artifact directory to a Cloudflare Pages project
 * via wrangler. Environment is selected by the Pages branch (production branch
 * = prod; named branches = preview aliases such as `staging` / `dev`), so the
 * same artifact promotes across environments unchanged.
 *
 * This is the platform-specific home for Pages deploys; generic build/artifact
 * concerns stay in the `frontend` module (e.g. `frontend write-runtime-config`).
 */
import {
  dag,
  Directory,
  Secret,
  object,
  func,
} from "@dagger.io/dagger"

/** The image wrangler runs in, pinned by digest so a moved tag cannot change it. */
const NODE_IMAGE =
  "node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb"

@object()
export class CloudflarePages {
  /**
   * Deploy a built static directory to a Cloudflare Pages project.
   *
   * Returns wrangler's stdout (which includes the deployment URL). For a
   * non-production `branch`, Cloudflare serves a stable per-branch alias plus
   * a unique immutable per-deployment preview URL.
   *
   * Set `commitDirty` when the artifact is mounted standalone (no git tree),
   * which wrangler otherwise reports as a dirty deploy. The Cloudflare API
   * token is passed as a Dagger Secret and never logged.
   *
   * Wrangler and every package it depends on are installed with `npm ci` from
   * the lockfile in `tooling/wrangler`, which pins each to an integrity hash,
   * before the token is attached; the image is pinned by digest.
   */
  @func()
  async deploy(
    source: Directory,
    projectName: string,
    cfApiToken: Secret,
    cfAccountId: string,
    branch: string = "",
    commitDirty: boolean = false,
  ): Promise<string> {
    const args = [
      "/tooling/node_modules/.bin/wrangler", "pages", "deploy", ".",
      "--project-name", projectName,
    ]

    if (branch) {
      args.push("--branch", branch)
    }

    if (commitDirty) {
      args.push("--commit-dirty=true")
    }

    return this.tooling()
      .withMountedDirectory("/deploy", source)
      .withWorkdir("/deploy")
      .withSecretVariable("CLOUDFLARE_API_TOKEN", cfApiToken)
      .withEnvVariable("CLOUDFLARE_ACCOUNT_ID", cfAccountId)
      .withExec(args)
      .stdout()
  }

  /** The pinned image with the locked wrangler installed in /tooling. */
  private tooling() {
    return dag
      .container()
      .from(NODE_IMAGE)
      .withDirectory("/tooling", dag.currentModule().source().directory("tooling/wrangler"))
      .withWorkdir("/tooling")
      .withExec(["npm", "ci", "--no-audit", "--no-fund"])
  }

  /** Self-test: the locked wrangler installs and reports the pinned version. */
  @func()
  async testTooling(): Promise<string> {
    const version = await this.tooling().withExec(["/tooling/node_modules/.bin/wrangler", "--version"]).stdout()
    if (!version.includes("4.158.0")) throw new Error(`the locked wrangler reports ${version.trim()}, not 4.158.0`)
    return "WRANGLER_TOOLING_OK"
  }
}
