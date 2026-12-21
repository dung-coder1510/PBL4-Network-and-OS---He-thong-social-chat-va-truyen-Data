import { useEffect, useState } from 'react'
import { Feedback, Freshness, Pager, RefreshButton } from '../AdminUi.jsx'
import { number, queryString } from '../format.js'
import { useAdminQuery, useElapsed } from '../useAdminQuery.js'
import TransferFullDetail from './TransferFullDetail.jsx'
import TransfersView from './TransfersView.jsx'

export default function MonitoringPanel({
  token,
  active = true,
  initialFilter = 'all',
  initialFailure,
  onFailure,
  onUser,
}) {
  const [revision, setRevision] = useState(0)
  const [detailId, setDetailId] = useState(null)
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState({
    fileSearch: '', fileStatus: initialFilter, fileRoute: 'all',
    window: initialFailure?.windowKey ?? '24h', fileFailureCode: initialFailure?.code,
  })
  const [pages, setPages] = useState([null])
  function updateFilter(patch) {
    setPages([null])
    setFilters(current => ({ ...current, ...patch }))
  }
  useEffect(() => {
    if (search.trim() === filters.fileSearch) return
    const timer = setTimeout(() => updateFilter({ fileSearch: search.trim() }), 320)
    return () => clearTimeout(timer)
  }, [search, filters.fileSearch])

  const query = queryString({ ...filters, beforeFileId: pages.at(-1) })
  const resource = useAdminQuery('/admin/monitoring?' + query, {
    token,
    active,
    revision,
    interval: 5000,
    onFailure,
  })
  const age = useElapsed(resource.receivedAt, active)

  const data = resource.data
  const metrics = data?.metrics
  const summary = data?.summary
  const detailFile = detailId && data?.files ? data.files.find(file => file.id === detailId) : null
  // A live transfer may finish and drop out of the current filter during a refresh.
  if (detailId && data && !detailFile) setDetailId(null)

  function refresh() {
    setRevision(value => value + 1)
  }

  if (detailFile) {
    return (
      <>
        <Feedback resource={resource} onRetry={refresh} />
        <TransferFullDetail
          file={detailFile}
          events={metrics?.fileEvents || []}
          token={token}
          age={age}
          onRefresh={refresh}
          onBack={() => setDetailId(null)}
          onUser={onUser}
          onChanged={refresh}
        />
      </>
    )
  }

  return (
    <>
      <div className="aw-card">
        <header className="aw-section-heading">
          <div>
            <h2>Truyền tệp</h2>
          </div>
          <div className="aw-heading-actions">
            {summary && (
              <span className="aw-caption">
                Relay: <strong>{number(summary.activeRelays)} / {number(summary.maxLiveRelays)}</strong>
              </span>
            )}
            <Freshness seconds={age} />
            <RefreshButton onClick={refresh} />
          </div>
        </header>

        <Feedback resource={resource} onRetry={refresh} />

        {data && (
          <TransfersView
            files={data.files}
            events={metrics?.fileEvents || []}
            search={search}
            onSearch={setSearch}
            filters={filters}
            onFilter={updateFilter}
            filteredOnServer={data.fileFiltersApplied && (!filters.fileFailureCode || data.fileFailureCode === filters.fileFailureCode)}
            generatedAt={metrics?.generatedAt}
            paged={pages.length > 1 || Boolean(data.nextFileId)}
            onReset={() => {
              setSearch('')
              updateFilter({ fileSearch: '', fileStatus: 'all', fileRoute: 'all', fileFailureCode: null, window: '24h' })
            }}
            onUser={onUser}
            onOpenDetail={setDetailId}
          />
        )}
        {(pages.length > 1 || data?.nextFileId) && (
          <Pager page={pages.length} loading={resource.loading} hasNext={Boolean(data?.nextFileId)}
            onPrevious={() => setPages(current => current.slice(0, -1))}
            onNext={() => setPages(current => [...current, data.nextFileId])} />
        )}
      </div>
    </>
  )
}
