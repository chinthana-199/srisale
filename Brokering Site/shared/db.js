// ================================================================
// ශ්‍රී Sale — Shared Database Layer (localStorage)
// Used by: Buyer Site, Seller Portal, Admin Panel
// ================================================================

const DB = {
  KEYS: {
    ADS: 'srisale_ads',
    USERS: 'srisale_users',
    CATEGORIES: 'srisale_categories',
    SESSION: 'srisale_session',
    MESSAGES: 'srisale_messages',
    SETTINGS: 'srisale_settings'
  },

  // ── Core get/set ─────────────────────────────────────────────
  _get(key) { try { return JSON.parse(localStorage.getItem(key)) || []; } catch { return []; } },
  _set(key, v) { localStorage.setItem(key, JSON.stringify(v)); },

  // ── ADS ──────────────────────────────────────────────────────
  getAds()         { return this._get(this.KEYS.ADS); },
  setAds(ads)      { this._set(this.KEYS.ADS, ads); },
  getActiveAds()   { return this.getAds().filter(a => a.status === 'active'); },
  getFeaturedAds() { return this.getAds().filter(a => a.status === 'active' && a.isFeatured); },
  getAdById(id)    { return this.getAds().find(a => a.id === id) || null; },
  getAdsBySeller(sid) { return this.getAds().filter(a => a.sellerId === sid); },

  addAd(ad) {
    const ads = this.getAds();
    ad.id        = 'ad_' + Date.now() + '_' + Math.random().toString(36).substr(2,5);
    ad.createdAt = new Date().toISOString();
    ad.updatedAt = new Date().toISOString();
    ad.views     = 0;
    ad.status    = 'pending';
    ad.isFeatured = false;
    ads.unshift(ad);
    this.setAds(ads);
    return ad;
  },

  updateAd(id, updates) {
    const ads = this.getAds();
    const i = ads.findIndex(a => a.id === id);
    if (i < 0) return null;
    ads[i] = { ...ads[i], ...updates, updatedAt: new Date().toISOString() };
    this.setAds(ads);
    return ads[i];
  },

  deleteAd(id) { this.setAds(this.getAds().filter(a => a.id !== id)); },

  incrementViews(id) {
    const ad = this.getAdById(id);
    if (ad) this.updateAd(id, { views: (ad.views || 0) + 1 });
  },

  // ── USERS ─────────────────────────────────────────────────────
  getUsers()          { return this._get(this.KEYS.USERS); },
  setUsers(u)         { this._set(this.KEYS.USERS, u); },
  getUserById(id)     { return this.getUsers().find(u => u.id === id) || null; },
  getUserByEmail(e)   { return this.getUsers().find(u => u.email === e.toLowerCase()) || null; },

  // Returns the roles[] array for a user, falling back to [role] for old data
  getRoles(user) { return user.roles || [user.role]; },
  hasRole(user, role) { return this.getRoles(user).includes(role); },

  addUser(user) {
    const users   = this.getUsers();
    const newRole = user.role;
    const existing = users.find(u => u.email === user.email.toLowerCase());

    if (existing) {
      // ── Email already exists ─────────────────────────────────
      if (existing.role === 'admin') {
        return { error: 'This email belongs to an admin account.' };
      }
      if (existing.password !== user.password) {
        return { error: 'wrongPassword' }; // Caller handles messaging
      }
      const existingRoles = this.getRoles(existing);
      if (existingRoles.includes(newRole)) {
        return { error: 'alreadyHasRole' }; // Caller handles messaging
      }
      // Merge the new role in
      existingRoles.push(newRole);
      const updates = {
        roles: existingRoles,
        // Merge any extra seller fields if upgrading
        ...(newRole === 'seller' ? {
          shopName:         user.shopName         || existing.shopName,
          businessCategory: user.businessCategory || existing.businessCategory,
        } : {}),
        // Keep phone / location if not already set
        phone:    user.phone    || existing.phone,
        location: user.location || existing.location,
      };
      const i = users.findIndex(u => u.id === existing.id);
      users[i] = { ...existing, ...updates };
      this.setUsers(users);
      return { ...users[i], _merged: true };
    }

    // ── Brand new user ───────────────────────────────────────
    user.id         = 'usr_' + Date.now();
    user.email      = user.email.toLowerCase();
    user.createdAt  = new Date().toISOString();
    user.isActive   = true;
    user.isVerified = false;
    user.roles      = [newRole]; // initialise roles array
    users.push(user);
    this.setUsers(users);
    return user;
  },

  updateUser(id, updates) {
    const users = this.getUsers();
    const i = users.findIndex(u => u.id === id);
    if (i < 0) return null;
    users[i] = { ...users[i], ...updates };
    this.setUsers(users);
    return users[i];
  },

  // portalRole: the role context for this login ('buyer'|'seller'|'admin')
  login(email, password, portalRole) {
    const u = this.getUserByEmail(email);
    if (!u)                  return { error: 'No account found with this email' };
    if (u.password !== password) return { error: 'Incorrect password' };
    if (!u.isActive)         return { error: 'Account has been suspended' };

    const roles = this.getRoles(u);

    // If a specific portal role is requested, verify the user has it
    if (portalRole && portalRole !== 'admin') {
      if (!roles.includes(portalRole)) {
        return { error: `noRole:${portalRole}` }; // Caller handles messaging
      }
    }
    // Admin can access any portal
    if (portalRole === 'admin' && !roles.includes('admin')) {
      return { error: 'Access denied. Admin credentials required.' };
    }

    // Set session: use portalRole as the active role, else keep primary role
    const activeRole = portalRole || (roles.includes('admin') ? 'admin' : roles[0]);
    this.setSession({ ...u, role: activeRole });
    return { ...u, role: activeRole };
  },

  // Google OAuth sign-in — finds or creates user, merges roles if needed
  loginWithGoogle(googleProfile, portalRole) {
    const role  = portalRole || 'buyer';
    const email = googleProfile.email.toLowerCase();
    let user = this.getUserByEmail(email);

    if (user) {
      if (this.hasRole(user, 'admin') && role !== 'admin') {
        return { error: 'This Google account belongs to an admin. Use the admin portal.' };
      }
      if (!user.isActive) return { error: 'Account has been suspended.' };
      // Merge role if user doesn't have it yet
      const roles = this.getRoles(user);
      if (!roles.includes(role)) roles.push(role);
      this.updateUser(user.id, {
        roles,
        googleAuth: true,
        avatar: googleProfile.avatar || user.avatar,
        name:   user.name || googleProfile.name,
      });
      user = this.getUserById(user.id);
    } else {
      // Brand new Google user
      const result = this.addUser({
        name:      googleProfile.name,
        email:     email,
        avatar:    googleProfile.avatar || '',
        googleAuth:true,
        role,
        phone:     '',
        password:  'google_oauth_' + Math.random().toString(36).substr(2, 10),
      });
      if (result.error) return result;
      user = result;
    }

    const activeRole = role;
    this.setSession({ ...user, role: activeRole });
    return { ...user, role: activeRole };
  },

  // ── COMMISSION POLICY ─────────────────────────────────────────
  hasAcceptedCommissionPolicy(userId) {
    return localStorage.getItem(`srisale_comm_policy_${userId}`) === '1';
  },
  acceptCommissionPolicy(userId) {
    localStorage.setItem(`srisale_comm_policy_${userId}`, '1');
  },

  // ── SESSION ───────────────────────────────────────────────────
  getSession() { try { return JSON.parse(localStorage.getItem(this.KEYS.SESSION)); } catch { return null; } },
  setSession(u) {
    const s = { ...u }; delete s.password;
    localStorage.setItem(this.KEYS.SESSION, JSON.stringify(s));
  },
  clearSession() { localStorage.removeItem(this.KEYS.SESSION); },
  isLoggedIn()   { return !!this.getSession(); },

  requireAuth(role, loginUrl) {
    const s = this.getSession();
    if (!s) { window.location.href = loginUrl; return false; }
    const roles = this.getRoles(s);
    if (!roles.includes(role)) { window.location.href = loginUrl; return false; }
    return true;
  },

  // ── CATEGORIES ────────────────────────────────────────────────
  getCategories() { return this._get(this.KEYS.CATEGORIES); },
  setCategories(c) { this._set(this.KEYS.CATEGORIES, c); },
  getCategoryById(id) { return this.getCategories().find(c => c.id === id) || null; },

  // ── MESSAGES ──────────────────────────────────────────────────
  getMessages()  { return this._get(this.KEYS.MESSAGES); },
  setMessages(m) { this._set(this.KEYS.MESSAGES, m); },

  addMessage(msg) {
    const msgs = this.getMessages();
    msg.id = 'msg_' + Date.now();
    msg.createdAt = new Date().toISOString();
    msg.isRead = false;
    msgs.push(msg);
    this.setMessages(msgs);
    return msg;
  },

  getMessagesBySeller(sid) { return this.getMessages().filter(m => m.sellerId === sid); },
  getMessagesByAd(adId)    { return this.getMessages().filter(m => m.adId === adId); },
  markMessageRead(id)      {
    const msgs = this.getMessages();
    const i = msgs.findIndex(m => m.id === id);
    if (i >= 0) { msgs[i].isRead = true; this.setMessages(msgs); }
  },

  // ── WISHLIST ──────────────────────────────────────────────────
  getWishlist(uid) {
    try { return JSON.parse(localStorage.getItem('srisale_wl_' + uid)) || []; } catch { return []; }
  },
  toggleWishlist(uid, adId) {
    let wl = this.getWishlist(uid);
    wl = wl.includes(adId) ? wl.filter(id => id !== adId) : [...wl, adId];
    localStorage.setItem('srisale_wl_' + uid, JSON.stringify(wl));
    return wl;
  },

  // ── SEARCH ────────────────────────────────────────────────────
  searchAds(query = '', filters = {}) {
    let ads = this.getAds().filter(a => a.status === 'active');
    if (query) {
      const q = query.toLowerCase();
      ads = ads.filter(a =>
        a.title.toLowerCase().includes(q) ||
        (a.description || '').toLowerCase().includes(q) ||
        (a.location || '').toLowerCase().includes(q)
      );
    }
    if (filters.category)    ads = ads.filter(a => a.category === filters.category);
    if (filters.subcategory) ads = ads.filter(a => a.subcategory === filters.subcategory);
    if (filters.location)    ads = ads.filter(a => (a.location||'').toLowerCase().includes(filters.location.toLowerCase()));
    if (filters.condition)   ads = ads.filter(a => a.condition === filters.condition);
    if (filters.minPrice)    ads = ads.filter(a => (a.price||0) >= +filters.minPrice);
    if (filters.maxPrice)    ads = ads.filter(a => (a.price||0) <= +filters.maxPrice);
    const sort = filters.sort || 'featured';
    if (sort === 'price_asc')  ads.sort((a,b) => (a.price||0)-(b.price||0));
    else if (sort === 'price_desc') ads.sort((a,b) => (b.price||0)-(a.price||0));
    else if (sort === 'oldest') ads.sort((a,b) => new Date(a.createdAt)-new Date(b.createdAt));
    else ads.sort((a,b) => {
      if (a.isFeatured && !b.isFeatured) return -1;
      if (!a.isFeatured && b.isFeatured) return 1;
      return new Date(b.createdAt)-new Date(a.createdAt);
    });
    return ads;
  },

  // ── STATS ─────────────────────────────────────────────────────
  getStats() {
    const ads   = this.getAds();
    const users = this.getUsers();
    const msgs  = this.getMessages();
    return {
      totalAds:      ads.length,
      activeAds:     ads.filter(a => a.status === 'active').length,
      pendingAds:    ads.filter(a => a.status === 'pending').length,
      rejectedAds:   ads.filter(a => a.status === 'rejected').length,
      featuredAds:   ads.filter(a => a.isFeatured).length,
      totalSellers:  users.filter(u => this.hasRole(u,'seller')).length,
      totalBuyers:   users.filter(u => this.hasRole(u,'buyer')).length,
      totalMessages: msgs.length,
      unreadMessages:msgs.filter(m => !m.isRead).length
    };
  },

  // ── UTILITIES ─────────────────────────────────────────────────
  formatPrice(price, type) {
    if (!price || price === 0) return 'Negotiable';
    const p = 'Rs. ' + parseInt(price).toLocaleString('en-LK');
    if (type === 'month') return p + ' /month';
    if (type === 'year')  return p + ' /year';
    return p;
  },

  timeAgo(date) {
    const s = Math.floor((Date.now() - new Date(date)) / 1000);
    if (s < 60)    return 'Just now';
    if (s < 3600)  return Math.floor(s/60)    + ' min ago';
    if (s < 86400) return Math.floor(s/3600)  + ' hours ago';
    if (s < 604800)return Math.floor(s/86400) + ' days ago';
    return new Date(date).toLocaleDateString('en-LK');
  },

  genId() { return Date.now().toString(36) + Math.random().toString(36).substr(2); },

  // ── SEED DATA ─────────────────────────────────────────────────
  seed() {
    // Categories
    if (!this.getCategories().length) {
      this.setCategories([
        { id:'vehicles',          name:'Vehicles',           icon:'🚗', color:'#3b82f6', subcategories:['Cars','Motorbikes & Scooters','Three Wheelers','Trucks & Lorries','Vans & SUVs','Auto Parts & Accessories','Auto Services','Boats'] },
        { id:'property',          name:'Property',           icon:'🏠', color:'#10b981', subcategories:['Houses For Sale','House Rentals','Apartments For Sale','Apartment Rentals','Land For Sale','Commercial Property','Short Term Rentals','Room Rentals'] },
        { id:'electronics',       name:'Electronics',        icon:'💻', color:'#8b5cf6', subcategories:['Computers & Laptops','TVs & Home Theater','Audio & Speakers','Cameras','Gaming','Smart Devices','Printers','Other Electronics'] },
        { id:'mobiles',           name:'Mobiles',            icon:'📱', color:'#06b6d4', subcategories:['Apple iPhone','Samsung','Xiaomi','Oppo','Huawei','Nokia','Mobile Accessories','Other Brands'] },
        { id:'services',          name:'Services',           icon:'🔧', color:'#f59e0b', subcategories:['Cleaning','Electrical & Plumbing','Construction','Photography','IT Services','Event Planning','Beauty & Wellness','Other Services'] },
        { id:'jobs',              name:'Jobs',               icon:'💼', color:'#ef4444', subcategories:['Sales & Marketing','IT & Technology','Finance & Accounting','Healthcare','Construction','Hospitality','Education & Training','Driver & Logistics'] },
        { id:'home-garden',       name:'Home & Garden',      icon:'🛋️', color:'#84cc16', subcategories:['Furniture','Kitchen & Dining','Bedroom','Garden & Outdoor','Home Appliances','Decor','DIY & Tools','Lighting'] },
        { id:'fashion-beauty',    name:'Fashion & Beauty',   icon:'👗', color:'#ec4899', subcategories:["Men's Clothing","Women's Clothing","Kids' Clothing","Shoes","Bags & Accessories","Jewelry & Watches","Beauty & Skincare","Perfumes"] },
        { id:'animals',           name:'Animals & Pets',     icon:'🐾', color:'#f97316', subcategories:['Dogs','Cats','Birds','Fish & Aquarium','Livestock','Pet Accessories','Pet Services','Other Animals'] },
        { id:'business-industry', name:'Business & Industry',icon:'🏭', color:'#64748b', subcategories:['Business For Sale','Industrial Equipment','Office Supplies','Food & Catering','Medical Equipment','Agricultural Equipment','Transport & Logistics','Other'] },
        { id:'education',         name:'Education',          icon:'📚', color:'#0ea5e9', subcategories:['Books','Musical Instruments','Courses & Classes','School Supplies','E-Learning','Language Learning','Professional Training'] },
        { id:'agriculture',       name:'Agriculture',        icon:'🌿', color:'#22c55e', subcategories:['Seeds & Plants','Fertilizers','Farm Equipment','Livestock & Poultry','Crops & Produce','Irrigation','Agricultural Land'] }
      ]);
    }

    // Admin user
    if (!this.getUsers().length) {
      this._set(this.KEYS.USERS, [{
        id:'admin_001', name:'Admin', email:'admin@srisale.lk',
        phone:'0112350350', password:'admin123',
        role:'admin', roles:['admin'], isVerified:true, isActive:true,
        createdAt: new Date().toISOString()
      }]);
    }

    // Sample ads
    if (!this.getAds().length) {
      const now = Date.now();
      this._set(this.KEYS.ADS, [
        { id:'ad_s1', title:'Toyota Axio 2018 - Excellent Condition', description:'Well maintained Toyota Axio 2018. Full service history. 78,000 km. Non-accident. Single owner. All documents up to date.', category:'vehicles', subcategory:'Cars', price:8500000, condition:'used', location:'Colombo', images:[], sellerId:'seller_s1', sellerName:'AutoMart LK', sellerPhone:'0771234567', status:'active', isFeatured:true,  views:245, createdAt:new Date(now-2*3600000).toISOString(), updatedAt:new Date().toISOString() },
        { id:'ad_s2', title:'iPhone 15 Pro Max 256GB - Brand New', description:'Brand new sealed box iPhone 15 Pro Max 256GB in Natural Titanium. Apple Sri Lanka warranty. Free case included.', category:'mobiles', subcategory:'Apple iPhone', price:285000, condition:'new', location:'Nugegoda', images:[], sellerId:'seller_s2', sellerName:'TechZone LK', sellerPhone:'0712345678', status:'active', isFeatured:true,  views:189, createdAt:new Date(now-5*3600000).toISOString(), updatedAt:new Date().toISOString() },
        { id:'ad_s3', title:'3BR Apartment For Rent - Rajagiriya', description:'Luxury 3-bedroom apartment, fully furnished. 2 bathrooms, balcony with city view, parking, 24h security.', category:'property', subcategory:'Apartment Rentals', price:120000, priceType:'month', condition:'new', location:'Rajagiriya', images:[], sellerId:'seller_s3', sellerName:'Prime Properties', sellerPhone:'0779876543', status:'active', isFeatured:true,  views:312, createdAt:new Date(now-1*3600000).toISOString(), updatedAt:new Date().toISOString() },
        { id:'ad_s4', title:'Samsung 65" QLED 4K Smart TV 2023', description:'Samsung 65-inch QLED 4K Smart TV. Crystal clear picture, built-in streaming, voice control. Original box with warranty.', category:'electronics', subcategory:'TVs & Home Theater', price:195000, condition:'new', location:'Kandy', images:[], sellerId:'seller_s2', sellerName:'ElectroHub', sellerPhone:'0811234567', status:'active', isFeatured:false, views:87,  createdAt:new Date(now-24*3600000).toISOString(), updatedAt:new Date().toISOString() },
        { id:'ad_s5', title:'Honda CBR 150R 2022 - 12,000 km', description:'Honda CBR 150R sports bike, 2022 model, 12,000 km. Perfect condition, recent service done. Original papers.', category:'vehicles', subcategory:'Motorbikes & Scooters', price:785000, condition:'used', location:'Gampaha', images:[], sellerId:'seller_s1', sellerName:'MotoKing', sellerPhone:'0334567890', status:'active', isFeatured:false, views:156, createdAt:new Date(now-12*3600000).toISOString(), updatedAt:new Date().toISOString() },
        { id:'ad_s6', title:'Sales Executive Vacancy - Colombo (Urgent)', description:'Leading FMCG company urgently seeking experienced Sales Executive. 2+ years experience required. Attractive salary + commission.', category:'jobs', subcategory:'Sales & Marketing', price:65000, priceType:'month', condition:'new', location:'Colombo', images:[], sellerId:'seller_s3', sellerName:'HR Solutions LK', sellerPhone:'0112233445', status:'active', isFeatured:false, views:423, createdAt:new Date(now-3*3600000).toISOString(), updatedAt:new Date().toISOString() },
        { id:'ad_s7', title:'German Shepherd Puppies - Pure Breed', description:'Beautiful pure breed German Shepherd puppies, vaccinated and dewormed. Health certificate available.', category:'animals', subcategory:'Dogs', price:85000, condition:'new', location:'Galle', images:[], sellerId:'seller_s3', sellerName:'Pet World LK', sellerPhone:'0912345678', status:'active', isFeatured:false, views:201, createdAt:new Date(now-6*3600000).toISOString(), updatedAt:new Date().toISOString() },
        { id:'ad_s8', title:'10 Perch Land For Sale - Piliyandala', description:'10 perch land, prime location near main road. Clear documents. Electricity and water available. Great investment.', category:'property', subcategory:'Land For Sale', price:4500000, condition:'new', location:'Piliyandala', images:[], sellerId:'seller_s1', sellerName:'Lanka Land Brokers', sellerPhone:'0776543210', status:'active', isFeatured:false, views:134, createdAt:new Date(now-48*3600000).toISOString(), updatedAt:new Date().toISOString() },
        { id:'ad_s9', title:'MacBook Pro M3 14" - Like New', description:'MacBook Pro M3 chip, 14 inch, 16GB RAM, 512GB SSD. Only 2 months used. Full box with accessories.', category:'electronics', subcategory:'Computers & Laptops', price:395000, condition:'used', location:'Colombo', images:[], sellerId:'seller_s2', sellerName:'TechZone LK', sellerPhone:'0712345678', status:'active', isFeatured:false, views:267, createdAt:new Date(now-8*3600000).toISOString(), updatedAt:new Date().toISOString() },
        { id:'ad_s10',title:'House For Sale - Maharagama (15 Perch)', description:'5-bedroom house on 15 perches in Maharagama. Modern kitchen, 3 bathrooms, garage, beautiful garden.', category:'property', subcategory:'Houses For Sale', price:38000000, condition:'used', location:'Maharagama', images:[], sellerId:'seller_s3', sellerName:'Prime Properties', sellerPhone:'0779876543', status:'active', isFeatured:true,  views:521, createdAt:new Date(now-36*3600000).toISOString(), updatedAt:new Date().toISOString() },
        { id:'ad_s11',title:'Pending Ad - Awaiting Approval', description:'This is a sample ad awaiting admin approval. It will appear on the site once approved.', category:'mobiles', subcategory:'Samsung', price:45000, condition:'used', location:'Colombo', images:[], sellerId:'seller_s2', sellerName:'Test Seller', sellerPhone:'0777000000', status:'pending', isFeatured:false, views:0, createdAt:new Date(now-1*3600000).toISOString(), updatedAt:new Date().toISOString() }
      ]);
    }
  }
};

// Auto-seed on first load
DB.seed();
