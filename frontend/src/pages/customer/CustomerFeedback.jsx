import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { customerAPI } from '../../services/api'
import toast from 'react-hot-toast'

const INPUT = {
  width: '100%', padding: '14px 16px', borderRadius: 16,
  border: '1px solid var(--border-medium)', background: 'var(--bg-main)',
  color: 'var(--text-primary)', fontSize: 15, outline: 'none', boxSizing: 'border-box',
  fontFamily: 'inherit', transition: 'all 0.3s',
}

function InputField({ label, as, children, ...props }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <label style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)', display: 'block', marginBottom: 8, paddingLeft: 4 }}>{label}</label>
      {as === 'select' ? (
        <select style={INPUT} onFocus={e => {e.target.style.borderColor = 'rgba(245,158,11,0.6)'; e.target.style.background = 'rgba(245,158,11,0.05)'}} onBlur={e => {e.target.style.borderColor = 'var(--border-hover)'; e.target.style.background = 'var(--bg-main)'}} {...props}>
          {children}
        </select>
      ) : as === 'textarea' ? (
        <textarea style={{ ...INPUT, resize: 'vertical', minHeight: 80 }} onFocus={e => {e.target.style.borderColor = 'rgba(245,158,11,0.6)'; e.target.style.background = 'rgba(245,158,11,0.05)'}} onBlur={e => {e.target.style.borderColor = 'var(--border-hover)'; e.target.style.background = 'var(--bg-main)'}} {...props} />
      ) : (
        <input style={INPUT} onFocus={e => {e.target.style.borderColor = 'rgba(245,158,11,0.6)'; e.target.style.background = 'rgba(245,158,11,0.05)'}} onBlur={e => {e.target.style.borderColor = 'var(--border-hover)'; e.target.style.background = 'var(--bg-main)'}} {...props} />
      )}
    </div>
  )
}

