import { useCallback, useEffect, useState } from 'react'
import { generateProductDescription, getProducts } from './api/descriptionApi'
import { ApiError } from './api/descriptionApi'
import { getCurrentUser, getUsage, logout } from './api/authApi'
import { LoginPage } from './components/LoginPage'
import { ProductEditor } from './components/ProductEditor'
import { ProductList } from './components/ProductList'
import type { ProductDescriptionDraft, ProductSummary } from './types/product'
import type { AuthUser, UsageStatus } from './types/auth'
import './App.css'

const BATCH_LIMIT = 10

type BatchItem = {
  product: ProductSummary
  status: 'queued' | 'generating' | 'ready' | 'failed'
  draft?: ProductDescriptionDraft
  description?: string
  error?: string
}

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

  function toggleProduct(product: ProductSummary) {
    setSelection((current) => current.some(({ id }) => id === product.id)
      ? current.filter(({ id }) => id !== product.id)
      : current.length < BATCH_LIMIT ? [...current, product] : current)
  }

  async function generateBatch(batch: ProductSummary[]) {
    if (batchRunning || batch.length === 0 || batch.length > BATCH_LIMIT) return
    setBatchRunning(true)
    setSelection((current) => current.filter(({ id }) => !batch.some((product) => product.id === id)))

    function update(item: BatchItem) {
      setBatchItems((current) => ({ ...current, [item.product.id]: item }))
    }

    setBatchItems((current) => ({
      ...current,
      ...Object.fromEntries(batch.map((product) => [product.id, { product, status: 'queued' as const }])),
    }))
    try {
      for (const product of batch) {
        update({ product, status: 'generating' })
        try {
          const draft = await generateProductDescription(product.handle)
          update({ product, status: 'ready', draft, description: draft.generatedDescription })
        } catch (failure) {
          update({
            product,
            status: 'failed',
            error: failure instanceof ApiError && failure.status === 429
              ? 'Monthly generation limit reached.'
              : 'Generation failed.',
          })
        }
      }
    } finally {
      await refreshUsage()
      setBatchRunning(false)
    }
  }

  const refreshUsage = useCallback(async () => {
    try { setUsage(await getUsage()) } catch { setUsage(null) }
  }, [])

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
    if (filter === productFilter) return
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
          <button className="button button-quiet" disabled={batchRunning} onClick={() => void handleLogout()} type="button">Logout</button>
        </div>
      </header>

      <main className="app-main">
        {selectedProduct ? (
          <ProductEditor
            key={selectedProduct.id}
            initialDraft={batchItems[selectedProduct.id]?.draft}
            initialDescription={batchItems[selectedProduct.id]?.description}
            onDraftChange={(draft, description) => {
              const product = selectedProduct
              setBatchItems((current) => current[product.id]?.status === 'ready'
                ? { ...current, [product.id]: { product, status: 'ready', draft, description } }
                : current)
            }}
            onGenerated={() => void refreshUsage()}
            onBack={() => setSelectedProduct(null)}
            onPublished={handlePublished}
            product={selectedProduct}
          />
        ) : (
          <>
          {Object.keys(batchItems).length > 0 && (
            <section className="batch-review" aria-label="Batch drafts">
              <h2>Batch drafts</h2>
              <ul>
                {Object.values(batchItems).map(({ product, status, error }) => (
                  <li key={product.id}>
                    <strong>{product.title}</strong>
                    <span role="status">{error ?? {
                      queued: 'Queued', generating: 'Generating…', ready: 'Ready to review', failed: 'Failed',
                    }[status]}</span>
                    {status === 'ready' && (
                      <button className="button button-secondary" disabled={batchRunning} onClick={() => setSelectedProduct(product)} type="button">Review draft</button>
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
            batchRunning={batchRunning}
            batchProductIds={Object.keys(batchItems)}
            selectedIds={selection.map(({ id }) => id)}
            onToggle={toggleProduct}
            onGenerateBatch={() => void generateBatch(selection)}
            error={error}
            filter={productFilter}
            loading={loading}
            onFilterChange={handleProductFilterChange}
            onRetry={loadProducts}
            onSelect={setSelectedProduct}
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
