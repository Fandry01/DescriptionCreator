import { useCallback, useEffect, useState } from 'react'
import { getProducts } from './api/descriptionApi'
import { enqueueBatch, getBatchDrafts, publishBatchDraft, type BatchItem } from './api/batchApi'
import { ApiError } from './api/descriptionApi'
import { getCurrentUser, getUsage, logout } from './api/authApi'
import { LoginPage } from './components/LoginPage'
import { ProductEditor } from './components/ProductEditor'
import { ProductList } from './components/ProductList'
import type { ProductSummary } from './types/product'
import type { AuthUser, UsageStatus } from './types/auth'
import './App.css'

const BATCH_LIMIT = 10

function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null)
  const [checkingAuth, setCheckingAuth] = useState(true)
  const [usage, setUsage] = useState<UsageStatus | null>(null)
  const [productFilter, setProductFilter] = useState<'missing' | 'all'>('missing')
  const [products, setProducts] = useState<ProductSummary[]>([])
  const [selectedProduct, setSelectedProduct] =
    useState<ProductSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selection, setSelection] = useState<ProductSummary[]>([])
  const [batchItems, setBatchItems] = useState<Record<string, BatchItem>>({})
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchError, setBatchError] = useState<string | null>(null)
  const [openedDraft, setOpenedDraft] = useState<BatchItem | null>(null)
  const [publishIds, setPublishIds] = useState<number[]>([])
  const [bulkPublishing, setBulkPublishing] = useState(false)
  const [publishResults, setPublishResults] = useState<{ id: number; title: string; message: string }[]>([])
  const publishSelection = Object.values(batchItems).filter((item) =>
    publishIds.includes(item.id) && item.status === 'ready' && item.description?.trim(),
  )

  async function publishSelected(requireApproval: boolean) {
    if (bulkPublishing || !publishSelection.length || publishSelection.length > BATCH_LIMIT) return
    if (requireApproval && !publishSelection.every((item) => item.approved)) return
    if (!window.confirm(requireApproval
      ? `Publish ${publishSelection.length} approved descriptions to Shopify?`
      : `Approve the current saved text and publish ${publishSelection.length} descriptions to Shopify as-is?`)) return

    setBulkPublishing(true)
    setPublishResults([])
    try {
      for (const item of publishSelection) {
        let message: string
        try {
          const result = await publishBatchDraft(item.id, item.description ?? '', requireApproval)
          handlePublished(result.handle, result.publishedDescriptionHtml)
          setPublishIds((current) => current.filter((id) => id !== item.id))
          message = 'Published'
        } catch (failure) {
          message = failure instanceof ApiError && failure.status === 409
            ? 'Conflict. Open the draft and check the saved text, approval and Shopify description.'
            : 'Could not publish. Check the draft and try again.'
        }
        setPublishResults((current) => [...current, { id: item.id, title: item.product.title, message }])
      }
    } finally {
      setBulkPublishing(false)
    }
  }

  function toggleProduct(product: ProductSummary) {
    setSelection((current) => current.some(({ id }) => id === product.id)
      ? current.filter(({ id }) => id !== product.id)
      : current.length < BATCH_LIMIT ? [...current, product] : current)
  }

  async function generateBatch(batch: ProductSummary[]) {
    if (batchRunning || batch.length === 0 || batch.length > BATCH_LIMIT) return
    setBatchRunning(true)
    setBatchError(null)
    try {
      await enqueueBatch(batch)
      setSelection([])
    } catch {
      setBatchError('The batch could not be submitted. Please try again.')
    } finally {
      setBatchRunning(false)
    }
  }

  const refreshUsage = useCallback(async () => {
    try { setUsage(await getUsage()) } catch { setUsage(null) }
  }, [])

  useEffect(() => {
    if (!authUser) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    let hadQueuedDrafts = false
    async function poll() {
      try {
        const items = await getBatchDrafts()
        if (!active) return
        setBatchItems(Object.fromEntries(items.map((item) => [item.product.id, item])))
        const hasQueuedDrafts = items.some((item) => item.status === 'queued')
        if (hasQueuedDrafts || hadQueuedDrafts) void refreshUsage()
        hadQueuedDrafts = hasQueuedDrafts
      } catch {
        // A temporary connection failure is retried by the next poll.
      } finally {
        if (active) timer = setTimeout(() => void poll(), 2000)
      }
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [authUser, refreshUsage])

  function openProduct(product: ProductSummary) {
    const item = batchItems[product.id]
    setOpenedDraft(item?.status === 'ready' ? item : null)
    setSelectedProduct(product)
  }

  useEffect(() => {
    getCurrentUser()
      .then((user) => {
        setAuthUser(user)
        void refreshUsage()
      })
      .catch((failure) => {
        if (!(failure instanceof ApiError && failure.status === 401)) {
          setError('Authentication could not be checked. Please try again.')
        }
      })
      .finally(() => setCheckingAuth(false))
  }, [refreshUsage])

  const loadProducts = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      setProducts(await getProducts(productFilter === 'missing'))
    } catch {
      setError('We could not connect to Shopify. Check the backend and try again.')
    } finally {
      setLoading(false)
    }
  }, [productFilter])

  useEffect(() => {
    if (!authUser) return
    const controller = new AbortController()
    let active = true

    getProducts(productFilter === 'missing', controller.signal)
      .then((loadedProducts) => {
        if (active) setProducts(loadedProducts)
      })
      .catch(() => {
        if (active) {
          setError('We could not connect to Shopify. Check the backend and try again.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [authUser, productFilter])

  function handleAuthenticated(user: AuthUser) {
    setAuthUser(user)
    setLoading(true)
    setError(null)
    void refreshUsage()
  }

  async function handleLogout() {
    try { await logout() } finally {
      setAuthUser(null)
      setUsage(null)
      setProducts([])
      setSelectedProduct(null)
      setSelection([])
      setBatchItems({})
      setOpenedDraft(null)
      setPublishIds([])
      setPublishResults([])
    }
  }

  function handlePublished(handle: string, publishedDescriptionHtml: string) {
    setSelection((current) => current.filter((product) => product.handle !== handle))
    setBatchItems((current) => Object.fromEntries(
      Object.entries(current).filter(([, item]) => item.product.handle !== handle),
    ))
    setProducts((current) => productFilter === 'missing'
      ? current.filter((product) => product.handle !== handle)
      : current.map((product) => product.handle === handle
        ? { ...product, descriptionHtml: publishedDescriptionHtml }
        : product),
    )
  }

  function handleProductFilterChange(filter: 'missing' | 'all') {
    if (filter === productFilter || bulkPublishing) return
    setProductFilter(filter)
    setSelection([])
    setLoading(true)
    setError(null)
  }

  if (checkingAuth) {
    return <div className="auth-loading" role="status"><span className="spinner" /> Checking session…</div>
  }

  if (!authUser) return <LoginPage onAuthenticated={handleAuthenticated} />

  return (
    <div className="app-shell">
      <header className="app-header">
        <button
          aria-label="Go to product descriptions"
          className="brand"
          onClick={() => setSelectedProduct(null)}
          type="button"
        >
          <span className="brand-monogram" aria-hidden="true">DS</span>
          <span>
            <strong>Designer Stories</strong>
            <small>Description Creator</small>
          </span>
        </button>
        <div className="header-account">
          {usage && <span className="usage-indicator">{usage.used} / {usage.limit} generations</span>}
          <span className="account-name">{authUser.displayName || authUser.email}</span>
          <button className="button button-quiet" disabled={batchRunning || bulkPublishing} onClick={() => void handleLogout()} type="button">Logout</button>
        </div>
      </header>

      <main className="app-main">
        {selectedProduct ? (
          <ProductEditor
            key={selectedProduct.id}
            batchDraft={openedDraft}
            onGenerated={() => void refreshUsage()}
            onBack={() => setSelectedProduct(null)}
            onPublished={handlePublished}
            product={selectedProduct}
          />
        ) : (
          <>
          {batchError && <p role="alert">{batchError}</p>}
          {(bulkPublishing || publishResults.length > 0) && (
            <section className="batch-review" aria-label="Publication results" aria-live="polite">
              <h2>{bulkPublishing ? 'Publishing drafts…' : 'Publication results'}</h2>
              <ul>{publishResults.map(({ id, title, message }) => <li key={id}><strong>{title}</strong> {message}</li>)}</ul>
            </section>
          )}
          {Object.keys(batchItems).length > 0 && (
            <section className="batch-review" aria-label="Batch drafts">
              <h2>Batch drafts</h2>
              <div className="batch-toolbar">
                <span>{publishSelection.length} / {BATCH_LIMIT} selected</span>
                <button className="button button-primary" type="button"
                  disabled={bulkPublishing || !publishSelection.length || !publishSelection.every((item) => item.approved)}
                  onClick={() => void publishSelected(true)}>Publish approved drafts</button>
                <button className="button button-secondary" type="button"
                  disabled={bulkPublishing || !publishSelection.length}
                  onClick={() => void publishSelected(false)}>Approve and publish as-is</button>
              </div>
              <ul>
                {Object.values(batchItems).map(({ id, product, status, error, approved, description }) => (
                  <li key={product.id}>
                    {status === 'ready' && (
                      <input type="checkbox" aria-label={`Select draft for ${product.title}`}
                        checked={publishIds.includes(id)}
                        disabled={bulkPublishing || !description?.trim() || (publishSelection.length >= BATCH_LIMIT && !publishIds.includes(id))}
                        onChange={(event) => {
                          const checked = event.target.checked
                          setPublishIds((current) => checked ? [...current, id] : current.filter((selected) => selected !== id))
                        }} />
                    )}
                    <strong>{product.title}</strong>
                    <span role="status">{error ?? {
                      queued: 'Waiting or generating…', ready: approved ? 'Approved' : 'Ready to review', failed: 'Failed',
                    }[status]}</span>
                    {status === 'ready' && (
                      <button className="button button-secondary" disabled={bulkPublishing} onClick={() => openProduct(product)} type="button">Review draft</button>
                    )}
                    {status === 'failed' && (
                      <button className="button button-secondary" disabled={batchRunning} onClick={() => void generateBatch([product])} type="button">Retry</button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <ProductList
            batchLimit={BATCH_LIMIT}
            batchRunning={batchRunning || bulkPublishing}
            batchProductIds={Object.keys(batchItems)}
            selectedIds={selection.map(({ id }) => id)}
            onToggle={toggleProduct}
            onSelectMore={(items) => setSelection((current) => [
              ...current,
              ...items.filter((item) => !current.some(({ id }) => id === item.id)),
            ].slice(0, BATCH_LIMIT))}
            onClearSelection={() => setSelection([])}
            onGenerateBatch={() => void generateBatch(selection)}
            error={error}
            filter={productFilter}
            loading={loading}
            onFilterChange={handleProductFilterChange}
            onRetry={loadProducts}
            onSelect={openProduct}
            products={products}
          />
          </>
        )}
      </main>

      <footer className="app-footer">
        <span>Designer Stories</span>
        <span>Description publishing is limited to approved copy only.</span>
      </footer>
    </div>
  )
}

export default App