const CustomerFeedback = () => {
  const { cafeId } = useParams()
  const [orderId, setOrderId] = useState('')
  const [rating, setRating] = useState(0)
  const [hoverRating, setHoverRating] = useState(0)
  const [review, setReview] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [loading, setLoading] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiGenerated, setAiGenerated] = useState(false)

  let myOrders = []
  try {
    myOrders = JSON.parse(localStorage.getItem('myOrders') || '[]').filter(
      o => o.cafeId === cafeId || o.cafeSlug === cafeId
    )
  } catch {
    myOrders = []
  }

  const handleStarClick = (star) => {
    setRating(star)
  }

  const handleAiAssist = async () => {
    if (aiGenerated) return

    setAiLoading(true)
    try {
      if (rating > 0 && !review) {
        const res = await customerAPI.aiAssist({ action: 'auto_write', rating })
        if (res.data.success) {
          setReview(res.data.text)
          setAiGenerated(true)
        }
      } else if (review && rating === 0) {
        const res = await customerAPI.aiAssist({ action: 'auto_rate', text: review })
        if (res.data.success) {
          setRating(res.data.rating)
          setAiGenerated(true)
        }
      } else {
        toast("Select stars to write a review, or write a review to auto-rate.", { icon: '✨' })
      }
    } catch (err) {
      toast.error(err.response?.data?.message || "AI Assist failed")
    } finally {
      setAiLoading(false)
    }
  }

  const handleSubmit = async () => {
    if (!orderId) return toast.error('Please select or enter an order')
    if (rating === 0) return toast.error('Please select a rating')

    setLoading(true)
    try {
      await customerAPI.submitFeedback({
        order_number: orderId,
        rating,
        review
      })
      
      // Cleanup: Completely erase the order from localStorage now that feedback is given
      const saved = JSON.parse(localStorage.getItem('myOrders') || '[]')
      const updated = saved.filter(o => o.orderNumber !== orderId)
      localStorage.setItem('myOrders', JSON.stringify(updated))
      
      setSubmitted(true)
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to submit feedback')
    } finally {
      setLoading(false)
    }
  }

  if (submitted) {
    return (
      <div style={{ padding: '60px 20px', textAlign: 'center', animation: 'fadeIn 0.5s ease' }}>
        <div style={{ width: 100, height: 100, borderRadius: '50%', background: 'var(--success-light)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 24px', animation: 'pop 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275)' }}>
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
        </div>
        <h2 style={{ fontSize: 28, fontWeight: 900, color: 'var(--text-primary)', margin: '0 0 8px', fontFamily: "'Outfit',sans-serif" }}>Thank You!</h2>
        <p style={{ fontSize: 14, color: 'var(--text-secondary)', margin: '0 0 32px' }}>Your feedback helps us improve and serve you better.</p>
        <button
          onClick={() => { setSubmitted(false); setRating(0); setReview(''); setOrderId('') }}
          style={{ padding: '14px 28px', borderRadius: 16, border: '1px solid var(--border-medium)', background: 'var(--border-light)', color: 'var(--text-primary)', fontSize: 15, fontWeight: 700, cursor: 'pointer', transition: 'background 0.2s' }}
          onMouseEnter={e => e.currentTarget.style.background='var(--border-hover)'}
          onMouseLeave={e => e.currentTarget.style.background='var(--border-light)'}
        >
          Submit Another Review
        </button>
      </div>
    )
  }

  return (
    <div style={{ padding: '20px 16px', animation: 'fadeIn 0.4s ease', paddingBottom: 130 }}>
      
      {/* 🌟 Header 🌟 */}
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: 24, fontWeight: 900, color: 'var(--text-primary)', margin: '0 0 4px', fontFamily: "'Outfit', sans-serif", letterSpacing: '-0.3px' }}>Leave Feedback</h1>
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0 }}>How was your dining experience today?</p>
      </div>

      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-medium)', borderRadius: 24, padding: 20, boxShadow: 'var(--shadow-card)' }}>
        
        <InputField label="Select Order" as={myOrders.length > 0 ? 'select' : 'input'} placeholder="Enter Order ID" value={orderId} onChange={e => setOrderId(e.target.value)}>
          {myOrders.length > 0 && (
            <>
              <option value="" style={{ color: 'var(--text-primary)', background: 'var(--bg-card)' }}>Select an order</option>
              {myOrders.map((o, i) => <option key={i} value={o.orderNumber} style={{ color: 'var(--text-primary)', background: 'var(--bg-card)' }}>{o.tokenNumber || o.orderNumber}</option>)}
            </>
          )}
        </InputField>

        <div style={{ marginBottom: 20 }}>
          <label style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)', display: 'block', marginBottom: 10, paddingLeft: 2 }}>Rating</label>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', background: 'var(--bg-main)', padding: 14, borderRadius: 16, border: '1px solid var(--border-medium)' }}>
            {[1, 2, 3, 4, 5].map(star => {
              const active = star <= (hoverRating || rating)
              return (
                <div
                  key={star}
                  onMouseEnter={() => setHoverRating(star)}
                  onMouseLeave={() => setHoverRating(0)}
                  onClick={() => handleStarClick(star)}
                  style={{ cursor: 'pointer', padding: 4, transition: 'transform 0.2s', transform: active ? 'scale(1.1)' : 'scale(1)' }}
                >
                  <svg width="40" height="40" viewBox="0 0 24 24" fill={active ? 'var(--accent-primary)' : 'none'} stroke={active ? 'var(--accent-primary)' : 'var(--text-tertiary)'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'all 0.2s', filter: active ? 'drop-shadow(0 0 10px var(--accent-primary))' : 'none' }}>
                    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
                  </svg>
                </div>
              )
            })}
          </div>

        </div>

        {aiLoading && <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-tertiary)', marginBottom: 16 }}>AI is thinking...</div>}

        <div style={{ marginBottom: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <label style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)', paddingLeft: 4, margin: 0 }}>Review (optional)</label>
            <button 
              onClick={handleAiAssist} 
              disabled={aiGenerated || aiLoading}
              style={{ 
                background: aiGenerated ? 'var(--bg-main)' : 'linear-gradient(135deg, #8b5cf6, #ec4899)', 
                border: aiGenerated ? '1px solid var(--border-medium)' : 'none', 
                borderRadius: 8, padding: '6px 12px', color: aiGenerated ? 'var(--text-tertiary)' : '#fff', 
                fontSize: 12, fontWeight: 700, cursor: (aiGenerated || aiLoading) ? 'not-allowed' : 'pointer',
                opacity: aiLoading ? 0.7 : 1, transition: 'all 0.2s'
              }}
            >
              {aiLoading ? '✨ Thinking...' : (aiGenerated ? '✨ AI Applied' : '✨ AI Magic')}
            </button>
          </div>
          <textarea 
            style={{ ...INPUT, resize: 'vertical', minHeight: 80, width: '100%', padding: '12px 16px', borderRadius: 16 }} 
            placeholder="Tell us about the food, service, or ambiance..." 
            value={review} 
            onChange={e => { setReview(e.target.value); setAiGenerated(false); }} 
            onFocus={e => {e.target.style.borderColor = 'rgba(245,158,11,0.6)'; e.target.style.background = 'rgba(245,158,11,0.05)'}} 
            onBlur={e => {e.target.style.borderColor = 'var(--border-hover)'; e.target.style.background = 'var(--bg-main)'}} 
          />
        </div>

        <button
          onClick={handleSubmit}
          disabled={loading}
          style={{ width: '100%', padding: '16px', borderRadius: 16, border: 'none', background: 'var(--accent-gradient)', color: 'var(--accent-text)', fontSize: 16, fontWeight: 800, cursor: loading ? 'not-allowed' : 'pointer', boxShadow: 'var(--accent-shadow)', transition: 'transform 0.2s', opacity: loading ? 0.7 : 1, marginTop: 8 }}
          onMouseEnter={e => { if(!loading) e.currentTarget.style.transform='translateY(-2px)' }}
          onMouseLeave={e => { e.currentTarget.style.transform='translateY(0)' }}
        >
          {loading ? 'Submitting...' : 'Submit Feedback'}
        </button>
      </div>

      <style>{`
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes pop { 0% { transform: scale(0.5); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }
      `}</style>
    </div>
  )
}

export default CustomerFeedback
