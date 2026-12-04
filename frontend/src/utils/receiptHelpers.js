import { jsPDF } from 'jspdf'

/**
 * Computes normalized display fields and totals for digital/printed receipts.
 */
export const computeReceiptTotals = (order = {}, cafe = {}) => {
  const items = Array.isArray(order.items) ? order.items : []
  const itemsSubtotal = items.reduce(
    (sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 1),
    0
  )
  const grandTotal = Number(order.total_amount ?? itemsSubtotal)
  const rawTaxDiff = Math.round((grandTotal - itemsSubtotal) * 100) / 100
  const taxAmount = Number(
    order.tax_amount !== undefined ? order.tax_amount : rawTaxDiff > 0.01 ? rawTaxDiff : 0
  )
  const subtotal = Number(order.subtotal ?? (taxAmount > 0 ? itemsSubtotal : grandTotal))
  const taxPercentage = Number(
    cafe?.tax_percentage || (subtotal > 0 && taxAmount > 0 ? Math.round((taxAmount / subtotal) * 1000) / 10 : 0)
  )

  const paymentStatus = String(order.payment_status || 'pending').toLowerCase()
  const isPaid = paymentStatus === 'received' || paymentStatus === 'completed' || paymentStatus === 'paid'
  const methodRaw = String(order.payment_method || 'cash').toUpperCase()
  const paymentMethodLabel = methodRaw === 'RAZORPAY' ? 'Online (Razorpay)' : methodRaw === 'UPI' ? 'UPI' : 'Cash / Counter'

  const tokenValue = order.token_number || order.daily_order_token || (order.order_number ? String(order.order_number).slice(-3) : 'N/A')
  const tableLabel = order.table_number ? `Table ${order.table_number}` : 'Takeaway'
  const createdAt = new Date(order.created_at || Date.now())
  const formattedDate = createdAt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  const formattedTime = createdAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })

  const cafeName = cafe?.name || cafe?.cafe_name || 'WhatTheMenu Café'
  const cafeInitials = cafeName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w[0].toUpperCase())
    .join('') || 'WT'

  const billing = cafe?.billing_settings || {}
  const gstNumber = billing.tax_number || ''
  const thankYouMessage = billing.thank_you_message || 'Thank you for dining with us!'

  return {
    items,
    subtotal,
    taxAmount,
    taxPercentage,
    grandTotal,
    isPaid,
    paymentStatusLabel: isPaid ? 'PAID' : 'PAYMENT DUE',
    paymentMethodLabel,
    tokenValue,
    tableLabel,
    formattedDate,
    formattedTime,
    cafeName,
    cafeInitials,
    gstNumber,
    thankYouMessage
  }
}

/**
 * Generates a modern, styled vector PDF receipt via jsPDF (used as high-reliability fallback).
 */
