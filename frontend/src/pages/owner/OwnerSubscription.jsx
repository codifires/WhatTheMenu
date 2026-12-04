import { useState, useEffect, useRef, useCallback } from 'react'
import { useAuth } from '../../context/AuthContext'
import { ownerAPI, publicAPI, SOCKET_URL } from '../../services/api'
import { downloadSubscriptionInvoicePDF } from '../../utils/receiptHelpers'
import toast from 'react-hot-toast'
import { io } from 'socket.io-client'
import {
  Crown, Zap, Sparkles, Check, CheckCircle2,
  ArrowRight, Clock, AlertTriangle, RefreshCw,
  ShieldCheck, Calendar, IndianRupee, Gift,
  Download, FileText, ExternalLink, XCircle, X
} from 'lucide-react'

const formatPlanLabel = (plan) => {
  if (plan === 'pro_plus') return 'Pro Plus Plan'
  if (plan === 'pro') return 'Pro Plan'
  return 'Free Trial / Starter'
}

const loadRazorpayCheckoutScript = () => {
  return new Promise((resolve) => {
    if (typeof window.Razorpay === 'function') {
      resolve(true)
      return
    }
    const existing = document.querySelector('script[src*="checkout.razorpay.com"]')
    if (existing) {
      existing.addEventListener('load', () => resolve(typeof window.Razorpay === 'function'))
      existing.addEventListener('error', () => resolve(false))
      return
    }
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    script.onload = () => resolve(typeof window.Razorpay === 'function')
    script.onerror = () => resolve(false)
    document.body.appendChild(script)
  })
}

