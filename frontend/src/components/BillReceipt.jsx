import React, { forwardRef, useState } from 'react'
import { computeReceiptTotals } from '../utils/receiptHelpers'

const BillReceipt = forwardRef(({ order, cafe, compact = false }, ref) => {
  const [logoError, setLogoError] = useState(false)

  if (!order) return null

  const data = computeReceiptTotals(order, cafe || {})
  const showLogo = Boolean(cafe?.logo && !logoError)

  return (
    <div
      ref={ref}
      style={{
        width: compact ? '100%' : '720px',
        maxWidth: '100%',
        margin: '0 auto',
        background: '#faf8f5',
        padding: compact ? '12px' : '24px',
        boxSizing: 'border-box',
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        color: '#1c1917'
      }}
    >
      <div
        style={{
          background: '#ffffff',
          borderRadius: '18px',
          border: '1px solid #e7e5e4',
          overflow: 'hidden',
          boxShadow: '0 8px 28px rgba(28, 25, 23, 0.06)'
        }}
      >
        {/* ── Header Banner ── */}
        <div
          style={{
            background: '#1c1917',
            color: '#ffffff',
            padding: compact ? '18px 16px' : '24px 28px',
            borderBottom: '4px solid #e87536',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '14px',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0, flex: '1 1 220px' }}>
            {showLogo ? (
              <img
                src={cafe.logo}
                alt={data.cafeName}
                onError={() => setLogoError(true)}
                style={{
                  width: compact ? '46px' : '54px',
                  height: compact ? '46px' : '54px',
                  borderRadius: '12px',
                  objectFit: 'cover',
                  border: '2px solid rgba(232, 117, 54, 0.6)',
                  background: '#ffffff',
                  flexShrink: 0
                }}
              />
            ) : (
              <div
                style={{
                  width: compact ? '46px' : '54px',
                  height: compact ? '46px' : '54px',
                  borderRadius: '12px',
                  background: '#e87536',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 900,
                  fontSize: compact ? '17px' : '20px',
                  letterSpacing: '0.5px',
                  flexShrink: 0
                }}
              >
                {data.cafeInitials}
              </div>
            )}

            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: compact ? '17px' : '21px',
                  fontWeight: 800,
                  letterSpacing: '-0.3px',
                  lineHeight: 1.2,
                  wordBreak: 'break-word'
                }}
              >
                {data.cafeName}
              </div>
              {(cafe?.address || cafe?.phone) && (
                <div style={{ fontSize: '12px', color: '#d6d3d1', marginTop: '4px', lineHeight: 1.4 }}>
                  {[cafe?.address, cafe?.phone ? `Ph: ${cafe.phone}` : null].filter(Boolean).join(' • ')}
                </div>
              )}
              {data.gstNumber && (
                <div style={{ fontSize: '11px', color: '#a8a29e', marginTop: '2px', fontWeight: 600 }}>
                  GSTIN: {data.gstNumber}
                </div>
              )}
            </div>
          </div>

          {/* Token Box */}
          <div
            style={{
              background: '#ffffff',
              color: '#1c1917',
              borderRadius: '12px',
              padding: compact ? '8px 14px' : '10px 18px',
              textAlign: 'center',
              minWidth: '82px',
              flexShrink: 0
            }}
          >
            <div style={{ fontSize: '10px', fontWeight: 800, color: '#78716c', letterSpacing: '0.8px' }}>
              TOKEN
            </div>
            <div
              style={{
                fontSize: compact ? '20px' : '24px',
                fontWeight: 900,
                color: '#e87536',
                lineHeight: 1.1,
                fontVariantNumeric: 'tabular-nums'
              }}
            >
              #{data.tokenValue}
            </div>
          </div>
        </div>

        {/* ── Body ── */}
        <div style={{ padding: compact ? '16px' : '24px 28px' }}>
          {/* Metadata Grid */}
          <div
            style={{
              background: '#faf8f5',
              border: '1px solid #e7e5e4',
              borderRadius: '12px',
              padding: compact ? '12px 14px' : '14px 18px',
              display: 'grid',
              gridTemplateColumns: compact ? '1fr 1fr' : 'repeat(3, 1fr)',
              gap: '12px 16px',
              marginBottom: '20px'
            }}
          >
            <div>
              <div style={{ fontSize: '10px', fontWeight: 800, color: '#78716c', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                Order Number
              </div>
              <div style={{ fontSize: compact ? '10.5px' : '12px', fontWeight: 700, color: '#1c1917', marginTop: '2px', wordBreak: 'break-word', letterSpacing: compact ? '-0.2px' : '0' }}>
                {order.order_number || 'N/A'}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '10px', fontWeight: 800, color: '#78716c', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                Date &amp; Time
              </div>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#1c1917', marginTop: '2px' }}>
                {data.formattedDate} • {data.formattedTime}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '10px', fontWeight: 800, color: '#78716c', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                Dining / Table
              </div>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#1c1917', marginTop: '2px' }}>
                {data.tableLabel}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '10px', fontWeight: 800, color: '#78716c', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                Guest Name
              </div>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#1c1917', marginTop: '2px' }}>
                {order.customer_name || 'Guest'}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '10px', fontWeight: 800, color: '#78716c', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                Payment Method
              </div>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#1c1917', marginTop: '2px' }}>
                {data.paymentMethodLabel}
              </div>
            </div>

            <div>
              <div style={{ fontSize: '10px', fontWeight: 800, color: '#78716c', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                Status
              </div>
              <div style={{ marginTop: '3px' }}>
                <span
                  style={{
                    display: 'inline-block',
                    padding: '2px 10px',
                    borderRadius: '999px',
                    fontSize: '10.5px',
                    fontWeight: 800,
                    letterSpacing: '0.4px',
                    background: data.isPaid ? '#dcfce7' : '#fef3c7',
                    color: data.isPaid ? '#166534' : '#92400e',
                    border: `1px solid ${data.isPaid ? '#86efac' : '#fcd34d'}`
                  }}
                >
                  {data.isPaid ? '✓ PAID' : 'PAYMENT DUE'}
                </span>
              </div>
            </div>
          </div>

          {/* Items Table */}
          <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '18px' }}>
            <thead>
              <tr style={{ background: '#1c1917', color: '#ffffff' }}>
                <th style={{ textAlign: 'left', padding: '10px 12px', fontSize: '11px', fontWeight: 800, letterSpacing: '0.6px', borderTopLeftRadius: '8px', borderBottomLeftRadius: '8px' }}>
                  ITEM
                </th>
                <th style={{ textAlign: 'center', padding: '10px 8px', fontSize: '11px', fontWeight: 800, letterSpacing: '0.6px' }}>
                  QTY
                </th>
                {!compact && (
                  <th style={{ textAlign: 'right', padding: '10px 8px', fontSize: '11px', fontWeight: 800, letterSpacing: '0.6px' }}>
                    RATE
                  </th>
                )}
                <th style={{ textAlign: 'right', padding: '10px 12px', fontSize: '11px', fontWeight: 800, letterSpacing: '0.6px', borderTopRightRadius: '8px', borderBottomRightRadius: '8px' }}>
                  AMOUNT
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item, idx) => {
                const qty = Number(item.quantity || 1)
                const price = Number(item.price || 0)
                const lineTotal = (qty * price).toFixed(2)
                return (
                  <tr
                    key={idx}
                    style={{
                      background: idx % 2 === 1 ? '#fafaf9' : '#ffffff',
                      borderBottom: '1px solid #f5f5f4'
                    }}
                  >
                    <td style={{ padding: '11px 12px', fontSize: '13px', fontWeight: 600, color: '#1c1917' }}>
                      <div>{item.name || item.menu_item?.name || 'Item'}</div>
                      {item.notes && (
                        <div style={{ fontSize: '11px', color: '#78716c', marginTop: '2px' }}>
                          Note: {item.notes}
                        </div>
                      )}
                    </td>
                    <td style={{ textAlign: 'center', padding: '11px 8px', fontSize: '12.5px', fontWeight: 700, color: '#57534e' }}>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '2px 8px',
                          borderRadius: '6px',
                          background: '#fff7ed',
                          color: '#c2410c',
                          border: '1px solid #fed7aa',
                          fontWeight: 800
                        }}
                      >
                        {qty}×
                      </span>
                    </td>
                    {!compact && (
                      <td style={{ textAlign: 'right', padding: '11px 8px', fontSize: '12.5px', color: '#57534e', fontVariantNumeric: 'tabular-nums' }}>
                        ₹{price.toFixed(2)}
                      </td>
                    )}
                    <td style={{ textAlign: 'right', padding: '11px 12px', fontSize: '13px', fontWeight: 800, color: '#1c1917', fontVariantNumeric: 'tabular-nums' }}>
                      ₹{lineTotal}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          {/* Summary Card */}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <div
              style={{
                width: compact ? '100%' : '260px',
                background: '#faf8f5',
                border: '1px solid #e7e5e4',
                borderRadius: '12px',
                padding: '14px 16px'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', color: '#57534e', marginBottom: '6px' }}>
                <span>Subtotal</span>
                <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>₹{data.subtotal.toFixed(2)}</span>
              </div>

              {data.taxAmount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', color: '#57534e', marginBottom: '8px' }}>
                  <span>Tax{data.taxPercentage ? ` (${data.taxPercentage}%)` : ''}</span>
                  <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>₹{data.taxAmount.toFixed(2)}</span>
                </div>
              )}

              <div
                style={{
                  borderTop: '1.5px dashed #d6d3d1',
                  paddingTop: '10px',
                  marginTop: '4px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <span style={{ fontSize: '14px', fontWeight: 800, color: '#1c1917' }}>Total Amount</span>
                <span style={{ fontSize: '18px', fontWeight: 900, color: '#e87536', fontVariantNumeric: 'tabular-nums' }}>
                  ₹{data.grandTotal.toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div
            style={{
              marginTop: '22px',
              paddingTop: '16px',
              borderTop: '1px solid #f5f5f4',
              textAlign: 'center'
            }}
          >
            <div style={{ fontSize: '13px', fontWeight: 700, color: '#1c1917' }}>
              {data.thankYouMessage}
            </div>
            <div style={{ fontSize: '11px', color: '#a8a29e', marginTop: '4px', letterSpacing: '0.3px' }}>
              Digital Receipt • Powered by WhatTheMenu
            </div>
          </div>
        </div>
      </div>
    </div>
  )
})

BillReceipt.displayName = 'BillReceipt'

export default BillReceipt