export const buildModernVectorPDF = (order = {}, cafe = {}) => {
  const data = computeReceiptTotals(order, cafe)
  const pdf = new jsPDF('p', 'mm', 'a4')
  const pageWidth = pdf.internal.pageSize.getWidth()
  const margin = 16
  const contentWidth = pageWidth - margin * 2

  // Warm paper background
  pdf.setFillColor(250, 248, 245)
  pdf.rect(0, 0, pageWidth, 297, 'F')

  // Outer receipt card container
  pdf.setFillColor(255, 255, 255)
  pdf.setDrawColor(231, 229, 228)
  pdf.roundedRect(margin, 14, contentWidth, 266, 5, 5, 'FD')

  // Top dark espresso header block + orange accent stripe
  pdf.setFillColor(28, 25, 23)
  pdf.roundedRect(margin, 14, contentWidth, 38, 5, 5, 'F')
  pdf.rect(margin, 44, contentWidth, 8, 'F')

  pdf.setFillColor(232, 117, 54)
  pdf.rect(margin, 52, contentWidth, 2.2, 'F')

  // Monogram badge
  pdf.setFillColor(232, 117, 54)
  pdf.roundedRect(margin + 10, 23, 14, 14, 3, 3, 'F')
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(12)
  pdf.setTextColor(255, 255, 255)
  pdf.text(data.cafeInitials, margin + 17, 32, { align: 'center' })

  // Cafe info in header
  pdf.setFontSize(16)
  pdf.setTextColor(255, 255, 255)
  pdf.text(String(data.cafeName).slice(0, 32), margin + 29, 28.5)

  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8.5)
  pdf.setTextColor(214, 211, 209)
  const subParts = []
  if (cafe?.address) subParts.push(String(cafe.address))
  if (cafe?.phone) subParts.push(`Ph: ${cafe.phone}`)
  if (subParts.length > 0) {
    pdf.text(subParts.join(' • ').slice(0, 68), margin + 29, 34.5)
  }
  if (data.gstNumber) {
    pdf.text(`GSTIN: ${data.gstNumber}`, margin + 29, 40)
  }

  // Token & Paid badges on header right
  pdf.setFillColor(255, 255, 255)
  pdf.roundedRect(pageWidth - margin - 34, 22, 24, 15, 3, 3, 'F')
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(7)
  pdf.setTextColor(120, 113, 108)
  pdf.text('TOKEN', pageWidth - margin - 22, 27, { align: 'center' })
  pdf.setFontSize(12)
  pdf.setTextColor(232, 117, 54)
  pdf.text(`#${data.tokenValue}`, pageWidth - margin - 22, 34, { align: 'center' })

  let y = 64

  // Metadata card
  pdf.setFillColor(245, 245, 244)
  pdf.setDrawColor(231, 229, 228)
  pdf.roundedRect(margin + 8, y, contentWidth - 16, 26, 3, 3, 'FD')

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(7.5)
  pdf.setTextColor(120, 113, 108)
  pdf.text('ORDER NUMBER', margin + 13, y + 7)
  pdf.text('DATE & TIME', margin + 74, y + 7)
  pdf.text('DINING / TABLE', margin + 126, y + 7)

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(9.5)
  pdf.setTextColor(28, 25, 23)
  pdf.text(String(order.order_number || 'N/A').slice(0, 24), margin + 13, y + 12.5)
  pdf.text(`${data.formattedDate}, ${data.formattedTime}`, margin + 74, y + 12.5)
  pdf.text(data.tableLabel, margin + 126, y + 12.5)

  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8.5)
  pdf.setTextColor(87, 83, 78)
  pdf.text(`Guest: ${order.customer_name || 'Guest'}`, margin + 13, y + 20.5)
  pdf.text(`Payment: ${data.paymentMethodLabel}`, margin + 74, y + 20.5)

  // Status badge pill inside meta card
  if (data.isPaid) {
    pdf.setFillColor(220, 252, 231)
    pdf.setTextColor(22, 101, 52)
  } else {
    pdf.setFillColor(254, 243, 199)
    pdf.setTextColor(146, 64, 14)
  }
  pdf.roundedRect(margin + 126, y + 16, 28, 6.5, 2, 2, 'F')
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(7.5)
  pdf.text(data.paymentStatusLabel, margin + 140, y + 20.3, { align: 'center' })

  y += 35

  // Items header row
  pdf.setFillColor(28, 25, 23)
  pdf.roundedRect(margin + 8, y, contentWidth - 16, 8.5, 2, 2, 'F')
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(8)
  pdf.setTextColor(255, 255, 255)
  pdf.text('ITEM', margin + 12, y + 5.7)
  pdf.text('QTY', pageWidth - margin - 52, y + 5.7, { align: 'right' })
  pdf.text('RATE', pageWidth - margin - 32, y + 5.7, { align: 'right' })
  pdf.text('AMOUNT', pageWidth - margin - 12, y + 5.7, { align: 'right' })
  y += 14

  data.items.forEach((item, idx) => {
    if (y > 235) {
      pdf.addPage()
      y = 24
    }
    const qty = Number(item.quantity || 1)
    const unitPrice = Number(item.price || 0)
    const lineTotal = (qty * unitPrice).toFixed(2)
    const nameLines = pdf.splitTextToSize(String(item.name || item.menu_item?.name || 'Item'), contentWidth - 82)

    if (idx % 2 === 1) {
      pdf.setFillColor(250, 250, 249)
      pdf.rect(margin + 8, y - 4.5, contentWidth - 16, Math.max(8, nameLines.length * 5) + 1.5, 'F')
    }

    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(9.5)
    pdf.setTextColor(28, 25, 23)
    pdf.text(nameLines, margin + 12, y)

    pdf.setFont('helvetica', 'normal')
    pdf.setTextColor(87, 83, 78)
    pdf.text(`${qty}x`, pageWidth - margin - 52, y, { align: 'right' })
    pdf.text(`Rs.${unitPrice.toFixed(2)}`, pageWidth - margin - 32, y, { align: 'right' })

    pdf.setFont('helvetica', 'bold')
    pdf.setTextColor(28, 25, 23)
    pdf.text(`Rs.${lineTotal}`, pageWidth - margin - 12, y, { align: 'right' })

    y += Math.max(8.5, nameLines.length * 5 + 3)
  })

  y += 4
  pdf.setDrawColor(231, 229, 228)
  pdf.line(margin + 8, y, pageWidth - margin - 8, y)
  y += 8

  // Totals box on right
  const boxWidth = 76
  const boxX = pageWidth - margin - 8 - boxWidth
  const boxHeight = data.taxAmount > 0 ? 31 : 24
  pdf.setFillColor(250, 248, 245)
  pdf.setDrawColor(231, 229, 228)
  pdf.roundedRect(boxX, y, boxWidth, boxHeight, 3, 3, 'FD')

  let ty = y + 7
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9)
  pdf.setTextColor(87, 83, 78)
  pdf.text('Subtotal', boxX + 5, ty)
  pdf.text(`Rs. ${data.subtotal.toFixed(2)}`, boxX + boxWidth - 5, ty, { align: 'right' })

  if (data.taxAmount > 0) {
    ty += 6.5
    pdf.text(`Tax${data.taxPercentage ? ` (${data.taxPercentage}%)` : ''}`, boxX + 5, ty)
    pdf.text(`Rs. ${data.taxAmount.toFixed(2)}`, boxX + boxWidth - 5, ty, { align: 'right' })
  }

  ty += 7.5
  pdf.setDrawColor(214, 211, 209)
  pdf.line(boxX + 5, ty - 4.5, boxX + boxWidth - 5, ty - 4.5)

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(11.5)
  pdf.setTextColor(232, 117, 54)
  pdf.text('Total', boxX + 5, ty + 1)
  pdf.text(`Rs. ${data.grandTotal.toFixed(2)}`, boxX + boxWidth - 5, ty + 1, { align: 'right' })

  // Footer
  const footerY = Math.max(ty + 20, 258)
  pdf.setDrawColor(231, 229, 228)
  pdf.line(margin + 8, footerY - 6, pageWidth - margin - 8, footerY - 6)
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(10)
  pdf.setTextColor(28, 25, 23)
  pdf.text(String(data.thankYouMessage).slice(0, 64), pageWidth / 2, footerY, { align: 'center' })

  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8)
  pdf.setTextColor(120, 113, 108)
  pdf.text('Digital Receipt • Powered by WhatTheMenu', pageWidth / 2, footerY + 5.5, { align: 'center' })

  return pdf
}

