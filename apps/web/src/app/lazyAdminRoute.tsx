import type { ComponentType } from 'react';
import type { Permission } from '@filmovy-kviz/quiz-domain';

// Load the module before committing navigation. Component-level Suspense would
// delay mounting the page (and starting its data reads) after showing a fallback.
export function lazyAdminRoute(load: () => Promise<ComponentType>, requires: readonly Permission[]) {
  return async () => {
    const [Page, { PermissionGate }] = await Promise.all([load(), import('../features/access/PermissionGate')]);
    function GuardedPage() {
      return <PermissionGate requires={requires}><Page /></PermissionGate>;
    }
    return { Component: GuardedPage };
  };
}

// Only load the editor code on intent. Quiz data still waits for authorized navigation.
export const loadEditor = () => import('../routes/admin/QuizEditorPage').then(module => module.QuizEditorPage);
const preloadEditor = () => { void loadEditor().catch(() => undefined); };
export const editorLinkEvents = { onPointerEnter: preloadEditor, onFocus: preloadEditor };
