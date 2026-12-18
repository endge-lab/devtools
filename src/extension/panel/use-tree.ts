import type { ComputedRef } from 'vue'
import type { FrameState } from './connection'
import type { DomainFocus } from './focus'
import type { TreeNode } from './tree-model'
import { computed } from 'vue'
import { computeFocus } from './focus'
import { buildTree } from './tree-model'
import { uiState } from './ui-state'

export function isOpen(key: string, defaultOpen: boolean): boolean {
  if (uiState.collapsed.has(key)) {
    return false
  }
  return uiState.expanded.has(key) || defaultOpen
}

export function setOpen(key: string, open: boolean): void {
  if (open) {
    uiState.collapsed.delete(key)
    uiState.expanded.add(key)
  }
  else {
    uiState.expanded.delete(key)
    uiState.collapsed.add(key)
  }
}

/**
 * Дерево выбранного фрейма и цепочка runtime, по которой оно сужено.
 */
export function useTree(frame: ComputedRef<FrameState | null>): {
  focus: ComputedRef<DomainFocus | null>
  tree: ComputedRef<TreeNode[]>
  byKey: ComputedRef<Map<string, TreeNode>>
  parents: ComputedRef<Map<string, string | null>>
} {
  const focus = computed(() => {
    const domain = frame.value?.domain
    return domain && uiState.focusRuntime ? computeFocus(domain.nodes, uiState.focusRuntime) : null
  })
  const tree = computed(() => {
    const current = frame.value
    return current?.domain
      ? buildTree({ domain: current.domain, components: current.components, isOpen, focus: focus.value })
      : []
  })
  const index = computed(() => {
    const byKey = new Map<string, TreeNode>()
    const parents = new Map<string, string | null>()
    const walk = (nodes: TreeNode[], parent: string | null): void => {
      for (const node of nodes) {
        byKey.set(node.key, node)
        parents.set(node.key, parent)
        walk(node.children, node.key)
      }
    }
    walk(tree.value, null)
    return { byKey, parents }
  })
  return { focus, tree, byKey: computed(() => index.value.byKey), parents: computed(() => index.value.parents) }
}
