export type Fill = {
  /** Input tokens the last response was answered over. */
  tokens: number
}

export type GitChange = {
  /** Repo-relative path, forward slashes. */
  path: string
  /** M modified, A added, D deleted, R renamed, C copied, T type, U untracked, ! conflict. */
  code: string
}

export type GitStatus = {
  /** Current branch ('' when git didn't say). */
  branch: string
  /** In the index (Staged Changes). */
  staged: GitChange[]
  /** In the working tree, untracked included (Changes). */
  changes: GitChange[]
}

export type GitRepo = GitStatus & {
  /** Its folder relative to the session's: '' for the session's own repo, else the sub-repo's folder name. */
  path: string
  /** What the row calls it: the folder's name. */
  name: string
}

declare module 'claude-code' {
  interface PluginState {
    'prompt-hud': {
      fill: Fill | null
      /** The session's repo and the repos one folder below it, clean ones included; null with none. */
      repos: GitRepo[] | null
      /** The `path` of each repo whose lists are open. */
      reposOpen: string[]
    }
  }
}
