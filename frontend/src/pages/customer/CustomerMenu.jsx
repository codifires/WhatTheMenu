import { useState, useEffect, useMemo } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { customerAPI, SOCKET_URL } from '../../services/api'
import { useCart } from '../../context/CartContext'
import toast from 'react-hot-toast'
import { io } from 'socket.io-client'
import { UtensilsCrossed } from 'lucide-react'
import RestaurantHeader from '../../components/customer/RestaurantHeader'

// Helper to gracefully add cuisine emojis to common categories if not already present
const getCategoryEmoji = (name = '') => {
  const n = (name || '').toLowerCase()
  if (n.includes('pizza')) return '🍕 '
  if (n.includes('burger')) return '🍔 '
  if (n.includes('drink') || n.includes('beverage') || n.includes('shake') || n.includes('coffee') || n.includes('tea') || n.includes('juice') || n.includes('cooler')) return '🥤 '
  if (n.includes('dessert') || n.includes('cake') || n.includes('sweet') || n.includes('ice cream')) return '🍰 '
  if (n.includes('pasta') || n.includes('noodle') || n.includes('spaghetti')) return '🍝 '
  if (n.includes('rice') || n.includes('biryani')) return '🍚 '
  if (n.includes('salad')) return '🥗 '
  if (n.includes('snack') || n.includes('starter') || n.includes('appetizer') || n.includes('fries')) return '🍟 '
  if (n.includes('bread') || n.includes('roti') || n.includes('naan') || n.includes('garlic bread')) return '🫓 '
  if (n.includes('sandwich') || n.includes('panini') || n.includes('toast') || n.includes('bites')) return '🥪 '
  if (n.includes('wrap') || n.includes('roll') || n.includes('frankie') || n.includes('burrito')) return '🌯 '
  if (n.includes('pastry') || n.includes('bakery') || n.includes('croissant') || n.includes('muffin') || n.includes('baked') || n.includes('cookie')) return '🥐 '
  if (n.includes('soup')) return '🥣 '
  return ''
}

const formatCategoryName = (name) => {
  if (!name) return ''
  if (/\p{Extended_Pictographic}/u.test(name)) return name
  const emoji = getCategoryEmoji(name)
  return `${emoji}${name}`
}

