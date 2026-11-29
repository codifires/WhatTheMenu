import { useState } from 'react'

/**
 * RestaurantHeader — Premium Minimal Restaurant Header for Customer Menu
 *
 * Implements a modern, minimal, warm off-white header card matching the premium
 * restaurant ordering experience with:
 * - Dynamic circular restaurant logo with monogram/cloche fallback (using cafe initial)
 * - Restaurant name with robust long-name truncation
 * - Tagline / short description
 * - Reliable Open/Closed status indicator with fallback hours text
 * - Distinct Table pill badge (only when table identifier is present)
 * - Decorative culinary visual on desktop (only when genuine cafe image exists)
 * - Full responsiveness from 320px mobile screens to desktop
 */
const RestaurantHeader = ({ cafe, tableNumber = '', allItems = [] }) => {
  const [imgError, setImgError] = useState(false)

  if (!cafe) return null

  // Table number presence check
  const hasTable = Boolean(tableNumber && String(tableNumber).trim())
  const cleanTable = hasTable ? String(tableNumber).trim() : ''

  // Opening status determination (defaults to open if not explicitly marked closed)
  const isOpen = cafe.is_open !== false
  const hoursText = cafe.opening_hours ? cafe.opening_hours.trim() : ''

  // Tagline or short description fallback
  const taglineText = cafe.tagline || cafe.description || (cafe.address ? cafe.address.split(',')[0] : '')

  // Decorative food image on desktop (only if cafe has banner or items have photos)
  const decorativeImage = cafe.banner_image ||
    (allItems && allItems.find(i => i.image)?.image) ||
    ''

  const cafeInitial = cafe.name ? cafe.name.trim().charAt(0).toUpperCase() : 'W'

  return (
    <header className="wtm-restaurant-header" role="banner">
      <div className="wtm-header-card">
        
        {/* Left: Restaurant Logo */}
        <div className="wtm-logo-wrapper">
          {cafe.logo && !imgError ? (
            <img 
              src={cafe.logo} 
              alt={`${cafe.name} logo`}
              className="wtm-logo-img"
              onError={() => setImgError(true)}
              loading="eager"
            />
          ) : (
            <div className="wtm-logo-fallback" aria-label={cafe.name}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="26" height="22" viewBox="0 0 36 28" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <circle cx="18" cy="5" r="3" fill="#E87536" />
                  <path d="M6 18C6 11.3726 11.3726 6 18 6C24.6274 6 30 11.3726 30 18H6Z" fill="#E87536" />
                  <rect x="4" y="19" width="28" height="2.5" rx="1.25" fill="#E87536" />
                  <path d="M12 24.5C12 23.6716 12.6716 23 13.5 23H22.5C23.3284 23 24 23.6716 24 24.5V25C24 25.5523 23.5523 26 23 26H13C12.4477 26 12 25.5523 12 25V24.5Z" fill="#E87536" />
                </svg>
                <span style={{ fontSize: 9.5, fontWeight: 900, color: '#E87536', marginTop: 1, letterSpacing: 0.5 }}>
                  {cafeInitial}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Center: Restaurant Info */}
        <div className="wtm-info-col">
          <h1 className="wtm-restaurant-name" title={cafe.name}>
            {cafe.name}
          </h1>

          {taglineText && (
            <p className="wtm-restaurant-tagline" title={taglineText}>
              {taglineText}
            </p>
          )}

          {/* Operating Status Line */}
          <div className="wtm-status-row" aria-label={isOpen ? 'Restaurant is open' : 'Restaurant is closed'}>
            <span 
              className={`wtm-status-dot ${isOpen ? 'wtm-status-open' : 'wtm-status-closed'}`}
              aria-hidden="true"
            />
            <span className="wtm-status-label">
              {isOpen ? 'Open' : 'Closed'}
            </span>
            {hoursText ? (
              <>
                <span className="wtm-status-bullet" aria-hidden="true">•</span>
                <span className="wtm-hours-text">{hoursText}</span>
              </>
            ) : (
              <>
                <span className="wtm-status-bullet" aria-hidden="true">•</span>
                <span className="wtm-hours-text">Open for orders</span>
              </>
            )}
          </div>
        </div>

        {/* Right: Table Badge on Mobile */}
        {hasTable && (
          <div className="wtm-table-badge wtm-table-badge-mobile" aria-label={`Table ${cleanTable}`}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 8h18" />
              <path d="M4 8v10" />
              <path d="M20 8v10" />
              <path d="M8 8v4" />
              <path d="M16 8v4" />
              <path d="M3 8a2 2 0 012-2h14a2 2 0 012 2" />
            </svg>
            <span>Table {cleanTable}</span>
          </div>
        )}

        {/* Desktop Table Badge (when no decorative image) */}
        {hasTable && !decorativeImage && (
          <div className="wtm-table-badge wtm-table-badge-desktop-inline" aria-label={`Table ${cleanTable}`}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 8h18" />
              <path d="M4 8v10" />
              <path d="M20 8v10" />
              <path d="M8 8v4" />
              <path d="M16 8v4" />
              <path d="M3 8a2 2 0 012-2h14a2 2 0 012 2" />
            </svg>
            <span>Table {cleanTable}</span>
          </div>
        )}

        {/* Right: Decorative Visual & Desktop Table Badge */}
        {decorativeImage && (
          <div className="wtm-visual-col" aria-hidden="true">
            <div 
              className="wtm-decorative-image"
              style={{ backgroundImage: `url(${decorativeImage})` }}
            />
            <div className="wtm-visual-overlay" />

            {hasTable && (
              <div className="wtm-table-badge wtm-table-badge-desktop" aria-label={`Table ${cleanTable}`}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 8h18" />
                  <path d="M4 8v10" />
                  <path d="M20 8v10" />
                  <path d="M8 8v4" />
                  <path d="M16 8v4" />
                  <path d="M3 8a2 2 0 012-2h14a2 2 0 012 2" />
                </svg>
                <span>Table {cleanTable}</span>
              </div>
            )}
          </div>
        )}

      </div>

      {/* Scoped CSS for Header Architecture & Responsiveness */}
      <style>{`
        .wtm-restaurant-header {
          padding: 16px 16px 10px;
          box-sizing: border-box;
          width: 100%;
        }

        .wtm-header-card {
          position: relative;
          background: #FFFFFF;
          border: 1px solid #ECE7E0;
          border-radius: 20px;
          box-shadow: 0 2px 12px rgba(28, 25, 23, 0.03);
          padding: 14px 16px;
          display: flex;
          align-items: center;
          gap: 12px;
          overflow: hidden;
          box-sizing: border-box;
          width: 100%;
          min-height: 84px;
        }

        /* ── Logo ── */
        .wtm-logo-wrapper {
          flex-shrink: 0;
          width: 54px;
          height: 54px;
          border-radius: 50%;
          background: #1C1917;
          display: flex;
          align-items: center;
          justify-content: center;
          overflow: hidden;
          position: relative;
          z-index: 2;
        }

        .wtm-logo-img {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }

        .wtm-logo-fallback {
          width: 100%;
          height: 100%;
          background: #1C1917;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
        }

        /* ── Info Column ── */
        .wtm-info-col {
          flex: 1;
          min-width: 0;
          display: flex;
          flex-direction: column;
          justify-content: center;
          position: relative;
          z-index: 2;
        }

        .wtm-restaurant-name {
          margin: 0;
          font-family: 'Inter', system-ui, -apple-system, sans-serif;
          font-size: 17px;
          font-weight: 800;
          color: #1C1917;
          letter-spacing: -0.3px;
          line-height: 1.25;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .wtm-restaurant-tagline {
          margin: 3px 0 0;
          font-family: 'Inter', system-ui, -apple-system, sans-serif;
          font-size: 12.5px;
          font-weight: 500;
          color: #6B7280;
          line-height: 1.35;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .wtm-status-row {
          margin-top: 5px;
          display: flex;
          align-items: center;
          gap: 5px;
          font-family: 'Inter', system-ui, -apple-system, sans-serif;
          font-size: 11.5px;
          line-height: 1;
          color: #57534E;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .wtm-status-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          flex-shrink: 0;
        }

        .wtm-status-open {
          background: #16A34A;
          box-shadow: 0 0 0 2px rgba(22, 163, 74, 0.2);
        }

        .wtm-status-closed {
          background: #EF4444;
          box-shadow: 0 0 0 2px rgba(239, 68, 68, 0.2);
        }

        .wtm-status-label {
          font-weight: 700;
          color: #1C1917;
        }

        .wtm-status-bullet {
          color: #A8A29E;
          font-size: 10px;
        }

        .wtm-hours-text {
          color: #78716C;
          font-weight: 500;
        }

        /* ── Table Badge ── */
        .wtm-table-badge {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          background: #FFFFFF;
          border: 1px solid #ECE7E0;
          border-radius: 10px;
          padding: 5px 10px;
          font-family: 'Inter', system-ui, -apple-system, sans-serif;
          font-size: 11.5px;
          font-weight: 700;
          color: #1C1917;
          box-shadow: 0 1px 4px rgba(0, 0, 0, 0.04);
          flex-shrink: 0;
          user-select: none;
          z-index: 2;
        }

        .wtm-table-badge svg {
          color: #E87536;
          flex-shrink: 0;
        }

        .wtm-table-badge-mobile {
          display: inline-flex;
        }
        .wtm-table-badge-desktop {
          display: none;
        }
        .wtm-table-badge-desktop-inline {
          display: none;
        }

        .wtm-visual-col {
          display: none;
        }

        /* ── Desktop & Tablet Media Query (min-width: 640px) ── */
        @media (min-width: 640px) {
          .wtm-restaurant-header {
            padding: 20px 20px 12px;
          }

          .wtm-header-card {
            border-radius: 24px;
            padding: 18px 24px;
            gap: 18px;
            min-height: 116px;
          }

          .wtm-logo-wrapper {
            width: 72px;
            height: 72px;
          }

          .wtm-restaurant-name {
            font-size: 22px;
          }

          .wtm-restaurant-tagline {
            font-size: 14px;
            margin-top: 4px;
          }

          .wtm-status-row {
            margin-top: 8px;
            font-size: 13px;
          }

          .wtm-table-badge-mobile {
            display: none;
          }

          .wtm-table-badge-desktop-inline {
            display: inline-flex;
            margin-left: auto;
          }

          .wtm-visual-col {
            display: block;
            position: absolute;
            top: 0;
            right: 0;
            bottom: 0;
            width: 230px;
            pointer-events: none;
            overflow: hidden;
            z-index: 1;
            border-top-right-radius: 24px;
            border-bottom-right-radius: 24px;
          }

          .wtm-decorative-image {
            position: absolute;
            top: 0;
            right: 0;
            bottom: 0;
            left: 0;
            background-size: cover;
            background-position: center right;
            background-repeat: no-repeat;
            border-top-right-radius: 24px;
            border-bottom-right-radius: 24px;
          }

          .wtm-visual-overlay {
            position: absolute;
            top: 0;
            right: 0;
            bottom: 0;
            left: 0;
            background: linear-gradient(to right, #FFFFFF 0%, rgba(255, 255, 255, 0.4) 35%, transparent 80%);
            border-top-right-radius: 24px;
            border-bottom-right-radius: 24px;
          }

          .wtm-table-badge-desktop {
            display: inline-flex;
            position: absolute;
            right: 18px;
            bottom: 16px;
            z-index: 3;
            pointer-events: auto;
            border-radius: 12px;
            padding: 6px 13px;
            font-size: 12.5px;
            background: rgba(255, 255, 255, 0.95);
            backdrop-filter: blur(8px);
            border: 1px solid rgba(231, 229, 228, 0.95);
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
          }
        }
      `}</style>
    </header>
  )
}

export default RestaurantHeader
