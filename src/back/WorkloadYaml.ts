import yaml from 'js-yaml'
import type { V1ObjectMeta } from '@kubernetes/client-node'
import { ESdsfObjectKind } from '../common/SdsfTypes'

/*
    A workload as the ISPF editor shows it, and back. Pure: the tests feed it objects and texts written by hand.

    It is what `kubectl edit` shows: the object with its apiVersion and kind, without status (the controller's,
    not the operator's) and without managedFields (bookkeeping nobody edits by hand). The resourceVersion stays
    in, so the replace that saves it is refused if somebody changed the object meanwhile.
*/

export const EDITABLE_KINDS: ESdsfObjectKind[] = [ESdsfObjectKind.DEPLOYMENT, ESdsfObjectKind.STATEFULSET, ESdsfObjectKind.DAEMONSET, ESdsfObjectKind.CRONJOB]

export const apiVersionOf = (kind: ESdsfObjectKind): string => kind === ESdsfObjectKind.CRONJOB ? 'batch/v1' : 'apps/v1'

export const editableYaml = (kind: ESdsfObjectKind, object: { metadata?: V1ObjectMeta; status?: unknown }): string => {
    const { managedFields: _managed, ...metadata } = object.metadata ?? {}
    const { status: _status, metadata: _metadata, ...rest } = object
    return yaml.dump({ apiVersion: apiVersionOf(kind), kind, metadata, ...rest }, { indent: 2, noRefs: true, lineWidth: -1 })
}

/*
    Who else keeps the object as it wants it: the next sync of Helm, Argo CD or Flux undoes a change made by
    hand, so the editor says it when it opens. '' when nobody does.
*/
export const managedByOf = (metadata: V1ObjectMeta | undefined): string => {
    const labels = metadata?.labels ?? {}
    const annotations = metadata?.annotations ?? {}
    if (Object.keys(labels).some(l => l.startsWith('kustomize.toolkit.fluxcd.io/') || l.startsWith('helm.toolkit.fluxcd.io/'))) return 'FLUX'
    if (annotations['argocd.argoproj.io/tracking-id'] || labels['argocd.argoproj.io/instance']) return 'ARGOCD'
    if ((labels['app.kubernetes.io/managed-by'] ?? '').toLowerCase() === 'helm' || annotations['meta.helm.sh/release-name']) return 'HELM'
    return ''
}

// The edited text as an object. Throws what js-yaml throws when it cannot read it (see yamlErrorReason and yamlErrorLine).
export const loadEdited = (text: string): unknown => yaml.load(text)

// Why a text could not be read, as js-yaml says it.
export const yamlErrorReason = (err: unknown): string =>
    (err as { reason?: string }).reason ?? (err instanceof Error ? err.message : String(err))

// The 1-based line where a text could not be read; undefined when the error does not say.
export const yamlErrorLine = (err: unknown): number | undefined => {
    const line = (err as { mark?: { line?: number } }).mark?.line
    return line === undefined ? undefined : line + 1
}

// What was opened is what is saved: not another object under the same name, nor another name.
export const sameObject = (body: unknown, kind: ESdsfObjectKind, namespace: string, name: string): boolean => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return false
    const object = body as { kind?: unknown; metadata?: { name?: unknown; namespace?: unknown } }
    return object.kind === kind && object.metadata?.name === name && (object.metadata?.namespace ?? namespace) === namespace
}
