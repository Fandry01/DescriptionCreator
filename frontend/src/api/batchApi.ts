import { requestJson } from './descriptionApi'
import type { ProductDescriptionDraft, ProductSummary, PublishDescriptionResponse } from '../types/product'

export type BatchItem = {
  id: number
  product: ProductSummary
  status: 'queued' | 'ready' | 'failed'
  draft: ProductDescriptionDraft | null
  description: string | null
  error: string | null
  approved: boolean
}

const root = '/api/description-batches'

export function getBatchDrafts() {
  return requestJson<BatchItem[]>(root)
}

export function enqueueBatch(products: ProductSummary[]) {
  return requestJson<void>(root, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(products),
  })
}

export function saveBatchDraft(id: number, description: string) {
  return requestJson<BatchItem>(`${root}/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ description }),
  })
}

export function publishBatchDraft(id: number, description: string, requireApproval = false) {
  return requestJson<PublishDescriptionResponse>(`${root}/${id}/${requireApproval ? 'publish-approved' : 'publish'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ description }),
  })
}

export function approveBatchDraft(id: number, description: string) {
  return requestJson<BatchItem>(`${root}/${id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ description }),
  })
}

export function regenerateBatchDraft(id: number) {
  return requestJson<ProductDescriptionDraft>(`${root}/${id}/regenerate`, { method: 'POST' })
}