/**
 * Generates and downloads a branded A4 Subscription Plan Invoice PDF using jsPDF.
 */
export const downloadSubscriptionInvoicePDF = (invoice = {}, cafe = {}) => {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const pageWidth = pdf.internal.pageSize.getWidth()
  const margin = 14
  const contentWidth = pageWidth - margin * 2

  const platformName = invoice.platform?.platform_name || 'WhatTheMenu SaaS'
  const platformEmail = invoice.platform?.contact_email || 'support@whatthemenu.com'
  const invoiceNo = invoice.invoice_number || `WTM-INV-${String(invoice.id || '').slice(-8).toUpperCase()}`
  const issuedDate = invoice.issued_at
    ? new Date(invoice.issued_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  const startStr = invoice.start_date
    ? new Date(invoice.start_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : 'N/A'
  const endStr = invoice.end_date
    ? new Date(invoice.end_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : 'N/A'

  const planRaw = invoice.plan_name || 'pro'
  const planTitle = planRaw === 'pro_plus' ? 'Pro Plus Ultra Plan' : planRaw === 'pro' ? 'Pro Standard Plan' : 'Starter Plan'
  const cycleLabel = invoice.billing_cycle === 'yearly' ? 'Annual (Yearly)' : 'Monthly'
  const totalAmount = Number(invoice.amount ?? 0)
  const taxRate = Number(invoice.tax_rate ?? 0)
  const baseAmount = taxRate > 0 && totalAmount > 0
    ? Math.round((totalAmount / (1 + taxRate / 100)) * 100) / 100
    : totalAmount
  const taxAmount = Math.max(0, Math.round((totalAmount - baseAmount) * 100) / 100)

  const isAdminAuth = invoice.payment_provider === 'admin_authorized'
  const statusLabel = isAdminAuth ? 'ADMIN AUTHORIZED' : String(invoice.status || 'PAID').toUpperCase()

  // Background & card
  pdf.setFillColor(248, 250, 252)
  pdf.rect(0, 0, pageWidth, 297, 'F')

  pdf.setFillColor(255, 255, 255)
  pdf.setDrawColor(226, 232, 240)
  pdf.roundedRect(margin, margin, contentWidth, 269, 4, 4, 'FD')

  // Top Indigo Header Banner
  pdf.setFillColor(79, 70, 229)
  pdf.roundedRect(margin, margin, contentWidth, 34, 4, 4, 'F')
  pdf.rect(margin, margin + 20, contentWidth, 14, 'F')

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(17)
  pdf.setTextColor(255, 255, 255)
  pdf.text(String(platformName).slice(0, 36), margin + 10, margin + 15)

  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9.5)
  pdf.setTextColor(224, 231, 255)
  pdf.text(platformEmail, margin + 10, margin + 22)

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(14)
  pdf.setTextColor(255, 255, 255)
  pdf.text('SUBSCRIPTION INVOICE', pageWidth - margin - 10, margin + 15, { align: 'right' })

  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9.5)
  pdf.text(`#${invoiceNo}`, pageWidth - margin - 10, margin + 22, { align: 'right' })

  let y = margin + 46

  // Billed To & Invoice Metadata
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(8.5)
  pdf.setTextColor(100, 116, 139)
  pdf.text('BILLED TO', margin + 10, y)
  pdf.text('INVOICE DETAILS', pageWidth / 2 + 6, y)

  y += 6
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(12)
  pdf.setTextColor(15, 23, 42)
  pdf.text(String(cafe?.name || 'Cafe Partner').slice(0, 40), margin + 10, y)

  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9.5)
  pdf.setTextColor(71, 85, 105)
  if (cafe?.email) {
    pdf.text(String(cafe.email), margin + 10, y + 6)
  }
  if (cafe?.phone) {
    pdf.text(`Phone: ${cafe.phone}`, margin + 10, y + 12)
  }
  if (cafe?.address) {
    const addrLines = pdf.splitTextToSize(String(cafe.address), 75).slice(0, 2)
    pdf.text(addrLines, margin + 10, y + 18)
  }

  // Right column details
  pdf.text(`Issued Date: ${issuedDate}`, pageWidth / 2 + 6, y)
  pdf.text(`Billing Cycle: ${cycleLabel}`, pageWidth / 2 + 6, y + 6)
  pdf.text(`Method: ${String(invoice.payment_method || invoice.payment_provider || 'razorpay').toUpperCase()}`, pageWidth / 2 + 6, y + 12)
  if (invoice.razorpay_payment_id) {
    pdf.text(`Payment ID: ${invoice.razorpay_payment_id}`, pageWidth / 2 + 6, y + 18)
  }

  // Status badge
  y += 30
  pdf.setFillColor(isAdminAuth ? 238 : 220, isAdminAuth ? 242 : 252, isAdminAuth ? 255 : 231)
  pdf.roundedRect(margin + 10, y, 48, 8, 2, 2, 'F')
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(8.5)
  pdf.setTextColor(isAdminAuth ? 67 : 21, isAdminAuth ? 56 : 128, isAdminAuth ? 202 : 61)
  pdf.text(statusLabel, margin + 34, y + 5.5, { align: 'center' })

  y += 16

  // Table header
  pdf.setFillColor(241, 245, 249)
  pdf.rect(margin + 10, y, contentWidth - 20, 9, 'F')
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(8.5)
  pdf.setTextColor(71, 85, 105)
  pdf.text('PLAN DESCRIPTION', margin + 14, y + 6)
  pdf.text('COVERAGE PERIOD', margin + 92, y + 6)
  pdf.text('AMOUNT', pageWidth - margin - 14, y + 6, { align: 'right' })

  y += 16
  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(10.5)
  pdf.setTextColor(15, 23, 42)
  pdf.text(`${planTitle} (${cycleLabel})`, margin + 14, y)

  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(9.5)
  pdf.setTextColor(71, 85, 105)
  pdf.text(`${startStr} to ${endStr}`, margin + 92, y)

  pdf.setFont('helvetica', 'bold')
  pdf.setTextColor(15, 23, 42)
  pdf.text(`Rs. ${totalAmount.toFixed(2)}`, pageWidth - margin - 14, y, { align: 'right' })

  y += 12
  pdf.setDrawColor(226, 232, 240)
  pdf.line(margin + 10, y, pageWidth - margin - 10, y)
  y += 10

  // Totals Box (Tax-inclusive breakdown when taxRate > 0)
  const boxW = 84
  const boxX = pageWidth - margin - 10 - boxW
  const showTaxRow = taxRate > 0 && totalAmount > 0
  const boxH = showTaxRow ? 34 : 20
  pdf.setFillColor(248, 250, 252)
  pdf.setDrawColor(226, 232, 240)
  pdf.roundedRect(boxX, y, boxW, boxH, 3, 3, 'FD')

  let ty = y + 7
  if (showTaxRow) {
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.setTextColor(71, 85, 105)
    pdf.text('Taxable Value', boxX + 5, ty)
    pdf.text(`Rs. ${baseAmount.toFixed(2)}`, boxX + boxW - 5, ty, { align: 'right' })
    ty += 7
    pdf.text(`GST (${taxRate}% Incl.)`, boxX + 5, ty)
    pdf.text(`Rs. ${taxAmount.toFixed(2)}`, boxX + boxW - 5, ty, { align: 'right' })
    ty += 8
    pdf.line(boxX + 5, ty - 4.5, boxX + boxW - 5, ty - 4.5)
  }

  pdf.setFont('helvetica', 'bold')
  pdf.setFontSize(11)
  pdf.setTextColor(79, 70, 229)
  pdf.text('Total Paid', boxX + 5, ty + 1)
  pdf.text(`Rs. ${totalAmount.toFixed(2)}`, boxX + boxW - 5, ty + 1, { align: 'right' })

  // Footer note
  const footerY = 262
  pdf.setDrawColor(226, 232, 240)
  pdf.line(margin + 10, footerY - 6, pageWidth - margin - 10, footerY - 6)
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8.5)
  pdf.setTextColor(100, 116, 139)
  pdf.text('This is a computer-generated subscription billing invoice. No signature required.', pageWidth / 2, footerY, { align: 'center' })

  pdf.save(`${invoiceNo}.pdf`)
  return pdf
}
