let depth = 0
let queued: (() => void) | undefined
const commitListeners = new Set<() => void>()

export function isInTransaction(): boolean {
  return depth > 0
}

export function onTransactionCommit(listener: () => void): () => void {
  commitListeners.add(listener)
  return () => {
    commitListeners.delete(listener)
  }
}

export function scheduleSimulation(action: () => void): void {
  if (depth) queued = action
  else action()
}

export function simulationTransaction(action: () => void): void {
  depth++
  try {
    action()
  } finally {
    depth--
    if (!depth) {
      const pending = queued
      queued = undefined
      for (const listener of commitListeners) listener()
      pending?.()
    }
  }
}