const OwnerSubscription = () => {
  const { user, refreshUser } = useAuth()
  const [loading, setLoading] = useState(false)
  const [paymentIncomplete, setPaymentIncomplete] = useState(false)
  const [lastAttemptedPlan, setLastAttemptedPlan] = useState('pro_plus')
  const [lastAttemptedCycle, setLastAttemptedCycle] = useState('monthly')

  const [trialDays, setTrialDays] = useState(14)
  const [starterPrice, setStarterPrice] = useState(199)
  const [proPrice, setProPrice] = useState(299)
  const [proPlusPrice, setProPlusPrice] = useState(499)
  const [yearlyDiscountPercentage, setYearlyDiscountPercentage] = useState(20)
  const [billingCycle, setBillingCycle] = useState('monthly')
  const [platformName, setPlatformName] = useState('WhatTheMenu SaaS')
  const [starterFeatures, setStarterFeatures] = useState([
    'Digital QR Menu',
    'Basic Analytics',
    'Up to 25 Menu Items',
    'Standard Support'
  ])
  const [proFeatures, setProFeatures] = useState([
    'Everything in Starter',
    'Up to 100 Menu Items',
    'Advanced Sales Analytics',
    'Online Payment Settlements',
    'Standard Support'
  ])
  const [proPlusFeatures, setProPlusFeatures] = useState([
    'Everything in Pro',
    'Unlimited Menu Items',
    'Razorpay Automated Gateway',
    'Dedicated Priority Support',
    'Multi-Device Real-time Sync',
    'Custom Branding & All Themes'
  ])

  const [invoices, setInvoices] = useState([])
  const [invoicesLoading, setInvoicesLoading] = useState(false)
  const [cancellingAutopay, setCancellingAutopay] = useState(false)
  const [downgradeTarget, setDowngradeTarget] = useState(null)

  const isConfirmedRef = useRef(false)

  const fetchSettings = useCallback(() => {
    publicAPI.getSettings().then(res => {
      const d = res.data?.data || {}
      if (d.trial_days) setTrialDays(d.trial_days)
      if (d.starter_price !== undefined) setStarterPrice(d.starter_price)
      if (d.pro_price) setProPrice(d.pro_price)
      if (d.pro_plus_price) setProPlusPrice(d.pro_plus_price)
      if (d.yearly_discount_percentage !== undefined) setYearlyDiscountPercentage(d.yearly_discount_percentage)
      if (d.platform_name) setPlatformName(d.platform_name)
      if (d.starter_features?.length > 0) setStarterFeatures(d.starter_features)
      if (d.pro_features?.length > 0) setProFeatures(d.pro_features)
      if (d.pro_plus_features?.length > 0) setProPlusFeatures(d.pro_plus_features)
    }).catch(() => {})
  }, [])

  const fetchInvoices = useCallback(async () => {
    setInvoicesLoading(true)
    try {
      const res = await ownerAPI.getRazorpayInvoices()
      setInvoices(res.data?.data || [])
    } catch {
      // Non-blocking: empty state stays visible
    } finally {
      setInvoicesLoading(false)
    }
  }, [])

  useEffect(() => {
    if (refreshUser) refreshUser()
    fetchSettings()
    fetchInvoices()
  }, [fetchSettings, fetchInvoices])

  const subscription = user?.subscription
  const pendingRequest = user?.pending_request
  const endDateObj = subscription?.end_date ? new Date(subscription.end_date) : null
  const isExpiredByDate = Boolean(endDateObj && endDateObj <= new Date())
  const isSuspended = user?.subscription_status === 'suspended'
  const isActive = user?.subscription_status === 'active' && !isExpiredByDate

  const planName = subscription?.plan_name || 'starter'
  const endDate = endDateObj
    ? endDateObj.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
    : 'No expiry (Trial)'

  const displayPlanName = formatPlanLabel(planName)
  const isCurrentPlanYearly = subscription?.billing_cycle === 'yearly'

  const proPriceYearly = Math.round(proPrice * 12 * (1 - yearlyDiscountPercentage / 100))
  const proPlusPriceYearly = Math.round(proPlusPrice * 12 * (1 - yearlyDiscountPercentage / 100))

  const currentPrice = planName === 'starter'
    ? 0
    : planName === 'pro'
      ? (isCurrentPlanYearly ? proPriceYearly : proPrice)
      : (isCurrentPlanYearly ? proPlusPriceYearly : proPlusPrice)
  const displayPrice = planName === 'starter'
    ? '₹0 (Free Trial)'
    : `₹${currentPrice}/${isCurrentPlanYearly ? 'year' : 'month'}`

  const upcoming = user?.upcoming_subscription
  const hasUpcoming = Boolean(upcoming && upcoming.plan_name)
  const upcomingPlanName = hasUpcoming ? formatPlanLabel(upcoming.plan_name) : null
  const upcomingCycleLabel = upcoming?.billing_cycle === 'yearly' ? 'Yearly' : 'Monthly'

  const isPending = Boolean(pendingRequest)
  const hasAutopay = Boolean(user?.has_autopay)

  const getCyclePrice = (plan, cycle) => {
    if (plan === 'pro_plus') return cycle === 'yearly' ? proPlusPriceYearly : proPlusPrice
    if (plan === 'pro') return cycle === 'yearly' ? proPriceYearly : proPrice
    return 0
  }

  const handleSubscriptionSuccess = useCallback(async (data) => {
    if (isConfirmedRef.current) return
    isConfirmedRef.current = true

    const label = formatPlanLabel(data?.plan_name || data?.plan || 'pro')
    toast.success(
      data?.queued
        ? `📅 Payment Confirmed! Your ${label} is queued and will activate after ${endDate}.`
        : `🎉 Payment Confirmed! Your ${label} is now ACTIVE!`,
      { duration: 5000, icon: data?.queued ? '📅' : '⚡' }
    )

    setPaymentIncomplete(false)

    if (refreshUser) {
      await refreshUser()
    }
    fetchInvoices()
  }, [endDate, refreshUser, fetchInvoices])

  const executeCheckout = async (targetPlan, targetCycle = billingCycle) => {
    if (user?.email === 'cafe@demo.com') {
      toast.error('⚠️ Demo Template: Subscription payment is simulated.')
      return
    }

    setLoading(true)
    setLastAttemptedPlan(targetPlan)
    setLastAttemptedCycle(targetCycle)
    isConfirmedRef.current = false

    try {
      const sdkReady = await loadRazorpayCheckoutScript()
      if (!sdkReady) {
        toast.error('Razorpay Checkout could not load. Please disable ad-blockers or check your internet connection.')
        return
      }

      const res = await ownerAPI.createRazorpaySubscription({ plan_name: targetPlan, billing_cycle: targetCycle })

      if (res.data?.success) {
        const { subscription_id, razorpay_key_id, plan_name } = res.data.data
        const planTitle = plan_name === 'pro_plus' ? 'Pro Plus' : plan_name === 'pro' ? 'Pro' : 'Starter'

        const options = {
          key: razorpay_key_id,
          subscription_id,
          name: platformName,
          description: `${isActive && planName !== 'starter' ? 'Switch / Renew' : 'Subscribe to'} ${planTitle} (${targetCycle === 'yearly' ? 'Yearly' : 'Monthly'})`,
          image: '/logo.png',
          handler: async function (response) {
            try {
              const verifyRes = await ownerAPI.verifyRazorpaySubscription({
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_subscription_id: response.razorpay_subscription_id,
                razorpay_signature: response.razorpay_signature
              })

              if (verifyRes.data?.success) {
                await handleSubscriptionSuccess(verifyRes.data.data || { plan_name })
              } else {
                toast.error('Payment verification failed.')
              }
            } catch (err) {
              toast.error(err.response?.data?.message || 'Payment verification failed.')
            }
          },
          prefill: {
            name: user?.name,
            email: user?.email,
            contact: user?.phone
          },
          theme: {
            color: '#6366f1'
          },
          modal: {
            ondismiss: function () {
              setPaymentIncomplete(true)
              toast('Checkout closed. You can retry whenever ready.', { icon: 'ℹ️' })
            }
          }
        }

        const rzp = new window.Razorpay(options)
        rzp.on('payment.failed', function (response) {
          toast.error(response?.error?.description || 'Payment failed.')
        })
        rzp.open()
      } else {
        toast.error(res.data?.message || 'Failed to initiate payment session')
      }
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to initiate Razorpay checkout')
    } finally {
      setLoading(false)
    }
  }

  const handleStartPlan = (targetPlan, targetCycle = billingCycle) => {
    // Warn before switching from Pro Plus to Pro while Pro Plus is still active
    if (planName === 'pro_plus' && isActive && targetPlan === 'pro') {
      setDowngradeTarget({ plan: targetPlan, cycle: targetCycle })
      return
    }
    executeCheckout(targetPlan, targetCycle)
  }

  const handleCancelAutopay = async () => {
    if (!window.confirm('Cancel automatic renewal? Your current paid plan will remain active until ' + endDate + '.')) {
      return
    }
    setCancellingAutopay(true)
    try {
      const res = await ownerAPI.cancelRazorpaySubscription()
      toast.success(res.data?.message || 'Auto-renewal cancelled.')
      if (refreshUser) await refreshUser()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to cancel auto-renewal')
    } finally {
      setCancellingAutopay(false)
    }
  }

  useEffect(() => {
    const cafeId = user?.id || user?._id
    if (!cafeId) return

    const token = localStorage.getItem('token')
    const socket = io(SOCKET_URL, { auth: { token } })
    socket.emit('join-cafe', cafeId)

    socket.on('subscription-activated', (data) => {
      handleSubscriptionSuccess(data)
    })

    socket.on('subscription-status-changed', (data) => {
      if (data.status === 'suspended') {
        toast.error('Subscription suspended due to payment status change.')
      }
      if (refreshUser) refreshUser()
    })

    socket.on('settings-updated', () => {
      fetchSettings()
    })

    return () => {
      socket.disconnect()
    }
  }, [user?.id, user?._id, handleSubscriptionSuccess, fetchSettings, refreshUser])

  const heroTargetPlan = planName === 'pro' ? 'pro' : 'pro_plus'
  const heroTargetPrice = getCyclePrice(heroTargetPlan, billingCycle)
  const heroActionLabel = !isActive
    ? (planName === 'starter' ? 'Get Pro Plus Plan' : `Renew ${planName === 'pro' ? 'Pro' : 'Pro Plus'} (₹${heroTargetPrice}/${billingCycle === 'yearly' ? 'yr' : 'mo'})`)
    : (planName === 'starter'
      ? `Upgrade to Pro Plus (₹${heroTargetPrice}/${billingCycle === 'yearly' ? 'yr' : 'mo'})`
      : `Extend ${planName === 'pro' ? 'Pro' : 'Pro Plus'} (₹${heroTargetPrice}/${billingCycle === 'yearly' ? 'yr' : 'mo'})`)

  const isProCurrentActive = planName === 'pro' && isActive
  const isProPlusCurrentActive = planName === 'pro_plus' && isActive

  return (
    <div className="space-y-8 max-w-6xl mx-auto pb-16 font-sans">
      {/* ── Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-[var(--border-medium)] pb-6">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 text-xs font-semibold mb-2">
            <Crown className="w-3.5 h-3.5" />
            <span>SaaS Membership</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black font-heading text-[var(--text-primary)] tracking-tight">
            Subscription & Billing Plans
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Choose the right tier for your restaurant. Upgrade, renew, or download billing invoices anytime.
          </p>
        </div>

        <button
          onClick={() => { fetchSettings(); if (refreshUser) refreshUser(); fetchInvoices() }}
          className="self-start sm:self-auto px-3.5 py-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-medium)] hover:bg-[var(--bg-card-hover)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center gap-2"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Status</span>
        </button>
      </div>

      {/* ── Expired / Inactive Warning Banner ── */}
      {!isActive && !hasUpcoming && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm">
          <div className="flex items-center gap-3 text-rose-400">
            <AlertTriangle className="w-5 h-5 flex-shrink-0" />
            <div>
              <strong className="block font-semibold">
                {isSuspended ? 'Account Suspended' : 'Subscription Expired'}
              </strong>
              <span className="text-xs text-rose-300">
                {isSuspended
                  ? 'Your café account is currently suspended. Contact platform support or complete renewal.'
                  : `Your ${displayPlanName} ended on ${endDate}. Customer QR ordering is paused until you renew or get a subscription.`}
              </span>
            </div>
          </div>
          {!isSuspended && (
            <button
              onClick={() => handleStartPlan(heroTargetPlan, billingCycle)}
              disabled={loading}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-md transition-colors flex items-center justify-center gap-2 flex-shrink-0"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Get Subscription</span>
            </button>
          )}
        </div>
      )}

      {/* ── Incomplete Payment Alert ── */}
      {paymentIncomplete && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm">
          <div className="flex items-center gap-3 text-amber-400">
            <AlertTriangle className="w-5 h-5 flex-shrink-0" />
            <div>
              <strong className="block font-semibold">Payment Incomplete</strong>
              <span className="text-xs text-amber-300">
                Your checkout for {formatPlanLabel(lastAttemptedPlan)} ({lastAttemptedCycle}) was cancelled before completion.
              </span>
            </div>
          </div>
          <button
            onClick={() => executeCheckout(lastAttemptedPlan, lastAttemptedCycle)}
            disabled={loading}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shadow-md transition-colors flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Payment</span>
          </button>
        </div>
      )}

      {/* ── Pending Admin Review Alert ── */}
      {isPending && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center gap-3 text-sm text-amber-300">
          <Clock className="w-5 h-5 flex-shrink-0 text-amber-400" />
          <div>
            <strong className="block font-semibold">Upgrade Under Review</strong>
            <span className="text-xs">
              Your offline request for the {formatPlanLabel(pendingRequest.plan_name)} is pending administrator confirmation.
            </span>
          </div>
        </div>
      )}

      {/* ── Current Plan Overview Card ── */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
        <div className="md:col-span-8 p-6 sm:p-8 rounded-3xl bg-gradient-to-br from-indigo-950/40 via-[var(--bg-card)] to-[var(--bg-card)] border border-indigo-500/30 shadow-xl relative overflow-hidden flex flex-col justify-between">
          <div className="absolute top-0 right-0 w-64 h-64 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />

          <div>
            <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-indigo-600/20 text-indigo-400 border border-indigo-500/30 flex items-center justify-center font-bold">
                  <Crown className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-xs text-indigo-400 font-bold uppercase tracking-wider block">
                    {isActive ? 'Current Active Plan' : 'Last Active Plan'}
                  </span>
                  <h2 className="text-2xl font-black font-heading text-[var(--text-primary)]">
                    {displayPlanName}
                  </h2>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {hasAutopay && isActive && (
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                    Auto-Pay ON
                  </span>
                )}
                <span className={`px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wider border ${
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                    : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                }`}>
                  {isActive ? '● Active' : isSuspended ? '● Suspended' : '● Expired'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 my-6 p-4 rounded-2xl bg-[var(--bg-input)] border border-[var(--border-medium)] text-xs">
              <div>
                <span className="text-[var(--text-tertiary)] block mb-1">
                  {isActive ? 'Billing Period Expiry' : 'Expired On'}
                </span>
                <span className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-indigo-400" />
                  {endDate}
                </span>
              </div>
              <div>
                <span className="text-[var(--text-tertiary)] block mb-1">Current Plan Rate</span>
                <span className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <IndianRupee className="w-4 h-4 text-emerald-400" />
                  {displayPrice} (0% platform commissions)
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[var(--border-medium)]">
            <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Full SSL encryption & downloadable GST billing invoices</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hasAutopay && isActive && (
                <button
                  onClick={handleCancelAutopay}
                  disabled={cancellingAutopay}
                  className="py-2.5 px-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 font-semibold text-xs transition-all flex items-center gap-1.5 disabled:opacity-50"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>{cancellingAutopay ? 'Cancelling...' : 'Cancel Auto-Pay'}</span>
                </button>
              )}

              <button
                onClick={() => handleStartPlan(heroTargetPlan, billingCycle)}
                disabled={loading}
                className="py-2.5 px-5 rounded-xl bg-gradient-to-r from-indigo-600 to-cyan-500 hover:from-indigo-500 hover:to-cyan-400 text-white font-bold text-xs shadow-lg shadow-indigo-500/20 active:scale-[0.99] transition-all flex items-center gap-2"
              >
                <Zap className="w-4 h-4" />
                <span>{heroActionLabel}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Next Queued Renewal or Perks Card */}
        <div className="md:col-span-4 p-6 rounded-3xl bg-[var(--bg-card)] border border-[var(--border-medium)] shadow-sm flex flex-col justify-between">
          <div>
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center mb-3 ${
              hasUpcoming ? 'bg-emerald-500/15 text-emerald-400' : 'bg-cyan-500/15 text-cyan-400'
            }`}>
              {hasUpcoming ? <CheckCircle2 className="w-5 h-5" /> : <Sparkles className="w-5 h-5" />}
            </div>
            <h3 className="font-bold text-base font-heading mb-1 text-[var(--text-primary)]">
              {hasUpcoming ? 'Next Plan Queued' : 'Owner Member Perks'}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed mb-4">
              {hasUpcoming
                ? `Your paid switch to ${upcomingPlanName} (${upcomingCycleLabel}) starts automatically on ${endDate} with zero downtime.`
                : 'All plans include zero hidden commission fees, instant WhatsApp customer alerts, and limitless QR downloads.'}
            </p>
            {hasUpcoming && (
              <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-xs space-y-1 mb-4">
                <div className="flex justify-between">
                  <span className="text-[var(--text-tertiary)]">Queued Plan</span>
                  <span className="font-bold text-emerald-400">{upcomingPlanName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-tertiary)]">Activates On</span>
                  <span className="font-semibold text-[var(--text-primary)]">{endDate}</span>
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-[var(--border-medium)] pt-4 text-xs text-[var(--text-secondary)]">
            <div className="flex items-center gap-2">
              <Check className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
              <span>Direct Customer UPI to your bank</span>
            </div>
            <div className="flex items-center gap-2">
              <Check className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
              <span>Instant sound chime notifications</span>
            </div>
            <div className="flex items-center gap-2">
              <Check className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
              <span>Unlimited Table QR standee prints</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Plans Section ── */}
      <div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
          <div>
            <h2 className="text-xl font-black font-heading tracking-tight text-[var(--text-primary)]">
              Available Subscription Tiers
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Save {yearlyDiscountPercentage}% by paying annually · Early changes queue seamlessly after your current cycle
            </p>
          </div>

          {/* Monthly / Yearly Toggle */}
          <div className="inline-flex items-center p-1 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-medium)] self-start sm:self-auto">
            <button
              onClick={() => setBillingCycle('monthly')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                billingCycle === 'monthly'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Monthly
            </button>
            <button
              onClick={() => setBillingCycle('yearly')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                billingCycle === 'yearly'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>Yearly</span>
              <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-extrabold">
                -{yearlyDiscountPercentage}%
              </span>
            </button>
          </div>
        </div>

        {/* Plans Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Plan 1: Starter (Free Trial) */}
          <div className="p-6 rounded-3xl bg-[var(--bg-card)] border border-[var(--border-medium)] flex flex-col justify-between hover:border-[var(--border-hover)] transition-all">
            <div>
              <div className="w-10 h-10 rounded-xl bg-slate-800 text-slate-300 flex items-center justify-center mb-4">
                <Gift className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold font-heading text-[var(--text-primary)] mb-1">
                Starter Trial
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mb-4">
                Included {trialDays}-day pilot trial for new cafés
              </p>

              <div className="mb-6">
                <span className="text-3xl font-black font-heading text-[var(--text-primary)]">
                  ₹0
                </span>
                <span className="text-xs text-[var(--text-tertiary)] font-medium ml-1.5">
                  / {trialDays} days free trial
                </span>
                {starterPrice > 0 && (
                  <div className="text-[11px] text-[var(--text-tertiary)] mt-1">
                    Demo/Pilot Tier (Valued at ₹{starterPrice}/mo)
                  </div>
                )}
              </div>

              <div className="space-y-3 mb-6">
                {starterFeatures.map((feat, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <Check className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </div>

            <button
              disabled
              className="w-full py-3 rounded-xl border border-[var(--border-medium)] bg-[var(--bg-input)] text-xs font-bold text-[var(--text-primary)] opacity-60 cursor-default"
            >
              {planName === 'starter' && isActive ? 'Current Trial Plan' : 'Included Free Trial'}
            </button>
          </div>

          {/* Plan 2: Pro (Recommended) */}
          <div className="p-6 rounded-3xl bg-gradient-to-b from-indigo-950/20 to-[var(--bg-card)] border-2 border-indigo-500/40 relative flex flex-col justify-between shadow-lg shadow-indigo-500/10">
            <span className="absolute -top-3 right-6 px-3 py-1 rounded-full bg-gradient-to-r from-indigo-600 to-cyan-500 text-white text-[10px] font-extrabold uppercase tracking-wider shadow-sm">
              Recommended
            </span>

            <div>
              <div className="w-10 h-10 rounded-xl bg-indigo-500/20 text-indigo-400 flex items-center justify-center mb-4">
                <Zap className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold font-heading text-[var(--text-primary)] mb-1">
                Pro Standard
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mb-4">
                For busy cafés managing high table volume
              </p>

              <div className="mb-6">
                <span className="text-3xl font-black font-heading text-indigo-400">
                  ₹{billingCycle === 'yearly' ? proPriceYearly : proPrice}
                </span>
                <span className="text-xs text-[var(--text-tertiary)] font-medium ml-1">
                  /{billingCycle === 'yearly' ? 'year' : 'month'}
                </span>
              </div>

              <div className="space-y-3 mb-6">
                {proFeatures.map((feat, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
                    <Check className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </div>

            <button
              onClick={() => handleStartPlan('pro', billingCycle)}
              disabled={loading || isProCurrentActive}
              className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-md shadow-indigo-500/25 disabled:opacity-50 transition-all flex items-center justify-center gap-2"
            >
              <span>
                {isProCurrentActive
                  ? 'Current Active Plan'
                  : planName === 'pro' && !isActive
                    ? 'Renew Pro Plan'
                    : planName === 'pro_plus' && isActive
                      ? 'Switch to Pro (Downgrade)'
                      : planName === 'pro_plus' && !isActive
                        ? 'Select Pro Plan'
                        : 'Upgrade to Pro'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {/* Plan 3: Pro Plus */}
          <div className="p-6 rounded-3xl bg-[var(--bg-card)] border border-[var(--border-medium)] flex flex-col justify-between hover:border-[var(--border-hover)] transition-all">
            <div>
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center mb-4">
                <Crown className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold font-heading text-[var(--text-primary)] mb-1">
                Pro Plus Ultra
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mb-4">
                Enterprise dining, multiple floors & priority SLAs
              </p>

              <div className="mb-6">
                <span className="text-3xl font-black font-heading text-amber-400">
                  ₹{billingCycle === 'yearly' ? proPlusPriceYearly : proPlusPrice}
                </span>
                <span className="text-xs text-[var(--text-tertiary)] font-medium ml-1">
                  /{billingCycle === 'yearly' ? 'year' : 'month'}
                </span>
              </div>

              <div className="space-y-3 mb-6">
                {proPlusFeatures.map((feat, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <Check className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </div>

            <button
              onClick={() => handleStartPlan('pro_plus', billingCycle)}
              disabled={loading || isProPlusCurrentActive}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 hover:from-amber-400 hover:to-rose-400 text-white text-xs font-bold shadow-md disabled:opacity-50 transition-all flex items-center justify-center gap-2"
            >
              <span>
                {isProPlusCurrentActive
                  ? 'Current Active Plan'
                  : planName === 'pro_plus' && !isActive
                    ? 'Renew Pro Plus'
                    : 'Upgrade to Pro Plus'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* ── Billing History & Downloadable Plan Invoices ── */}
      <div className="rounded-3xl bg-[var(--bg-card)] border border-[var(--border-medium)] overflow-hidden shadow-sm">
        <div className="p-5 sm:p-6 border-b border-[var(--border-medium)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold font-heading text-[var(--text-primary)]">
                Subscription Invoices & Billing History
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Download official PDF tax & payment invoices for every subscription cycle
              </p>
            </div>
          </div>

          <button
            onClick={fetchInvoices}
            disabled={invoicesLoading}
            className="self-start sm:self-auto px-3.5 py-2 rounded-xl bg-[var(--bg-input)] border border-[var(--border-medium)] hover:bg-[var(--bg-card-hover)] text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${invoicesLoading ? 'animate-spin' : ''}`} />
            <span>Refresh Invoices</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-medium)] bg-[var(--bg-input)] uppercase font-bold text-[var(--text-tertiary)]">
                <th className="py-3.5 px-5">Invoice #</th>
                <th className="py-3.5 px-5">Plan & Cycle</th>
                <th className="py-3.5 px-5">Coverage Period</th>
                <th className="py-3.5 px-5">Method</th>
                <th className="py-3.5 px-5">Amount</th>
                <th className="py-3.5 px-5 text-right">Download</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-medium)]">
              {invoicesLoading ? (
                <tr>
                  <td colSpan="6" className="py-10 text-center text-[var(--text-secondary)]">
                    Loading billing invoices...
                  </td>
                </tr>
              ) : invoices.length === 0 ? (
                <tr>
                  <td colSpan="6" className="py-12 text-center text-[var(--text-tertiary)]">
                    No paid or authorized subscription invoices recorded yet.
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => {
                  const issued = inv.issued_at ? new Date(inv.issued_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
                  const start = inv.start_date ? new Date(inv.start_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '—'
                  const end = inv.end_date ? new Date(inv.end_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
                  return (
                    <tr key={inv.id} className="hover:bg-[var(--bg-card-hover)] transition-colors">
                      <td className="py-3.5 px-5">
                        <div className="font-mono font-bold text-[var(--text-primary)]">{inv.invoice_number}</div>
                        <div className="text-[11px] text-[var(--text-tertiary)]">{issued}</div>
                      </td>
                      <td className="py-3.5 px-5">
                        <span className="font-bold text-[var(--text-primary)]">{formatPlanLabel(inv.plan_name)}</span>
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-400 text-[10px] font-bold uppercase">
                          {inv.billing_cycle || 'monthly'}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-[var(--text-secondary)]">
                        {start} – {end}
                      </td>
                      <td className="py-3.5 px-5 capitalize text-[var(--text-secondary)]">
                        {inv.payment_provider === 'admin_authorized' ? 'Admin Authorized' : (inv.payment_method || inv.payment_provider || 'Razorpay')}
                      </td>
                      <td className="py-3.5 px-5 font-black text-emerald-400">
                        ₹{Number(inv.amount || 0).toLocaleString()}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <div className="inline-flex items-center gap-2">
                          {inv.short_url && (
                            <a
                              href={inv.short_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1.5 rounded-lg border border-[var(--border-medium)] bg-[var(--bg-input)] hover:bg-[var(--bg-card-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-semibold inline-flex items-center gap-1"
                              title="View Razorpay Hosted Receipt"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>Receipt</span>
                            </a>
                          )}
                          <button
                            onClick={() => {
                              try {
                                downloadSubscriptionInvoicePDF(inv, user)
                                toast.success(`Downloaded ${inv.invoice_number}.pdf`)
                              } catch {
                                toast.error('Failed to generate invoice PDF')
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold inline-flex items-center gap-1.5 shadow-sm"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Invoice PDF</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Downgrade Confirmation Modal ── */}
      {downgradeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-[var(--bg-card)] border border-[var(--border-medium)] rounded-3xl max-w-md w-full p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-medium)] mb-4">
              <div className="flex items-center gap-2.5 text-amber-400">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="font-bold text-base text-[var(--text-primary)]">Switch to Pro Standard?</h3>
              </div>
              <button
                onClick={() => setDowngradeTarget(null)}
                className="p-1.5 rounded-lg bg-[var(--bg-input)] text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[var(--text-secondary)] leading-relaxed mb-4">
              You are currently on <strong className="text-[var(--text-primary)]">Pro Plus Ultra</strong> (active until {endDate}).
              If you switch to <strong className="text-[var(--text-primary)]">Pro Standard</strong> ({downgradeTarget.cycle}):
            </p>
            <ul className="text-xs text-[var(--text-secondary)] space-y-1.5 mb-5 list-disc pl-4">
              <li>Your current Pro Plus plan stays active until <strong>{endDate}</strong>.</li>
              <li>Your new Pro plan activates automatically when your current cycle ends (capped at 100 menu items &amp; 3 themes).</li>
              <li>Your existing Pro Plus auto-renewal will be cancelled cleanly so you are never double-charged.</li>
            </ul>

            <div className="flex gap-3">
              <button
                onClick={() => {
                  const target = downgradeTarget
                  setDowngradeTarget(null)
                  executeCheckout(target.plan, target.cycle)
                }}
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs"
              >
                Continue to Payment
              </button>
              <button
                onClick={() => setDowngradeTarget(null)}
                className="px-4 py-2.5 rounded-xl border border-[var(--border-medium)] bg-[var(--bg-input)] text-xs font-semibold text-[var(--text-secondary)]"
              >
                Keep Pro Plus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default OwnerSubscription