const CustomerMenu = () => {
  const { cafeId } = useParams()
  const [searchParams] = useSearchParams()
  const [cafe, setCafe] = useState(null)
  const [categories, setCategories] = useState([])
  const [allItems, setAllItems] = useState([])
  const [activeCategory, setActiveCategory] = useState('all')
  const [dietaryFilter, setDietaryFilter] = useState('all') // 'all' | 'veg' | 'non-veg'
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [isUnavailable, setIsUnavailable] = useState(false)
  
  // Table detection from URL query params (e.g. ?table=4 or ?t=4)
  const urlTable = searchParams.get('table') || searchParams.get('t')
  const [tableNumber, setTableNumber] = useState(() => {
    return urlTable || localStorage.getItem('customer_table') || ''
  })

  useEffect(() => {
    if (urlTable) {
      setTableNumber(urlTable)
      localStorage.setItem('customer_table', urlTable)
    }
  }, [urlTable])

  const { addItem, items: cartItems, updateQuantity, removeItem } = useCart()

  useEffect(() => {
    if (searchParams.get('withCart') === 'true' && cartItems.length === 0) {
      addItem({
        _id: 'item_wrap_1',
        name: 'Spicy Chicken Tikka Wrap',
        price: 25,
        is_veg: false,
        image: 'https://images.unsplash.com/photo-1626700051175-6818013e1d4f?w=500&auto=format&fit=crop&q=80'
      }, cafeId)
    }
  }, [searchParams, cartItems.length, cafeId, addItem])

  useEffect(() => {
    fetchMenu()
    
    // Live Availability Updates from Owner Dashboard
    const socket = io(SOCKET_URL)
    socket.emit('join-menu', cafeId)
    
    socket.on('menu_item_updated', (updatedItem) => {
      setAllItems(prevItems => 
        prevItems.map(item => item._id === updatedItem._id ? { ...item, availability: updatedItem.availability } : item)
      )
      setCategories(prevCats => 
        prevCats.map(cat => ({
          ...cat,
          items: cat.items.map(item => item._id === updatedItem._id ? { ...item, availability: updatedItem.availability } : item)
        }))
      )
    })

    return () => socket.disconnect()
  }, [cafeId])

  const fetchMenu = async () => {
    try {
      if (cafeId === 'demo' || cafeId === 'preview') {
        const demoData = {
          cafe: {
            name: 'Sayona',
            tagline: 'Panchavati Kalol',
            opening_hours: 'Closes at 11:00 PM',
            is_open: true,
            subscription_status: 'active',
            address: 'Panchavati Kalol',
            banner_image: 'https://images.unsplash.com/photo-1621996346565-e3d5d62810f1?w=600&auto=format&fit=crop&q=80'
          },
          categories: [
            { _id: 'cat_wrap', name: 'Quick Bites (Sandwiches)' },
            { _id: 'cat_bakery', name: 'Pastries & Bakery' },
            { _id: 'cat_beverages', name: 'Iced Beverages' }
          ],
          allItems: [
            {
              _id: 'item_wrap_1',
              name: 'Spicy Chicken Tikka Wrap',
              description: 'Tender grilled chicken marinated in aromatic spices, wrapped in a whole wheat tortilla with mint chutney and fresh onions.',
              price: 25,
              is_veg: false,
              availability: true,
              category_id: 'cat_wrap',
              image: 'https://images.unsplash.com/photo-1626700051175-6818013e1d4f?w=500&auto=format&fit=crop&q=80'
            },
            {
              _id: 'item_panini_1',
              name: 'Roasted Tomato & Mozzarella Panini',
              description: 'Thick slices of mozzarella, roasted tomatoes, and fresh basil pesto on toasted focaccia bread.',
              price: 20,
              is_veg: true,
              availability: true,
              category_id: 'cat_wrap',
              image: 'https://images.unsplash.com/photo-1528735602780-2552fd46c7af?w=500&auto=format&fit=crop&q=80'
            },
            {
              _id: 'item_croissant_1',
              name: 'Butter Croissant',
              description: 'A classic, 100% butter croissant with a flaky, golden-brown crust and a soft, airy interior.',
              price: 15,
              is_veg: true,
              availability: true,
              category_id: 'cat_bakery',
              image: 'https://images.unsplash.com/photo-1555507036-ab1f4038808a?w=500&auto=format&fit=crop&q=80'
            }
          ]
        }
        setCafe(demoData.cafe)
        setCategories(demoData.categories)
        setAllItems(demoData.allItems)
        setLoading(false)
        return
      }

      const res = await customerAPI.getCafeMenu(cafeId)
      setCafe(res.data.data.cafe)
      setCategories(res.data.data.categories || [])
      setAllItems(res.data.data.allItems || [])
    } catch (error) {
      if (error.response?.status === 403) {
        setIsUnavailable(true)
      } else {
        toast.error(error.response?.data?.message || 'Failed to load menu')
      }
    } finally {
      setLoading(false)
    }
  }

  const getCartQuantity = (itemId) => {
    const cartItem = cartItems.find(i => i._id === itemId)
    return cartItem ? cartItem.quantity : 0
  }

  const handleAddToCart = (item) => {
    if (item.availability === false) {
      toast.error('Sorry, this dish is currently sold out.')
      return
    }
    addItem(item, cafeId)
    toast.success(`Added ${item.name} 🛒`, {
      id: `cart-add-${item._id}`,
      duration: 1500,
      style: {
        borderRadius: '14px',
        background: '#1c1917',
        color: '#ffffff',
        fontSize: '13px',
        fontWeight: '600',
        padding: '10px 16px',
        boxShadow: '0 8px 20px rgba(0,0,0,0.2)'
      }
    })
  }

  const handleDecreaseQty = (item, currentQty) => {
    if (currentQty <= 1) {
      removeItem(item._id)
      toast('Item removed from cart', {
        id: `cart-remove-${item._id}`,
        duration: 1200,
        icon: '🗑️',
        style: {
          borderRadius: '14px',
          background: '#1c1917',
          color: '#ffffff',
          fontSize: '13px',
          fontWeight: '600'
        }
      })
    } else {
      updateQuantity(item._id, currentQty - 1)
    }
  }

  // Filtered menu items based on Category, Dietary, and Live Search
  const filteredItems = useMemo(() => {
    let list = activeCategory === 'all' 
      ? allItems 
      : (categories.find(c => c._id === activeCategory)?.items || [])

    if (dietaryFilter === 'veg') {
      list = list.filter(item => item.is_veg === true)
    } else if (dietaryFilter === 'non-veg') {
      list = list.filter(item => item.is_veg === false)
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim()
      list = list.filter(item => 
        item.name.toLowerCase().includes(q) || 
        (item.description && item.description.toLowerCase().includes(q))
      )
    }

    return list
  }, [allItems, categories, activeCategory, dietaryFilter, searchQuery])

  // Category counts computed for category tabs
  const getCategoryCount = (catId) => {
    if (catId === 'all') {
      if (dietaryFilter === 'veg') return allItems.filter(i => i.is_veg === true).length
      if (dietaryFilter === 'non-veg') return allItems.filter(i => i.is_veg === false).length
      return allItems.length
    }
    const cat = categories.find(c => c._id === catId)
    if (!cat) return 0
    if (dietaryFilter === 'veg') return cat.items.filter(i => i.is_veg === true).length
    if (dietaryFilter === 'non-veg') return cat.items.filter(i => i.is_veg === false).length
    return cat.items.length
  }

  if (isUnavailable) {
    return (
      <div style={{ padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '80vh', textAlign: 'center' }}>
        <div style={{ width: 84, height: 84, borderRadius: '50%', background: 'rgba(239, 68, 68, 0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 20 }}>
          <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
        </div>
        <h2 style={{ fontSize: 24, fontWeight: 900, color: 'var(--text-primary)', marginBottom: 8, fontFamily: "'Outfit', sans-serif" }}>
          Menu Temporarily Offline
        </h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: 15, maxWidth: 320, lineHeight: 1.5, margin: 0 }}>
          This restaurant's digital ordering system is currently unavailable. Please ask a server or check back later!
        </p>
      </div>
    )
  }

  if (loading) {
    return (
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16, animation: 'fadeIn 0.3s ease' }}>
        {/* Café Header Skeleton */}
        <div style={{ height: 160, borderRadius: 28, background: 'var(--border-light)', animation: 'pulseCard 1.5s ease infinite' }} />
        
        {/* Search Bar Skeleton */}
        <div style={{ height: 46, borderRadius: 16, background: 'var(--border-light)', animation: 'pulseCard 1.5s ease infinite' }} />
        
        {/* Category Pills Skeleton */}
        <div style={{ display: 'flex', gap: 10, overflowX: 'hidden' }}>
          {[90, 110, 85, 100].map((w, i) => (
            <div key={i} style={{ height: 38, width: w, borderRadius: 20, background: 'var(--border-light)', flexShrink: 0, animation: 'pulseCard 1.5s ease infinite' }} />
          ))}
        </div>
        
        {/* Food Cards Grid Skeleton */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          {[...Array(6)].map((_, i) => (
            <div key={i} style={{ height: 230, borderRadius: 18, background: 'var(--border-light)', animation: 'pulseCard 1.5s ease infinite' }} />
          ))}
        </div>
        <style>{`@keyframes pulseCard { 0%, 100% { opacity: 0.8; } 50% { opacity: 0.35; } }`}</style>
      </div>
    )
  }

  if (!cafe) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '80vh', padding: 24 }}>
        <div style={{ textAlign: 'center' }}>
          <span style={{ fontSize: 44, opacity: 0.6, display: 'block', marginBottom: 12 }}>🏪</span>
          <h2 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-primary)', margin: '0 0 8px', fontFamily: "'Outfit', sans-serif" }}>Restaurant Not Found</h2>
          <p style={{ fontSize: 14, color: 'var(--text-secondary)', margin: 0 }}>The QR code or restaurant link is invalid or no longer active.</p>
        </div>
      </div>
    )
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-main)' }}>
      <div style={{ animation: 'fadeIn 0.35s ease' }}>
      
        {/* ── Premium Restaurant Header ── */}
        <RestaurantHeader 
          cafe={cafe} 
          tableNumber={tableNumber} 
          allItems={allItems} 
        />

        {/* ── Search Bar ── */}
        <div style={{ padding: '0 16px 12px' }}>
          <div style={{ position: 'relative' }}>
            <svg 
              style={{ position: 'absolute', left: 18, top: '50%', transform: 'translateY(-50%)', color: '#9CA3AF', pointerEvents: 'none' }} 
              width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round"
            >
              <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
            <input
              type="text"
              placeholder="Search your favorite dishes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                width: '100%',
                padding: '13px 40px 13px 48px',
                borderRadius: 9999,
                border: '1px solid #ECE7E0',
                background: '#FFFFFF',
                color: '#1C1917',
                fontSize: 14,
                fontWeight: 500,
                outline: 'none',
                boxSizing: 'border-box',
                boxShadow: '0 2px 8px rgba(28, 25, 23, 0.03)',
                transition: 'all 0.2s ease',
                fontFamily: "'Inter', sans-serif"
              }}
              onFocus={e => { e.target.style.borderColor = '#E87536'; e.target.style.boxShadow = '0 0 0 3px rgba(232, 117, 54, 0.12)' }}
              onBlur={e => { e.target.style.borderColor = '#ECE7E0'; e.target.style.boxShadow = '0 2px 8px rgba(28, 25, 23, 0.03)' }}
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                style={{
                  position: 'absolute',
                  right: 14,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 22,
                  height: 22,
                  borderRadius: '50%',
                  background: '#E7E5E4',
                  border: 'none',
                  color: '#57534E',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 12,
                  fontWeight: 800,
                  cursor: 'pointer'
                }}
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* ── Category Horizontal Tabs ── */}
        <div style={{ 
          overflowX: 'auto', 
          padding: '0 16px 14px', 
          scrollbarWidth: 'none', 
          WebkitOverflowScrolling: 'touch',
          display: 'flex',
          gap: 9,
          alignItems: 'center'
        }}>
          {/* All Category Pill */}
          <button
            onClick={() => setActiveCategory('all')}
            style={{
              padding: '9px 20px',
              borderRadius: 9999,
              border: 'none',
              fontSize: 13.5,
              fontWeight: 700,
              cursor: 'pointer',
              transition: 'all 0.2s ease',
              whiteSpace: 'nowrap',
              background: activeCategory === 'all' ? '#E87536' : '#F5EFEB',
              color: activeCategory === 'all' ? '#FFFFFF' : '#292524',
              boxShadow: activeCategory === 'all' ? '0 3px 10px rgba(232, 117, 54, 0.28)' : 'none',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              flexShrink: 0
            }}
          >
            <span>All</span>
          </button>

          {/* Each Category */}
          {categories.map(cat => {
            const active = activeCategory === cat._id
            return (
              <button
                key={cat._id}
                onClick={() => setActiveCategory(cat._id)}
                style={{
                  padding: '9px 18px',
                  borderRadius: 9999,
                  border: active ? 'none' : '1px solid #ECE7E0',
                  fontSize: 13.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  transition: 'all 0.2s ease',
                  whiteSpace: 'nowrap',
                  background: active ? '#E87536' : '#F5EFEB',
                  color: active ? '#FFFFFF' : '#292524',
                  boxShadow: active ? '0 3px 10px rgba(232, 117, 54, 0.28)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  flexShrink: 0
                }}
              >
                <span>{formatCategoryName(cat.name)}</span>
              </button>
            )
          })}
        </div>

        {/* ── Food Items List (Single-Column Wide Cards matching reference design) ── */}
        <div style={{ padding: '0 16px 24px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {filteredItems.map((item, i) => {
              const qty = getCartQuantity(item._id)
              const isOut = item.availability === false

              return (
                <div 
                  key={item._id} 
                  style={{
                    background: '#FFFFFF', 
                    border: '1px solid #ECE7E0', 
                    borderRadius: 20, 
                    padding: 12,
                    display: 'flex', 
                    alignItems: 'center',
                    gap: 12,
                    animation: `cardAppear 0.28s ease ${Math.min(i * 0.03, 0.4)}s both`, 
                    position: 'relative', 
                    boxShadow: '0 2px 10px rgba(28, 25, 23, 0.03)',
                    opacity: isOut ? 0.72 : 1,
                    transition: 'transform 0.2s ease, box-shadow 0.2s ease',
                    boxSizing: 'border-box',
                    width: '100%'
                  }}
                >
                  {/* Food Image Container */}
                  <div style={{ 
                    width: 96, 
                    height: 96, 
                    borderRadius: 14,
                    background: '#F5EFEB', 
                    position: 'relative', 
                    overflow: 'hidden',
                    flexShrink: 0
                  }}>
                    {item.image ? (
                      <img 
                        src={item.image} 
                        alt={item.name} 
                        loading="lazy"
                        style={{ 
                          width: '100%', 
                          height: '100%', 
                          objectFit: 'cover', 
                          borderRadius: 14,
                          filter: isOut ? 'grayscale(100%) opacity(0.55)' : 'none',
                          transition: 'transform 0.3s ease'
                        }} 
                      />
                    ) : (
                      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#A8A29E' }}>
                        <UtensilsCrossed size={32} />
                      </div>
                    )}

                    {/* Small Leaf Badge for Veg (Matching reference bottom-left badge) */}
                    {item.is_veg && (
                      <div 
                        title="Vegetarian"
                        style={{
                          position: 'absolute',
                          bottom: 5,
                          left: 5,
                          width: 20,
                          height: 20,
                          borderRadius: '50%',
                          background: '#FFFFFF',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          boxShadow: '0 2px 6px rgba(0,0,0,0.18)',
                          zIndex: 2
                        }}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#16A34A" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M11 20A7 7 0 0 1 4 13C4 7 10 3 20 3c0 10-4 16-11 17z" />
                          <path d="M11 20v-7" />
                        </svg>
                      </div>
                    )}

                    {/* Sold Out Ribbon */}
                    {isOut && (
                      <div style={{ 
                        position: 'absolute', 
                        inset: 0, 
                        background: 'rgba(0, 0, 0, 0.45)', 
                        display: 'flex', 
                        alignItems: 'center', 
                        justifyContent: 'center',
                        zIndex: 3,
                        borderRadius: 16
                      }}>
                        <span style={{ 
                          padding: '3px 8px', 
                          borderRadius: 6, 
                          background: '#EF4444', 
                          color: '#FFFFFF', 
                          fontSize: 10, 
                          fontWeight: 800, 
                          letterSpacing: '0.5px',
                          textTransform: 'uppercase'
                        }}>
                          Sold Out
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Card Content */}
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignSelf: 'stretch', justifyContent: 'space-between' }}>
                    
                    {/* Top Row: Dish Name & Veg/Non-Veg Mark */}
                    <div>
                      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                        <h3 style={{ 
                          fontSize: 16, 
                          fontWeight: 800, 
                          margin: 0, 
                          color: '#1C1917', 
                          lineHeight: 1.25, 
                          fontFamily: "'Inter', sans-serif"
                        }}>
                          {item.name}
                        </h3>

                        {/* FSSAI Standard Veg / Non-Veg Indicator */}
                        <div 
                          title={item.is_veg ? 'Vegetarian' : 'Non-Vegetarian'}
                          style={{ 
                            width: 16, 
                            height: 16, 
                            borderRadius: 3, 
                            background: '#FFFFFF', 
                            display: 'flex', 
                            alignItems: 'center', 
                            justifyContent: 'center', 
                            border: `1.5px solid ${item.is_veg ? '#16A34A' : '#DC2626'}`,
                            flexShrink: 0,
                            marginTop: 1
                          }}
                        >
                          {item.is_veg ? (
                            <div style={{ width: 6.5, height: 6.5, borderRadius: '50%', background: '#16A34A' }} />
                          ) : (
                            <div style={{ width: 0, height: 0, borderLeft: '3.5px solid transparent', borderRight: '3.5px solid transparent', borderBottom: '6px solid #DC2626' }} />
                          )}
                        </div>
                      </div>

                      {/* Description */}
                      <p style={{ 
                        fontSize: 12.5, 
                        color: '#78716C', 
                        margin: '4px 0 0', 
                        lineHeight: 1.35,
                        display: '-webkit-box', 
                        WebkitLineClamp: 2, 
                        WebkitBoxOrient: 'vertical', 
                        overflow: 'hidden' 
                      }}>
                        {item.description || 'Freshly prepared with authentic ingredients.'}
                      </p>
                    </div>

                    {/* Bottom Row: Price & Add / Stepper */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 10 }}>
                      <span style={{ 
                        fontSize: 18, 
                        fontWeight: 900, 
                        color: isOut ? '#9CA3AF' : '#1C1917', 
                        fontFamily: "'Inter', sans-serif", 
                        fontVariantNumeric: 'tabular-nums'
                      }}>
                        ₹{item.price}
                      </span>

                      {/* Action Button */}
                      {isOut ? (
                        <button 
                          disabled 
                          aria-label="Item sold out"
                          style={{ 
                            height: 36, 
                            padding: '0 16px', 
                            borderRadius: 9999, 
                            border: '1px solid #E5E7EB', 
                            background: '#F3F4F6', 
                            color: '#9CA3AF', 
                            fontSize: 12, 
                            fontWeight: 700, 
                            cursor: 'not-allowed'
                          }}
                        >
                          Sold Out
                        </button>
                      ) : qty > 0 ? (
                        <div style={{ 
                          display: 'flex', 
                          alignItems: 'center', 
                          background: '#E87536', 
                          borderRadius: 9999, 
                          padding: '3px 6px', 
                          color: '#FFFFFF',
                          boxShadow: '0 3px 10px rgba(232, 117, 54, 0.28)'
                        }}>
                          <button 
                            onClick={() => handleDecreaseQty(item, qty)} 
                            aria-label={`Decrease ${item.name} quantity`}
                            style={{ 
                              width: 28, 
                              height: 28, 
                              borderRadius: '50%', 
                              border: 'none', 
                              background: 'rgba(255, 255, 255, 0.22)', 
                              color: '#FFFFFF', 
                              fontSize: 16, 
                              fontWeight: 900, 
                              display: 'flex', 
                              alignItems: 'center', 
                              justifyContent: 'center', 
                              cursor: 'pointer',
                              lineHeight: 1
                            }}
                          >
                            −
                          </button>
                          
                          <span style={{ 
                            fontSize: 13, 
                            fontWeight: 800, 
                            color: '#FFFFFF', 
                            minWidth: 24, 
                            textAlign: 'center',
                            fontVariantNumeric: 'tabular-nums' 
                          }}>
                            {qty}
                          </span>
                          
                          <button 
                            onClick={() => updateQuantity(item._id, qty + 1)} 
                            aria-label={`Increase ${item.name} quantity`}
                            style={{ 
                              width: 28, 
                              height: 28, 
                              borderRadius: '50%', 
                              border: 'none', 
                              background: 'rgba(255, 255, 255, 0.22)', 
                              color: '#FFFFFF', 
                              fontSize: 15, 
                              fontWeight: 900, 
                              display: 'flex', 
                              alignItems: 'center', 
                              justifyContent: 'center', 
                              cursor: 'pointer' 
                            }}
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <button 
                          onClick={() => handleAddToCart(item)} 
                          aria-label={`Add ${item.name} to cart`}
                          style={{ 
                            height: 36, 
                            padding: '0 20px', 
                            borderRadius: 9999, 
                            border: 'none', 
                            background: '#E87536', 
                            color: '#FFFFFF', 
                            fontSize: 13.5, 
                            fontWeight: 700, 
                            cursor: 'pointer',
                            display: 'flex', 
                            alignItems: 'center', 
                            gap: 4, 
                            boxShadow: '0 3px 10px rgba(232, 117, 54, 0.28)',
                            transition: 'all 0.15s ease'
                          }}
                          onMouseEnter={e => e.currentTarget.style.transform = 'scale(1.02)'}
                          onMouseLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                        >
                          Add +
                        </button>
                      )}
                    </div>

                  </div>
                </div>
              )
            })}
          </div>

          {/* Empty Search/Filter State */}
          {filteredItems.length === 0 && !loading && (
            <div style={{ textAlign: 'center', padding: '50px 20px', color: 'var(--text-tertiary)', animation: 'fadeIn 0.3s ease' }}>
              <span style={{ fontSize: 40, display: 'block', marginBottom: 10, opacity: 0.6 }}>🔍</span>
              <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 6px' }}>No dishes found</p>
              <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 16px' }}>
                {searchQuery ? `We couldn't find anything matching "${searchQuery}"` : 'No dishes available in this selection.'}
              </p>
              {(searchQuery || dietaryFilter !== 'all' || activeCategory !== 'all') && (
                <button
                  onClick={() => { setSearchQuery(''); setDietaryFilter('all'); setActiveCategory('all'); }}
                  style={{
                    padding: '8px 18px',
                    borderRadius: 12,
                    border: '1px solid var(--border-medium)',
                    background: 'var(--bg-card)',
                    color: 'var(--text-primary)',
                    fontSize: 13,
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Reset Filters
                </button>
              )}
            </div>
          )}
        </div>

        <style>{`
          @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
          @keyframes cardAppear { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
        `}</style>
      </div>
    </div>
  )
}

export default CustomerMenu
