/**
 * YAS Laptop Service Center - Admin Module
 * Handles admin dashboard with Chart.js statistics and user management
 */

class AdminManager {
    constructor() {
        this.currentUser = null;
        this.userRole = null; // 'admin', 'company', 'hikvision'
        this.currentSection = 'dashboard';
        this.users = [];
        this.requests = [];
        this.orders = [];
        this.products = [];
        this.bulkRequests = [];
        this.companyRequests = [];
        this.charts = {};
        this.currentPage = 1;
        this.itemsPerPage = 10;
        this.autoRefreshInterval = null;
        this.lastSeenRequestId = parseInt(localStorage.getItem('lastSeenRequestId') || '0');
        this.lastSeenBulkRequestId = parseInt(localStorage.getItem('lastSeenBulkRequestId') || '0');
        this.lastSeenCompanyRequestId = parseInt(localStorage.getItem('lastSeenCompanyRequestId') || '0');
        this.lastSeenTodayRequestId = parseInt(localStorage.getItem('lastSeenTodayRequestId') || '0');
        this.newRequestNotifications = [];
        this.unreadNotifications = JSON.parse(localStorage.getItem('unreadNotifications') || '[]');
        this.todayNotifications = JSON.parse(localStorage.getItem('todayNotifications') || '[]');
        this._bulkTodayFilter = null;
        this._companyTodayFilter = null;
        this._bulkSpecialFilter = null;
        this._companySpecialFilter = null;
        this.currentSearchResults = [];
        this.selectedSearchResults = new Set(); // Track selected search results for editing
        this.openBulkAccordions = new Set(); // Track which bulk accordions are open
        this.currentTodayTab = 'all'; // Track current tab in today's requests
    }

    /**
     * Initialize admin dashboard
     */
    async init() {
        try {
            console.log('🔄 AdminManager.init() called');

            // Check if user is already authenticated
            let user = sessionStorage.getItem('YAS_currentUser');
            let role = sessionStorage.getItem('YAS_userRole');

            if (user && role) {
                try {
                    this.currentUser = JSON.parse(user);
                    this.userRole = role;
                    console.log('✅ User loaded from sessionStorage:', this.currentUser.name, 'Role:', this.userRole);

                    // User already authenticated, skip login modal
                    // Update UI and load data
                    this.updateUserUI();
                    console.log('📊 Loading data...');
                    await this.loadData();
                    console.log('✅ Data loaded successfully');
                } catch (e) {
                    console.error('Failed to parse user:', e);
                }
            }

            // No stored user: ask the server whether a staff session is already open
            if (!this.currentUser || !this.userRole) {
                try {
                    const meResponse = await fetch('/api/auth/me');
                    if (meResponse.ok) {
                        const meData = await meResponse.json();
                        const me = meData.user || {};
                        if (me.username) {
                            this.currentUser = { username: me.username, name: me.name || me.username };
                            this.userRole = me.role || 'staff';
                            sessionStorage.setItem('YAS_currentUser', JSON.stringify(this.currentUser));
                            sessionStorage.setItem('YAS_userRole', this.userRole);
                            localStorage.setItem('loggedInStaff', JSON.stringify({
                                name: this.currentUser.name,
                                username: this.currentUser.username,
                                role: this.userRole,
                                loginTime: new Date().toISOString()
                            }));
                            this.updateUserUI();
                            await this.loadData();
                        }
                    }
                } catch (e) {}
            }

            // If no user, show login modal
            if (!this.currentUser || !this.userRole) {
                this.showAdminLoginModal();
            }

            // Update UI with user info if user exists
            if (this.currentUser && this.userRole) {
                this.updateUserUI();
            }

            // Load data if not already loaded
            if (!this.currentUser || !this.userRole) {
                console.log('📊 Loading data...');
                await this.loadData();
                console.log('✅ Data loaded successfully');
            }

            console.log('🔄 Auto-refresh disabled');
            // this.startAutoRefresh(); // Auto-refresh disabled as requested

            console.log('🔔 Initializing notification badge...');
            this.updateNotificationBadge();
            this.updateTodayTotalBadge();
            this.updateCriticalBadge();

            // Close notification dropdown when clicking outside
            document.addEventListener('click', (e) => {
                const dropdown = document.getElementById('notificationDropdown');
                const notificationBtn = document.getElementById('notificationBtn');
                if (dropdown && notificationBtn && !dropdown.contains(e.target) && !notificationBtn.contains(e.target)) {
                    dropdown.style.display = 'none';
                }
            });
            
            console.log('🔗 Setting up sidebar navigation...');
            // Setup sidebar navigation with role-based access
            document.querySelectorAll('.sidebar-nav-link').forEach(link => {
                link.addEventListener('click', async (e) => {
                    e.preventDefault();
                    const section = link.dataset.section;

                    // Check if user has access to this section
                    if (!this.canAccessSection(section)) {
                        toast.error('ليس لديك صلاحية للوصول إلى هذا القسم');
                        return;
                    }

                    await this.switchSection(section);
                });
            });

            console.log('⏹️  Setting up logout button...');
            // Setup logout
            const logoutBtn = document.getElementById('logoutBtn');
            if (logoutBtn) {
                logoutBtn.addEventListener('click', () => this.logout());
            }

            console.log('🔍 Setting up search and filters...');
            // Setup search and filters
            const searchInput = document.getElementById('requestSearch');
            const statusFilter = document.getElementById('statusFilter');
            const brandFilter = document.getElementById('brandFilter');
            const priorityFilter = document.getElementById('priorityFilter');
            const dateFrom = document.getElementById('dateFrom');
            const dateTo = document.getElementById('dateTo');

            if (searchInput) {
                searchInput.addEventListener('input', Utils.debounce(() => {
                    this.currentPage = 1;
                    this.renderRequests();
                }, 300));
            }

            if (statusFilter) {
                statusFilter.addEventListener('change', () => {
                    this.currentPage = 1;
                    this._specialFilter = null; // Clear special filter when manually changing status filter
                    this.renderRequests();
                });
            }

            if (brandFilter) {
                brandFilter.addEventListener('change', () => {
                    this.currentPage = 1;
                    this.renderRequests();
                });
            }

            if (priorityFilter) {
                priorityFilter.addEventListener('change', () => {
                    this.currentPage = 1;
                    this.renderRequests();
                });
            }

            // Close dropdown when clicking outside
            document.addEventListener('click', (event) => {
                const dropdown = document.getElementById('requestStatusDropdown');
                const filterBtn = document.querySelector('.stat-filter-btn');
                if (dropdown && filterBtn) {
                    if (!dropdown.contains(event.target) && !filterBtn.contains(event.target)) {
                        dropdown.style.display = 'none';
                    }
                }
            });

            // Setup bulk requests search and filters
            const bulkSearchInput = document.getElementById('bulkSearchInput');
            const bulkStatusFilter = document.getElementById('bulkStatusFilter');

            if (bulkSearchInput) {
                bulkSearchInput.addEventListener('input', Utils.debounce(() => {
                    this.currentPage = 1;
                    this._bulkTodayFilter = null; // Clear today filter when searching
                    this.renderBulkRequests();
                }, 300));
            }

            if (bulkStatusFilter) {
                bulkStatusFilter.addEventListener('change', () => {
                    this.currentPage = 1;
                    this._bulkTodayFilter = null; // Clear today filter when using regular filter
                    this._bulkSpecialFilter = null; // Clear special filter when manually changing status filter
                    this.renderBulkRequests();
                });
            }

            // Setup company requests search and filters
            const companySearchInput = document.getElementById('companySearchInput');
            const companyStatusFilter = document.getElementById('companyStatusFilter');

            if (companySearchInput) {
                companySearchInput.addEventListener('input', Utils.debounce(() => {
                    this.currentPage = 1;
                    this._companyTodayFilter = null; // Clear today filter when searching
                    this.renderCompanyRequests();
                }, 300));
            }

            if (companyStatusFilter) {
                companyStatusFilter.addEventListener('change', () => {
                    this.currentPage = 1;
                    this._companyTodayFilter = null; // Clear today filter when using regular filter
                    this._companySpecialFilter = null; // Clear special filter when manually changing status filter
                    this.renderCompanyRequests();
                });
            }

            if (dateFrom) {
                dateFrom.addEventListener('change', () => {
                    this.currentPage = 1;
                    this.renderRequests();
                });
            }

            if (dateTo) {
                dateTo.addEventListener('change', () => {
                    this.currentPage = 1;
                    this.renderRequests();
                });
            }

            // Setup critical orders filters
            const criticalSeverityFilter = document.getElementById('criticalSeverityFilter');
            const criticalTypeFilter = document.getElementById('criticalTypeFilter');
            const criticalStatusFilter = document.getElementById('criticalStatusFilter');

            if (criticalSeverityFilter) {
                criticalSeverityFilter.addEventListener('change', () => {
                    this.currentPage = 1;
                    this.renderCriticalOrders();
                });
            }

            if (criticalTypeFilter) {
                criticalTypeFilter.addEventListener('change', () => {
                    this.currentPage = 1;
                    this.renderCriticalOrders();
                });
            }

            if (criticalStatusFilter) {
                criticalStatusFilter.addEventListener('change', () => {
                    this.currentPage = 1;
                    this.renderCriticalOrders();
                });
            }

            // Setup report period selector
            const reportPeriod = document.getElementById('reportPeriod');
            const reportDate = document.getElementById('reportDate');
            const reportDateFrom = document.getElementById('reportDateFrom');
            const reportDateTo = document.getElementById('reportDateTo');

            if (reportPeriod) {
                reportPeriod.addEventListener('change', () => {
                    const period = reportPeriod.value;
                    reportDate.style.display = 'none';
                    reportDateFrom.style.display = 'none';
                    reportDateTo.style.display = 'none';

                    if (period === 'today') {
                        reportDate.value = new Date().toISOString().slice(0, 10);
                    } else if (period === 'yesterday') {
                        const yesterday = new Date();
                        yesterday.setDate(yesterday.getDate() - 1);
                        reportDate.value = yesterday.toISOString().slice(0, 10);
                    } else if (period === 'lastWeek') {
                        const today = new Date();
                        const lastWeek = new Date();
                        lastWeek.setDate(today.getDate() - 7);
                        reportDateFrom.value = lastWeek.toISOString().slice(0, 10);
                        reportDateTo.value = today.toISOString().slice(0, 10);
                        reportDateFrom.style.display = 'block';
                        reportDateTo.style.display = 'block';
                    } else if (period === 'custom') {
                        reportDate.style.display = 'block';
                    }
                });
            }

            // Restore section from URL hash after initialization
            console.log('📑 Restoring section from URL hash...');
            const hash = window.location.hash.replace('#', '');
            if (hash && this.canAccessSection(hash)) {
                console.log('📑 Restoring section:', hash);
                await this.switchSection(hash);
            } else {
                console.log('📑 Switching to default dashboard section...');
                await this.switchSection('dashboard');
            }

            // Handle browser back/forward navigation
            window.addEventListener('hashchange', async () => {
                const newHash = window.location.hash.replace('#', '');
                if (newHash && this.canAccessSection(newHash)) {
                    console.log('📑 Hash changed to:', newHash);
                    await this.switchSection(newHash);
                }
            });

            console.log('✅ Admin dashboard initialized successfully!');

            // Setup global search
            const globalSearchForm = document.getElementById('globalSearchForm');
            if (globalSearchForm) {
                globalSearchForm.addEventListener('submit', (e) => {
                    e.preventDefault();
                    this.performGlobalSearch();
                });
            }

            // Setup today's requests search
            const todaySearchInput = document.getElementById('todaySearchInput');
            if (todaySearchInput) {
                todaySearchInput.addEventListener('input', Utils.debounce(() => {
                    this.showTodayTab(this.currentTodayTab); // Refresh with current search
                }, 300));
            }

            console.log('✅ Admin dashboard initialized successfully!');
        } catch (error) {
            console.error('❌ Error initializing admin dashboard:', error);
            console.error('📋 Error message:', error.message);
            console.error('Stack:', error.stack);
            toast.error('فشل تحميل لوحة التحكم: ' + error.message);
        }
    }

    /**
     * Show admin login modal
     */
    showAdminLoginModal() {
        const modal = document.getElementById('adminLoginModal');
        if (modal) {
            modal.style.display = 'flex';
            console.log('🔐 Admin login modal shown');
        }
    }

    /**
     * Handle admin login
     */
    async handleAdminLogin(e) {
        e.preventDefault();
        const form = e.target;
        const username = form.adminUsername.value.trim();
        const password = form.adminPassword.value.trim();
        const errorMessage = document.getElementById('adminLoginErrorMessage');

        try {
            // The server is the only place a password is checked.
            const response = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password })
            });
            const data = await response.json().catch(() => ({}));

            if (!response.ok || !data.user) {
                if (errorMessage) errorMessage.style.display = 'block';
                toast.error(data.message || 'اسم المستخدم أو كلمة المرور غير صحيحة');
                return;
            }

            this.currentUser = { username: data.user.username, name: data.user.name };
            this.userRole = data.user.role || 'staff';

            sessionStorage.setItem('YAS_currentUser', JSON.stringify(this.currentUser));
            sessionStorage.setItem('YAS_userRole', this.userRole);
            localStorage.setItem('loggedInStaff', JSON.stringify({
                name: this.currentUser.name,
                username: this.currentUser.username,
                role: this.userRole,
                loginTime: new Date().toISOString()
            }));

            const modal = document.getElementById('adminLoginModal');
            if (modal) {
                modal.style.display = 'none';
            }

            this.updateUserUI();

            this.loadData().then(() => {
                if (this.userRole === 'hikvision') {
                    this.switchSection('hikvision-requests');
                } else {
                    this.switchSection('dashboard');
                }
            });

            toast.success(`مرحباً ${this.currentUser.name}`);
        } catch (err) {
            if (errorMessage) errorMessage.style.display = 'block';
            toast.error('تعذر الاتصال بالسيرفر، جرب تاني');
        }
    }

    /**
     * Check if user can access a section
     */
    canAccessSection(section) {
        if (!this.userRole) return false;

        if (this.userRole === 'admin') {
            // Admin can access everything
            return true;
        }

        if (this.userRole === 'company') {
            // Company can access everything except Hikvision
            return section !== 'hikvision-requests';
        }

        if (this.userRole === 'hikvision') {
            // Hikvision can only access Hikvision section
            return section === 'hikvision-requests';
        }

        return false;
    }

    /**
     * Update user UI
     */
    updateUserUI() {
        const welcomeUser = document.getElementById('welcomeUser');
        const userRole = document.getElementById('userRole');

        if (welcomeUser && this.currentUser) {
            welcomeUser.textContent = this.currentUser.name;
        }

        if (userRole && this.userRole) {
            const roleNames = {
                'admin': 'مسؤول رئيسي',
                'company': 'مسؤول شركات',
                'hikvision': 'مسؤول Hikvision'
            };
            userRole.textContent = `(${roleNames[this.userRole] || this.userRole})`;
        }

        // Hide/show sidebar items based on role
        this.updateSidebarBasedOnRole();
    }

    /**
     * Update sidebar based on user role
     */
    updateSidebarBasedOnRole() {
        const sidebarItems = document.querySelectorAll('.sidebar-nav-item');

        sidebarItems.forEach(item => {
            const link = item.querySelector('.sidebar-nav-link');
            if (!link) return;

            const section = link.dataset.section;

            if (this.userRole === 'hikvision') {
                // Hikvision: only show Hikvision section
                if (section === 'hikvision-requests') {
                    item.style.display = 'block';
                } else {
                    item.style.display = 'none';
                }
            } else if (this.userRole === 'company') {
                // Company: hide Hikvision section
                if (section === 'hikvision-requests') {
                    item.style.display = 'none';
                } else {
                    item.style.display = 'block';
                }
            } else {
                // Admin: show everything
                item.style.display = 'block';
            }
        });
    }

    /**
     * Logout
     */
    logout() {
        sessionStorage.removeItem('YAS_currentUser');
        sessionStorage.removeItem('YAS_userRole');
        sessionStorage.removeItem('hikvisionAuthenticated');
        this.currentUser = null;
        this.userRole = null;
        window.location.href = 'index.html';
    }

    /**
     * Toggle admin login password visibility
     */
    toggleAdminLoginPassword() {
        const passwordInput = document.getElementById('adminLoginPassword');
        const eyeIcon = document.getElementById('adminLoginEyeIcon');

        if (passwordInput && eyeIcon) {
            if (passwordInput.type === 'password') {
                passwordInput.type = 'text';
                eyeIcon.classList.remove('fa-eye');
                eyeIcon.classList.add('fa-eye-slash');
            } else {
                passwordInput.type = 'password';
                eyeIcon.classList.remove('fa-eye-slash');
                eyeIcon.classList.add('fa-eye');
            }
        }
    }


    /**
     * Start auto-refresh every 10 seconds (DISABLED)
     */
    startAutoRefresh() {
        // Auto-refresh disabled as requested by user
        console.log('Auto-refresh is disabled');
        return;
        
        // Original auto-refresh code (commented out):
        /*
        if (this.autoRefreshInterval) {
            clearInterval(this.autoRefreshInterval);
        }
        this.autoRefreshInterval = setInterval(async () => {
            const oldRequests = [...this.requests];
            const oldBulkRequests = [...this.bulkRequests];
            const oldCompanyRequests = [...this.companyRequests];
            await this.loadData();
            
            // Check for new requests
            this.checkForNewRequests(oldRequests);
            this.checkForNewBulkRequests(oldBulkRequests);
            this.checkForNewCompanyRequests(oldCompanyRequests);

            if (this.currentSection === 'dashboard') {
                this.renderStats();
                this.renderCharts();
            } else if (this.currentSection === 'requests') {
                this.renderRequests();
            } else if (this.currentSection === 'bulk-requests') {
                this.renderBulkRequests();
                // Restore open accordions after re-render
                setTimeout(() => {
                    this.openBulkAccordions.forEach(id => {
                        const devicesContainer = document.getElementById(`bulk-request-devices-${id}`);
                        const icon = document.getElementById(`accordion-icon-${id}`);
                        if (devicesContainer) {
                            devicesContainer.style.display = 'block';
                            if (icon) icon.style.transform = 'rotate(180deg)';
                        }
                    });
                }, 100);
            } else if (this.currentSection === 'company-requests') {
                this.renderCompanyRequests();
            } else if (this.currentSection === 'users') {
                this.renderUsers();
            } else if (this.currentSection === 'products') {
                this.renderProductsManagement();
            } else if (this.currentSection === 'trash') {
                this.renderTrash();
            }
        }, 10000);
        */
    }

    /**
     * Check for new requests and show notifications
     */
    checkForNewRequests(oldRequests) {
        const newRequests = this.requests.filter(r => r.id > this.lastSeenRequestId);
        
        // Exclude Hikvision requests from notifications
        const nonHikvisionNewRequests = newRequests.filter(r => 
            (r.requestType !== 'hikvision' && r.request_type !== 'hikvision')
        );

        if (nonHikvisionNewRequests.length > 0) {
            // Update last seen request ID
            const maxId = Math.max(...this.requests.map(r => r.id));
            this.lastSeenRequestId = maxId;
            localStorage.setItem('lastSeenRequestId', maxId.toString());

            // Add to unread notifications
            nonHikvisionNewRequests.forEach(request => {
                const notification = {
                    id: request.id,
                    type: 'new_request',
                    requestNumber: request.requestNumber,
                    fullName: request.fullName,
                    laptopBrand: request.laptopBrand,
                    laptopModel: request.laptopModel,
                    createdAt: new Date().toISOString(),
                    read: false
                };
                this.unreadNotifications.push(notification);
            });

            // Save to localStorage
            localStorage.setItem('unreadNotifications', JSON.stringify(this.unreadNotifications));

            // Update notification badge
            this.updateNotificationBadge();

            // Show toast notification
            this.showNewRequestToast(nonHikvisionNewRequests.length);

            // Check for today's new requests
            this.checkForTodayNewRequests(nonHikvisionNewRequests);
        }
    }

    /**
     * Check for new today's requests and add to today notifications
     */
    checkForTodayNewRequests(newRequests) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const todayNewRequests = newRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        });

        if (todayNewRequests.length > 0) {
            todayNewRequests.forEach(request => {
                const todayNotification = {
                    id: request.id,
                    type: 'today_request',
                    requestNumber: request.requestNumber,
                    fullName: request.fullName,
                    laptopBrand: request.laptopBrand,
                    laptopModel: request.laptopModel,
                    createdAt: new Date().toISOString(),
                    read: false
                };
                this.todayNotifications.push(todayNotification);
            });

            // Save to localStorage
            localStorage.setItem('todayNotifications', JSON.stringify(this.todayNotifications));

            // Update today badge
            this.updateTodayBadge();

            // Play notification sound
            this.playNotificationSound();

            // Show today notification toast
            this.showTodayNotificationToast(todayNewRequests.length);
        }
    }

    /**
     * Check for new bulk requests and show notifications
     */
    checkForNewBulkRequests(oldBulkRequests) {
        const newBulkRequests = this.bulkRequests.filter(r => r.id > this.lastSeenBulkRequestId);

        if (newBulkRequests.length > 0) {
            // Update last seen bulk request ID
            const maxId = Math.max(...this.bulkRequests.map(r => r.id));
            this.lastSeenBulkRequestId = maxId;
            localStorage.setItem('lastSeenBulkRequestId', maxId.toString());

            // Add to unread notifications
            newBulkRequests.forEach(request => {
                const notification = {
                    id: request.id,
                    type: 'bulk_request',
                    requestNumber: request.requestNumber,
                    customerName: request.customerName,
                    deviceCount: request.deviceCount,
                    createdAt: new Date().toISOString(),
                    read: false
                };
                this.unreadNotifications.push(notification);
            });

            // Save to localStorage
            localStorage.setItem('unreadNotifications', JSON.stringify(this.unreadNotifications));

            // Update notification badge
            this.updateNotificationBadge();

            // Show toast notification
            this.showBulkRequestToast(newBulkRequests.length);

            // Check for today's new bulk requests
            this.checkForTodayNewBulkRequests(newBulkRequests);
        }
    }

    /**
     * Check for new today's bulk requests
     */
    checkForTodayNewBulkRequests(newBulkRequests) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const todayNewBulkRequests = newBulkRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        });

        if (todayNewBulkRequests.length > 0) {
            todayNewBulkRequests.forEach(request => {
                const todayNotification = {
                    id: request.id,
                    type: 'today_bulk_request',
                    requestNumber: request.requestNumber,
                    customerName: request.customerName,
                    deviceCount: request.deviceCount,
                    createdAt: new Date().toISOString(),
                    read: false
                };
                this.todayNotifications.push(todayNotification);
            });

            // Save to localStorage
            localStorage.setItem('todayNotifications', JSON.stringify(this.todayNotifications));

            // Update today badge
            this.updateTodayBadge();

            // Play notification sound
            this.playNotificationSound();

            // Show today notification toast
            this.showTodayNotificationToast(todayNewBulkRequests.length);
        }
    }

    /**
     * Check for new company requests and show notifications
     */
    checkForNewCompanyRequests(oldCompanyRequests) {
        const newCompanyRequests = this.companyRequests.filter(r => r.id > this.lastSeenCompanyRequestId);

        if (newCompanyRequests.length > 0) {
            // Update last seen company request ID
            const maxId = Math.max(...this.companyRequests.map(r => r.id));
            this.lastSeenCompanyRequestId = maxId;
            localStorage.setItem('lastSeenCompanyRequestId', maxId.toString());

            // Add to unread notifications
            newCompanyRequests.forEach(request => {
                const notification = {
                    id: request.id,
                    type: 'company_request',
                    requestNumber: request.requestNumber,
                    fullName: request.fullName,
                    laptopBrand: request.laptopBrand,
                    laptopModel: request.laptopModel,
                    createdAt: new Date().toISOString(),
                    read: false
                };
                this.unreadNotifications.push(notification);
            });
            
            // Save to localStorage
            localStorage.setItem('unreadNotifications', JSON.stringify(this.unreadNotifications));
            
            // Update notification badge
            this.updateNotificationBadge();
            
            // Show toast notification
            this.showCompanyRequestToast(newCompanyRequests.length);

            // Check for today's new company requests
            this.checkForTodayNewCompanyRequests(newCompanyRequests);
        }
    }

    /**
     * Check for new today's company requests
     */
    checkForTodayNewCompanyRequests(newCompanyRequests) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const todayNewCompanyRequests = newCompanyRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        });

        if (todayNewCompanyRequests.length > 0) {
            todayNewCompanyRequests.forEach(request => {
                const todayNotification = {
                    id: request.id,
                    type: 'today_company_request',
                    requestNumber: request.requestNumber,
                    fullName: request.fullName,
                    laptopBrand: request.laptopBrand,
                    laptopModel: request.laptopModel,
                    createdAt: new Date().toISOString(),
                    read: false
                };
                this.todayNotifications.push(todayNotification);
            });

            // Save to localStorage
            localStorage.setItem('todayNotifications', JSON.stringify(this.todayNotifications));

            // Update today badge
            this.updateTodayBadge();

            // Play notification sound
            this.playNotificationSound();

            // Show today notification toast
            this.showTodayNotificationToast(todayNewCompanyRequests.length);
        }
    }

    /**
     * Update today notification badge
     */
    updateTodayBadge() {
        const unreadTodayCount = this.todayNotifications.filter(n => !n.read).length;
        const totalBadge = document.getElementById('totalNotificationBadge');
        if (totalBadge) {
            totalBadge.textContent = unreadTodayCount;
            if (unreadTodayCount > 0) {
                totalBadge.style.display = 'flex';
                // Add animation when badge changes
                totalBadge.style.animation = 'none';
                setTimeout(() => {
                    totalBadge.style.animation = 'pulse 0.5s ease-out';
                }, 10);
            } else {
                totalBadge.style.display = 'none';
            }
        }

        // Update sidebar badge
        const sidebarBadge = document.getElementById('sidebarTodayBadge');
        if (sidebarBadge) {
            sidebarBadge.textContent = unreadTodayCount;
            if (unreadTodayCount > 0) {
                sidebarBadge.style.display = 'flex';
                // Add animation when badge changes
                sidebarBadge.style.animation = 'none';
                setTimeout(() => {
                    sidebarBadge.style.animation = 'pulse 0.5s ease-out';
                }, 10);
            } else {
                sidebarBadge.style.display = 'none';
            }
        }
    }

    /**
     * Show toast notification for today's new requests
     */
    showTodayNotificationToast(count) {
        const toast = document.createElement('div');
        toast.className = 'notification-toast';
        toast.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%);
            color: white;
            padding: 0.75rem 1rem;
            border-radius: 10px;
            box-shadow: 0 6px 20px rgba(59, 130, 246, 0.3);
            z-index: 10000;
            max-width: 320px;
            animation: slideIn 0.3s ease-out;
            cursor: pointer;
            border: 1px solid rgba(255, 255, 255, 0.2);
            backdrop-filter: blur(10px);
        `;

        toast.innerHTML = `
            <div style="display: flex; align-items: center; gap: 0.75rem;">
                <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.25), rgba(255, 255, 255, 0.1)); border-radius: 50%; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; animation: pulse 2s infinite; box-shadow: 0 2px 8px rgba(255, 255, 255, 0.2);">
                    <i class="fas fa-bell" style="font-size: 1.25rem;"></i>
                </div>
                <div style="flex: 1;">
                    <div style="font-weight: 600; font-size: 0.9rem; margin-bottom: 0.15rem; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);">🔔 ${count} طلب${count > 1 ? 'ات' : ''} جديد${count > 1 ? 'ة' : ''} اليوم!</div>
                    <div style="font-size: 0.75rem; opacity: 0.9;">اضغط لعرض طلبات اليوم</div>
                </div>
                <button onclick="event.stopPropagation(); this.closest('.notification-toast').remove();" style="background: rgba(255, 255, 255, 0.15); border: none; color: white; font-size: 1rem; cursor: pointer; opacity: 0.8; padding: 0.3rem; border-radius: 6px; transition: all 0.2s ease;">
                    <i class="fas fa-times"></i>
                </button>
            </div>
        `;

        toast.onclick = () => {
            this.showTodayRequestsSection();
            toast.remove();
        };

        document.body.appendChild(toast);

        setTimeout(() => {
            toast.style.animation = 'slideOut 0.3s ease-out';
            setTimeout(() => toast.remove(), 300);
        }, 4000);
    }

    /**
     * Show toast notification for new requests
     */
    showNewRequestToast(count) {
        const toast = document.createElement('div');
        toast.className = 'notification-toast';
        toast.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: linear-gradient(135deg, #10b981 0%, #059669 100%);
            color: white;
            padding: 0.75rem 1rem;
            border-radius: 10px;
            box-shadow: 0 6px 20px rgba(16, 185, 129, 0.3);
            z-index: 10000;
            max-width: 320px;
            animation: slideIn 0.3s ease-out;
            cursor: pointer;
            border: 1px solid rgba(255, 255, 255, 0.2);
            backdrop-filter: blur(10px);
        `;
        
        toast.innerHTML = `
            <div style="display: flex; align-items: center; gap: 0.75rem;">
                <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.25), rgba(255, 255, 255, 0.1)); border-radius: 50%; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; animation: pulse 2s infinite; box-shadow: 0 2px 8px rgba(255, 255, 255, 0.2);">
                    <i class="fas fa-laptop" style="font-size: 1.25rem;"></i>
                </div>
                <div style="flex: 1;">
                    <div style="font-weight: 600; font-size: 0.9rem; margin-bottom: 0.15rem; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);">🔔 ${count} لاب${count > 1 ? 'ات' : ''} جديد${count > 1 ? 'ة' : ''} واصل${count > 1 ? 'ة' : ''}!</div>
                    <div style="font-size: 0.75rem; opacity: 0.9;">اضغط لعرض الإشعارات</div>
                </div>
                <button onclick="event.stopPropagation(); this.closest('.notification-toast').remove();" style="background: rgba(255, 255, 255, 0.15); border: none; color: white; font-size: 1rem; cursor: pointer; opacity: 0.8; padding: 0.3rem; border-radius: 6px; transition: all 0.2s ease;">
                    <i class="fas fa-times"></i>
                </button>
            </div>
        `;
        
        toast.onclick = () => {
            this.toggleNotificationDropdown('request');
            toast.remove();
        };
        
        document.body.appendChild(toast);
        
        setTimeout(() => {
            toast.style.animation = 'slideOut 0.3s ease-out';
            setTimeout(() => toast.remove(), 300);
        }, 4000);
        
        this.playNotificationSound();
    }

    /**
     * Show toast notification for new bulk requests
     */
    showBulkRequestToast(count) {
        const toast = document.createElement('div');
        toast.className = 'notification-toast';
        toast.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%);
            color: white;
            padding: 0.75rem 1rem;
            border-radius: 10px;
            box-shadow: 0 6px 20px rgba(245, 158, 11, 0.3);
            z-index: 10000;
            max-width: 320px;
            animation: slideIn 0.3s ease-out;
            cursor: pointer;
            border: 1px solid rgba(255, 255, 255, 0.2);
            backdrop-filter: blur(10px);
        `;
        
        toast.innerHTML = `
            <div style="display: flex; align-items: center; gap: 0.75rem;">
                <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.25), rgba(255, 255, 255, 0.1)); border-radius: 50%; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; animation: pulse 2s infinite; box-shadow: 0 2px 8px rgba(255, 255, 255, 0.2);">
                    <i class="fas fa-boxes" style="font-size: 1.25rem;"></i>
                </div>
                <div style="flex: 1;">
                    <div style="font-weight: 600; font-size: 0.9rem; margin-bottom: 0.15rem; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);">🔔 ${count} طلب جملة جديد${count > 1 ? 'ة' : ''}!</div>
                    <div style="font-size: 0.75rem; opacity: 0.9;">اضغط لعرض الإشعارات</div>
                </div>
                <button onclick="event.stopPropagation(); this.closest('.notification-toast').remove();" style="background: rgba(255, 255, 255, 0.15); border: none; color: white; font-size: 1rem; cursor: pointer; opacity: 0.8; padding: 0.3rem; border-radius: 6px; transition: all 0.2s ease;">
                    <i class="fas fa-times"></i>
                </button>
            </div>
        `;
        
        toast.onclick = () => {
            this.toggleNotificationDropdown('bulk');
            toast.remove();
        };
        
        document.body.appendChild(toast);
        
        setTimeout(() => {
            toast.style.animation = 'slideOut 0.3s ease-out';
            setTimeout(() => toast.remove(), 300);
        }, 4000);
        
        this.playNotificationSound();
    }

    /**
     * Show toast notification for new company requests
     */
    showCompanyRequestToast(count) {
        const toast = document.createElement('div');
        toast.className = 'notification-toast';
        toast.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%);
            color: white;
            padding: 0.75rem 1rem;
            border-radius: 10px;
            box-shadow: 0 6px 20px rgba(139, 92, 246, 0.3);
            z-index: 10000;
            max-width: 320px;
            animation: slideIn 0.3s ease-out;
            cursor: pointer;
            border: 1px solid rgba(255, 255, 255, 0.2);
            backdrop-filter: blur(10px);
        `;
        
        toast.innerHTML = `
            <div style="display: flex; align-items: center; gap: 0.75rem;">
                <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.25), rgba(255, 255, 255, 0.1)); border-radius: 50%; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; animation: pulse 2s infinite; box-shadow: 0 2px 8px rgba(255, 255, 255, 0.2);">
                    <i class="fas fa-building" style="font-size: 1.25rem;"></i>
                </div>
                <div style="flex: 1;">
                    <div style="font-weight: 600; font-size: 0.9rem; margin-bottom: 0.15rem; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);">🔔 ${count} طلب موظف جديد${count > 1 ? 'ة' : ''}!</div>
                    <div style="font-size: 0.75rem; opacity: 0.9;">اضغط لعرض الإشعارات</div>
                </div>
                <button onclick="event.stopPropagation(); this.closest('.notification-toast').remove();" style="background: rgba(255, 255, 255, 0.15); border: none; color: white; font-size: 1rem; cursor: pointer; opacity: 0.8; padding: 0.3rem; border-radius: 6px; transition: all 0.2s ease;">
                    <i class="fas fa-times"></i>
                </button>
            </div>
        `;
        
        toast.onclick = () => {
            this.toggleNotificationDropdown('company');
            toast.remove();
        };
        
        document.body.appendChild(toast);
        
        setTimeout(() => {
            toast.style.animation = 'slideOut 0.3s ease-out';
            setTimeout(() => toast.remove(), 300);
        }, 4000);
        
        this.playNotificationSound();
    }

    /**
     * Play notification sound - Facebook-style notification sound
     */
    playNotificationSound() {
        try {
            const audioContext = new (window.AudioContext || window.webkitAudioContext)();
            
            // Create a pleasant notification sound (similar to Facebook)
            const createBeep = (startTime, frequency, duration, volume) => {
                const oscillator = audioContext.createOscillator();
                const gainNode = audioContext.createGain();
                
                oscillator.connect(gainNode);
                gainNode.connect(audioContext.destination);
                
                oscillator.frequency.value = frequency;
                oscillator.type = 'sine';
                
                gainNode.gain.setValueAtTime(0, startTime);
                gainNode.gain.linearRampToValueAtTime(volume, startTime + 0.01);
                gainNode.gain.exponentialRampToValueAtTime(0.01, startTime + duration);
                
                oscillator.start(startTime);
                oscillator.stop(startTime + duration);
            };
            
            const now = audioContext.currentTime;
            
            // Create a pleasant notification pattern (ding-ding)
            createBeep(now, 880, 0.15, 0.3);  // First ding (A5)
            createBeep(now + 0.1, 1108, 0.15, 0.25);  // Second ding (C#6)
            createBeep(now + 0.2, 1318, 0.2, 0.2);  // Third ding (E6)
        } catch (e) {
            console.log('Could not play notification sound:', e);
        }
    }

    /**
     * Update notification badge
     */
    updateNotificationBadge() {
        const typeMap = {
            'request': 'new_request',
            'bulk': 'bulk_request',
            'company': 'company_request'
        };

        // Update individual badges
        ['request', 'bulk', 'company'].forEach(type => {
            const badge = document.getElementById(`${type}NotificationBadge`);
            if (badge) {
                const unreadCount = this.unreadNotifications.filter(n => !n.read && n.type === typeMap[type]).length;
                badge.textContent = unreadCount;
                if (unreadCount > 0) {
                    badge.style.display = 'flex';
                } else {
                    badge.style.display = 'none';
                }
            }
        });

        // Update total badge for today's requests
        this.updateTodayTotalBadge();
    }

    /**
     * Update total badge with today's requests count
     */
    updateTodayTotalBadge() {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        console.log('🔢 Updating total badge for today...');
        console.log('📊 Total requests:', this.requests.length);
        console.log('📦 Total bulk requests:', this.bulkRequests.length);
        console.log('🏢 Total company requests:', this.companyRequests.length);

        // Count today's requests from all types (excluding Hikvision)
        const todayNormal = this.requests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today && (r.requestType !== 'hikvision' && r.request_type !== 'hikvision');
        });

        const todayBulk = this.bulkRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        });

        const todayCompany = this.companyRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        });

        console.log('📅 Today normal requests:', todayNormal.length);
        console.log('📅 Today bulk requests:', todayBulk.length);
        console.log('📅 Today company requests:', todayCompany.length);

        const totalToday = todayNormal.length + todayBulk.length + todayCompany.length;
        console.log('🔢 Total today requests:', totalToday);

        // Use the today notifications system
        const unreadTodayCount = this.todayNotifications.filter(n => !n.read).length;

        const totalBadge = document.getElementById('totalNotificationBadge');
        if (totalBadge) {
            totalBadge.textContent = unreadTodayCount > 0 ? unreadTodayCount : totalToday;
            if (totalToday > 0) {
                totalBadge.style.display = 'flex';
            } else {
                totalBadge.style.display = 'none';
            }
        }

        // Update sidebar badge
        const sidebarBadge = document.getElementById('sidebarTodayBadge');
        if (sidebarBadge) {
            sidebarBadge.textContent = unreadTodayCount > 0 ? unreadTodayCount : totalToday;
            if (totalToday > 0) {
                sidebarBadge.style.display = 'flex';
            } else {
                sidebarBadge.style.display = 'none';
            }
        }
    }

    /**
     * Close all notification dropdowns
     */
    closeAllDropdowns() {
        ['request', 'bulk', 'company', 'total'].forEach(t => {
            const d = document.getElementById(`${t}NotificationDropdown`);
            if (d) d.style.display = 'none';
        });
    }

    /**
     * Toggle notification dropdown
     */
    toggleNotificationDropdown(type) {
        // Map 'all' to 'total' for dropdown ID
        const dropdownType = type === 'all' ? 'total' : type;
        const dropdownId = `${dropdownType}NotificationDropdown`;
        const dropdown = document.getElementById(dropdownId);

        console.log(`🔔 Toggling dropdown: type=${type}, dropdownType=${dropdownType}, dropdownId=${dropdownId}`);
        console.log(`🔔 Dropdown element found: ${dropdown !== null}`);
        console.log(`🔔 Current display style: ${dropdown ? dropdown.style.display : 'N/A'}`);

        // Close all dropdowns first
        ['request', 'bulk', 'company', 'total'].forEach(t => {
            const d = document.getElementById(`${t}NotificationDropdown`);
            if (d) d.style.display = 'none';
        });

        if (dropdown) {
            dropdown.style.display = 'block';
            console.log(`🔔 Set display to block, current display: ${dropdown.style.display}`);
            this.renderNotificationDropdown(type);
        } else {
            console.error(`Dropdown element not found: ${dropdownId}`);
        }
    }

    /**
     * Render notification dropdown
     */
    renderNotificationDropdown(type) {
        // Map 'all' to 'total' for dropdown ID
        const dropdownType = type === 'all' ? 'total' : type;
        const dropdownId = `${dropdownType}NotificationDropdown`;
        const dropdown = document.getElementById(dropdownId);
        console.log(`🔔 Rendering dropdown: type=${type}, dropdownType=${dropdownType}, dropdownId=${dropdownId}, dropdown=${dropdown !== null}`);

        if (!dropdown) {
            console.error(`Dropdown element not found for rendering: ${dropdownId}`);
            return;
        }

        // Handle 'all' type for total notifications
        if (type === 'all') {
            console.log(`🔔 Rendering total notification dropdown`);
            this.renderTotalNotificationDropdown(dropdown);
            return;
        }

        const typeMap = {
            'request': 'new_request',
            'bulk': 'bulk_request',
            'company': 'company_request'
        };

        const unreadNotifications = this.unreadNotifications.filter(n => !n.read && n.type === typeMap[type]);
        console.log(`🔔 ${type} notifications:`, unreadNotifications);

        if (unreadNotifications.length === 0) {
            dropdown.innerHTML = `
                <div style="padding: 2rem; text-align: center; color: #94a3b8; cursor: pointer;" onclick="adminManager.closeAllDropdowns()">
                    <i class="fas fa-bell-slash" style="font-size: 2rem; margin-bottom: 0.5rem;"></i>
                    <p>لا توجد إشعارات جديدة</p>
                </div>
            `;
            return;
        }

        dropdown.innerHTML = `
            <div style="max-height: 350px; overflow-y: auto;">
                ${unreadNotifications.reverse().map(notification => {
                    let icon, iconColor, bgColor, borderColor;
                    if (notification.type === 'bulk_request') {
                        icon = 'fa-boxes';
                        iconColor = '#f59e0b';
                        bgColor = 'rgba(245, 158, 11, 0.1)';
                        borderColor = 'rgba(245, 158, 11, 0.2)';
                    } else if (notification.type === 'company_request') {
                        icon = 'fa-building';
                        iconColor = '#8b5cf6';
                        bgColor = 'rgba(139, 92, 246, 0.1)';
                        borderColor = 'rgba(139, 92, 246, 0.2)';
                    } else {
                        icon = 'fa-laptop';
                        iconColor = '#10b981';
                        bgColor = 'rgba(16, 185, 129, 0.1)';
                        borderColor = 'rgba(16, 185, 129, 0.2)';
                    }
                    return `
                    <div class="notification-item" style="padding: 0.75rem; border-bottom: 1px solid rgba(255, 255, 255, 0.08); cursor: pointer; transition: all 0.2s ease; animation: slideInUp 0.2s ease-out;"
                         onclick="adminManager.openNotification(${notification.id})">
                        <div style="display: flex; align-items: center; gap: 0.75rem;">
                            <div style="background: linear-gradient(135deg, ${bgColor}, ${bgColor.replace('0.1', '0.05')}); border: 1px solid ${borderColor}; border-radius: 8px; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px ${iconColor}20;">
                                <i class="fas ${icon}" style="color: ${iconColor}; font-size: 1rem;"></i>
                            </div>
                            <div style="flex: 1;">
                                <div style="font-weight: 600; font-size: 0.85rem; margin-bottom: 0.15rem; color: #e2e8f0;">${notification.fullName}</div>
                                <div style="font-size: 0.7rem; color: #94a3b8; font-weight: 500;">${notification.laptopBrand} ${notification.laptopModel || ''}</div>
                                <div style="font-size: 0.65rem; color: #64748b; margin-top: 0.15rem; font-weight: 600;">رقم الطلب: ${notification.requestNumber}</div>
                            </div>
                            <div style="width: 8px; height: 8px; background: ${iconColor}; border-radius: 50%; box-shadow: 0 0 8px ${iconColor}; animation: pulse 2s infinite;"></div>
                        </div>
                    </div>
                `}).join('')}
            </div>
            <div style="padding: 0.75rem; text-align: center; border-top: 1px solid rgba(255, 255, 255, 0.1); background: rgba(255, 255, 255, 0.02);">
                <button onclick="adminManager.markAllAsRead('${type}')" style="background: linear-gradient(135deg, #3b82f6, #2563eb); border: none; color: white; cursor: pointer; font-size: 0.75rem; margin-right: 0.5rem; padding: 0.4rem 0.8rem; border-radius: 6px; font-weight: 600; transition: all 0.2s ease;">
                    <i class="fas fa-check-double"></i> تعليم الكل كمقروء
                </button>
                <button onclick="adminManager.clearAllNotifications('${type}')" style="background: linear-gradient(135deg, #ef4444, #dc2626); border: none; color: white; cursor: pointer; font-size: 0.75rem; padding: 0.4rem 0.8rem; border-radius: 6px; font-weight: 600; transition: all 0.2s ease;">
                    <i class="fas fa-trash"></i> مسح الإشعارات
                </button>
            </div>
        `;
    }

    /**
     * Open notification and navigate to request
     */
    openNotification(notificationId) {
        const notification = this.unreadNotifications.find(n => n.id === notificationId);
        console.log('🔔 Opening notification:', notification);
        if (notification) {
            // Mark as read
            notification.read = true;
            localStorage.setItem('unreadNotifications', JSON.stringify(this.unreadNotifications));
            
            // Update badge
            this.updateNotificationBadge();
            
            // Close dropdown
            ['request', 'bulk', 'company'].forEach(t => {
                const d = document.getElementById(`${t}NotificationDropdown`);
                if (d) d.style.display = 'none';
            });
            
            // Determine the actual type by checking which array contains this ID
            let actualType = notification.type;
            if (this.bulkRequests.find(r => r.id === notificationId)) {
                actualType = 'bulk_request';
            } else if (this.companyRequests.find(r => r.id === notificationId)) {
                actualType = 'company_request';
            } else if (this.requests.find(r => r.id === notificationId)) {
                actualType = 'new_request';
            }
            
            console.log('🔔 Original type:', notification.type, 'Actual type:', actualType);
            
            // Navigate to appropriate section based on actual type
            if (actualType === 'bulk_request') {
                console.log('🔔 Switching to bulk-requests');
                this.switchSection('bulk-requests');
                setTimeout(() => {
                    const request = this.bulkRequests.find(r => r.id === notificationId);
                    if (request) {
                        this.viewBulkRequest(notificationId);
                    }
                }, 100);
            } else if (actualType === 'company_request') {
                console.log('🔔 Switching to company-requests');
                this.switchSection('company-requests');
                setTimeout(() => {
                    const request = this.companyRequests.find(r => r.id === notificationId);
                    if (request) {
                        this.viewCompanyRequest(notificationId);
                    }
                }, 100);
            } else {
                console.log('🔔 Switching to requests');
                // Regular request
                this.switchSection('requests');
                setTimeout(() => {
                    const request = this.requests.find(r => r.id === notificationId);
                    if (request) {
                        this.viewRequest(notificationId);
                    }
                }, 100);
            }
        }
    }

    /**
     * Render total notification dropdown (shows today's requests summary)
     */
    renderTotalNotificationDropdown(dropdown) {
        console.log(`🔔 renderTotalNotificationDropdown called`);
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Count today's requests from all types (excluding Hikvision)
        const todayNormal = this.requests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today && (r.requestType !== 'hikvision' && r.request_type !== 'hikvision');
        });

        const todayBulk = this.bulkRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        });

        const todayCompany = this.companyRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        });

        const totalToday = todayNormal.length + todayBulk.length + todayCompany.length;
        const unreadTodayCount = this.todayNotifications.filter(n => !n.read).length;
        console.log(`🔔 Total today: ${totalToday}, Unread: ${unreadTodayCount}, Normal: ${todayNormal.length}, Bulk: ${todayBulk.length}, Company: ${todayCompany.length}`);

        const htmlContent = `
            <div style="padding: 1rem; background: linear-gradient(135deg, rgba(59, 130, 246, 0.1), rgba(37, 99, 235, 0.05));">
                <!-- Header with animated icon -->
                <div style="text-align: center; margin-bottom: 1rem; padding-bottom: 0.75rem; border-bottom: 1px solid rgba(59, 130, 246, 0.2);">
                    <div style="font-size: 1.5rem; margin-bottom: 0.25rem; animation: pulse 2s infinite;">🔔</div>
                    <h3 style="color: #e2e8f0; margin-bottom: 0.25rem; font-size: 1rem; font-weight: 600;">طلبات اليوم</h3>
                    <div style="font-size: 1.75rem; font-weight: 700; color: #3b82f6; text-shadow: 0 0 10px rgba(59, 130, 246, 0.3); animation: countUp 0.3s ease-out;">${totalToday}</div>
                    ${unreadTodayCount > 0 ? `
                        <div style="display: inline-flex; align-items: center; gap: 0.25rem; background: linear-gradient(135deg, #10b981, #059669); color: white; padding: 0.25rem 0.75rem; border-radius: 12px; font-size: 0.75rem; font-weight: 600; margin-top: 0.5rem; box-shadow: 0 2px 8px rgba(16, 185, 129, 0.3); animation: slideInUp 0.3s ease-out;">
                            <i class="fas fa-sparkles" style="font-size: 0.7rem;"></i> ${unreadTodayCount} جديد${unreadTodayCount > 1 ? 'ة' : ''}
                        </div>
                    ` : ''}
                </div>

                <!-- Request Type Cards - Compact Design -->
                <div style="display: flex; flex-direction: column; gap: 0.5rem;">
                    <!-- Normal Requests -->
                    <div style="display: flex; align-items: center; gap: 0.75rem; padding: 0.75rem; background: linear-gradient(135deg, rgba(16, 185, 129, 0.1), rgba(16, 185, 129, 0.05)); border-radius: 8px; border: 1px solid rgba(16, 185, 129, 0.2); transition: all 0.2s ease; cursor: pointer;"
                         onclick="adminManager.showTodayRequestsSection()">
                        <div style="background: linear-gradient(135deg, #10b981, #059669); border-radius: 8px; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px rgba(16, 185, 129, 0.3);">
                            <i class="fas fa-laptop" style="color: white; font-size: 1rem;"></i>
                        </div>
                        <div style="flex: 1;">
                            <div style="font-size: 0.75rem; color: #94a3b8; font-weight: 500;">طلبات عادية</div>
                            <div style="font-size: 1.1rem; font-weight: 700; color: #10b981;">${todayNormal.length}</div>
                        </div>
                        <i class="fas fa-chevron-left" style="color: #10b981; opacity: 0.5; font-size: 0.8rem;"></i>
                    </div>

                    <!-- Bulk Requests -->
                    <div style="display: flex; align-items: center; gap: 0.75rem; padding: 0.75rem; background: linear-gradient(135deg, rgba(245, 158, 11, 0.1), rgba(245, 158, 11, 0.05)); border-radius: 8px; border: 1px solid rgba(245, 158, 11, 0.2); transition: all 0.2s ease; cursor: pointer;"
                         onclick="adminManager.showTodayRequestsSection()">
                        <div style="background: linear-gradient(135deg, #f59e0b, #d97706); border-radius: 8px; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px rgba(245, 158, 11, 0.3);">
                            <i class="fas fa-boxes" style="color: white; font-size: 1rem;"></i>
                        </div>
                        <div style="flex: 1;">
                            <div style="font-size: 0.75rem; color: #94a3b8; font-weight: 500;">طلبات جملة</div>
                            <div style="font-size: 1.1rem; font-weight: 700; color: #f59e0b;">${todayBulk.length}</div>
                        </div>
                        <i class="fas fa-chevron-left" style="color: #f59e0b; opacity: 0.5; font-size: 0.8rem;"></i>
                    </div>

                    <!-- Company Requests -->
                    <div style="display: flex; align-items: center; gap: 0.75rem; padding: 0.75rem; background: linear-gradient(135deg, rgba(139, 92, 246, 0.1), rgba(139, 92, 246, 0.05)); border-radius: 8px; border: 1px solid rgba(139, 92, 246, 0.2); transition: all 0.2s ease; cursor: pointer;"
                         onclick="adminManager.showTodayRequestsSection()">
                        <div style="background: linear-gradient(135deg, #8b5cf6, #7c3aed); border-radius: 8px; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px rgba(139, 92, 246, 0.3);">
                            <i class="fas fa-building" style="color: white; font-size: 1rem;"></i>
                        </div>
                        <div style="flex: 1;">
                            <div style="font-size: 0.75rem; color: #94a3b8; font-weight: 500;">موظفي الشركة</div>
                            <div style="font-size: 1.1rem; font-weight: 700; color: #8b5cf6;">${todayCompany.length}</div>
                        </div>
                        <i class="fas fa-chevron-left" style="color: #8b5cf6; opacity: 0.5; font-size: 0.8rem;"></i>
                    </div>
                </div>

                <!-- Action Button -->
                <div style="margin-top: 1rem; text-align: center;">
                    <button onclick="adminManager.showTodayRequestsSection()" style="padding: 0.5rem 1.5rem; background: linear-gradient(135deg, #3b82f6, #2563eb); border: none; border-radius: 8px; color: white; font-weight: 600; cursor: pointer; transition: all 0.2s ease; box-shadow: 0 2px 8px rgba(59, 130, 246, 0.3); width: 100%; font-size: 0.875rem;">
                        <i class="fas fa-calendar-day"></i> عرض طلبات اليوم
                    </button>
                </div>
            </div>
        `;

        dropdown.innerHTML = htmlContent;
        console.log(`🔔 Dropdown innerHTML set, length: ${htmlContent.length}`);
    }

    /**
     * Show today requests section
     */
    showTodayRequestsSection() {
        this.closeAllDropdowns();

        // Mark all today notifications as read
        this.todayNotifications.forEach(n => n.read = true);
        localStorage.setItem('todayNotifications', JSON.stringify(this.todayNotifications));
        this.updateTodayBadge();

        // Switch to today requests section
        document.querySelectorAll('.sidebar-nav-link').forEach(link => {
            link.classList.remove('active');
        });
        const todayLink = document.querySelector('[data-section="today-requests"]');
        if (todayLink) {
            todayLink.classList.add('active');
        }

        // Show today requests section
        document.querySelectorAll('.dashboard-section').forEach(section => {
            section.classList.remove('active');
        });
        const todaySection = document.getElementById('today-requestsSection');
        if (todaySection) {
            todaySection.classList.add('active');
        }
    }

    /**
     * Mark all notifications as read
     */
    markAllAsRead(type) {
        const typeMap = {
            'request': 'new_request',
            'bulk': 'bulk_request',
            'company': 'company_request'
        };
        this.unreadNotifications.forEach(n => {
            if (n.type === typeMap[type]) n.read = true;
        });
        localStorage.setItem('unreadNotifications', JSON.stringify(this.unreadNotifications));
        this.updateNotificationBadge();
        this.renderNotificationDropdown(type);
    }

    /**
     * Clear all notifications
     */
    clearAllNotifications(type) {
        if (!confirm('هل أنت متأكد من مسح جميع الإشعارات؟')) {
            return;
        }
        const typeMap = {
            'request': 'new_request',
            'bulk': 'bulk_request',
            'company': 'company_request'
        };
        this.unreadNotifications = this.unreadNotifications.filter(n => n.type !== typeMap[type]);
        localStorage.setItem('unreadNotifications', JSON.stringify(this.unreadNotifications));
        this.updateNotificationBadge();
        this.renderNotificationDropdown(type);
        toast.success('تم مسح جميع الإشعارات');
    }

    /**
     * Stop auto-refresh
     */
    stopAutoRefresh() {
        if (this.autoRefreshInterval) {
            clearInterval(this.autoRefreshInterval);
            this.autoRefreshInterval = null;
        }
    }

    /**
     * Check if user is authenticated
     */
    isAuthenticated() {
        const user = sessionStorage.getItem('YAS_currentUser');
        if (user) {
            this.currentUser = JSON.parse(user);
            return this.currentUser.role === 'admin';
        }
        return false;
    }

    /**
     * Login
     */
    async login(username, password) {
        const user = storage.getUserByUsername(username);
        
        if (user && user.password === password && user.role === 'admin') {
            this.currentUser = user;
            sessionStorage.setItem('YAS_currentUser', JSON.stringify(user));
            return true;
        }
        
        return false;
    }

    /**
     * Logout
     */
    logout() {
        this.currentUser = null;
        sessionStorage.removeItem('YAS_currentUser');
        window.location.href = 'index.html';
    }

    /**
     * Convert snake_case from Supabase to camelCase for frontend
     */
    convertToCamelCase(obj) {
        if (!obj) return obj;
        if (Array.isArray(obj)) {
            return obj.map(item => this.convertToCamelCase(item));
        }
        if (typeof obj !== 'object') return obj;
        
        const converted = {};
        for (const key in obj) {
            if (obj.hasOwnProperty(key)) {
                const camelKey = key.replace(/_([a-z])/g, (match, letter) => letter.toUpperCase());
                converted[camelKey] = this.convertToCamelCase(obj[key]);
            }
        }
        return converted;
    }

    /**
     * Load data from API (shared across all users)
     */
    async loadData() {
        try {
            console.log('📡 Fetching data from API...');
            // Use same-origin API (Vercel handles both frontend and backend)
            const apiUrl = '/api';
            const [usersRes, requestsRes, ordersRes, productsRes, bulkRequestsRes, companyRequestsRes] = await Promise.all([
                fetch(`${apiUrl}/users`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/orders`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/products`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/bulk-requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/company-requests`).then(r => r.json()).catch(() => [])
            ]);
            
            console.log('📊 Bulk requests API response:', bulkRequestsRes);
            console.log('📊 Company requests API response:', companyRequestsRes);
            
            // Convert from snake_case to camelCase
            this.users = this.convertToCamelCase(Array.isArray(usersRes) ? usersRes : []);
            this.requests = this.convertToCamelCase(Array.isArray(requestsRes) ? requestsRes : []);
            this.orders = this.convertToCamelCase(Array.isArray(ordersRes) ? ordersRes : []);
            this.products = this.convertToCamelCase(Array.isArray(productsRes) ? productsRes : []);
            this.bulkRequests = this.convertToCamelCase(Array.isArray(bulkRequestsRes) ? bulkRequestsRes : []);
            this.companyRequests = this.convertToCamelCase(Array.isArray(companyRequestsRes) ? companyRequestsRes : []);

            console.log('📊 Loaded bulk requests:', this.bulkRequests);
            console.log('📊 Bulk requests count:', this.bulkRequests.length);
            console.log('📊 Loaded company requests:', this.companyRequests);
            console.log('📊 Company requests count:', this.companyRequests.length);

            // Debug: Check first bulk request for devices
            if (this.bulkRequests.length > 0) {
                console.log('🔍 First bulk request data:', this.bulkRequests[0]);
                console.log('🔍 First bulk request devices:', this.bulkRequests[0].devices);
                console.log('🔍 First bulk request devices count:', this.bulkRequests[0].devices?.length || 0);
            }

            console.log(`✅ Data loaded: ${this.requests.length} requests, ${this.products.length} products, ${this.bulkRequests.length} bulk requests`);

            // Wait a moment then update total badge with today's requests
            setTimeout(() => {
                this.updateTodayTotalBadge();
                this.updateCriticalBadge();
            }, 500);
        } catch (error) {
            console.error('Failed to load data from API:', error);
            // Fallback to localStorage
            this.users = storage.getUsers();
            this.requests = storage.getRequests();
            this.orders = storage.getOrders();
            this.products = storage.getProducts();
            this.bulkRequests = [];

            // Update total badge with today's requests
            this.updateTodayTotalBadge();
        }
    }

    /**
     * Render dashboard statistics
     */
    renderStats() {
        const stats = this.calculateStatistics();
        
        const statsContainer = document.getElementById('adminStats');
        if (!statsContainer) return;

        statsContainer.innerHTML = `
            <div class="stats-grid">
                <!-- Today's Laptop Orders Counter - Separate from search -->
                <div class="glass-card stat-card stat-card-clickable" onclick="adminManager.switchSection('today-requests')" style="position: relative; background: linear-gradient(135deg, rgba(59, 130, 246, 0.15), rgba(37, 99, 235, 0.1)); border: 2px solid #3b82f6; cursor: pointer;">
                    <div class="stat-icon" style="background: rgba(59, 130, 246, 0.2);">
                        <i class="fas fa-laptop" style="color: #3b82f6;"></i>
                    </div>
                    <div class="stat-info">
                        <h3 style="color: #3b82f6; font-size: 2.5rem; font-weight: 700;">${stats.todayLaptopOrders}</h3>
                        <p style="color: #1e293b; font-weight: 600;">طلبات اليوم</p>
                    </div>
                    <div style="position: absolute; top: 10px; left: 10px; font-size: 0.75rem; color: #64748b; background: rgba(255,255,255,0.9); padding: 0.25rem 0.5rem; border-radius: 4px;">
                        <i class="fas fa-calendar-day"></i> ${new Date().toLocaleDateString('ar-EG')}
                    </div>
                    <i class="fas fa-arrow-left stat-arrow" style="color: #3b82f6;"></i>
                </div>
                <div class="glass-card stat-card stat-card-clickable" onclick="adminManager.openStatFilter('requests','All')" style="position: relative;">
                    <div class="stat-icon">
                        <i class="fas fa-clipboard-list"></i>
                    </div>
                    <div class="stat-info">
                        <h3>${stats.totalRequests}</h3>
                        <p>طلبات العادية</p>
                    </div>
                    <button onclick="event.stopPropagation(); adminManager.toggleRequestStatusDropdown(event)" class="stat-filter-btn" title="تصفية حسب الحالة">
                        <i class="fas fa-filter"></i>
                    </button>
                    <div id="requestStatusDropdown" class="stat-dropdown" style="display: none;">
                        <div class="dropdown-item" onclick="event.stopPropagation(); adminManager.selectRequestStatus('All')">
                            <i class="fas fa-list"></i> جميع الطلبات
                        </div>
                        <div class="dropdown-item" onclick="event.stopPropagation(); adminManager.selectRequestStatus('Received')">
                            <i class="fas fa-check-circle"></i> تم الاستلام
                        </div>
                        <div class="dropdown-item" onclick="event.stopPropagation(); adminManager.selectRequestStatus('Waiting Inspection')">
                            <i class="fas fa-clock"></i> بانتظار الفحص
                        </div>
                        <div class="dropdown-item" onclick="event.stopPropagation(); adminManager.selectRequestStatus('Under Maintenance')">
                            <i class="fas fa-tools"></i> تحت الصيانة
                        </div>
                        <div class="dropdown-item" onclick="event.stopPropagation(); adminManager.selectRequestStatus('Waiting Parts')">
                            <i class="fas fa-cogs"></i> بانتظار قطع الغيار
                        </div>
                        <div class="dropdown-item" onclick="event.stopPropagation(); adminManager.selectRequestStatus('Ready')">
                            <i class="fas fa-check-double"></i> جاهز للتسليم
                        </div>
                        <div class="dropdown-item" onclick="event.stopPropagation(); adminManager.selectRequestStatus('Delivered')">
                            <i class="fas fa-hand-holding"></i> تم التسليم
                        </div>
                    </div>
                </div>
                <div class="glass-card stat-card stat-card-clickable" onclick="adminManager.switchSection('bulk-requests')" title="عرض طلبات الجملة">
                    <div class="stat-icon" style="background: rgba(245, 158, 11, 0.2);">
                        <i class="fas fa-boxes" style="color: #f59e0b;"></i>
                    </div>
                    <div class="stat-info">
                        <h3>${stats.bulkTotalRequests}</h3>
                        <p>طلبات الجملة</p>
                    </div>
                    <i class="fas fa-arrow-left stat-arrow"></i>
                </div>
                <div class="glass-card stat-card stat-card-clickable" onclick="adminManager.switchSection('company-requests')" title="عرض موظفي الشركة">
                    <div class="stat-icon" style="background: rgba(16, 185, 129, 0.2);">
                        <i class="fas fa-building" style="color: #10b981;"></i>
                    </div>
                    <div class="stat-info">
                        <h3>${stats.companyTotalRequests}</h3>
                        <p>موظفي الشركة</p>
                    </div>
                    <i class="fas fa-arrow-left stat-arrow"></i>
                </div>
            </div>
        `;
    }

    /**
     * Toggle request status dropdown
     */
    toggleRequestStatusDropdown(event) {
        event.stopPropagation();
        const dropdown = document.getElementById('requestStatusDropdown');
        if (dropdown) {
            dropdown.style.display = dropdown.style.display === 'none' ? 'block' : 'none';
        }
    }

    /**
     * Select request status and navigate
     */
    selectRequestStatus(status) {
        const dropdown = document.getElementById('requestStatusDropdown');
        if (dropdown) {
            dropdown.style.display = 'none';
        }
        
        // Map status to filter
        let filter = 'All';
        if (status === 'All') {
            filter = 'All';
        } else if (status === 'Received') {
            filter = 'received';
        } else if (status === 'Waiting Inspection') {
            filter = 'waiting';
        } else if (status === 'Under Maintenance') {
            filter = 'maintenance';
        } else if (status === 'Waiting Parts') {
            filter = 'waiting_parts';
        } else if (status === 'Ready') {
            filter = 'ready';
        } else if (status === 'Delivered') {
            filter = 'delivered';
        }
        
        this.openStatFilter('requests', filter);
    }

    /**
     * Calculate dashboard statistics
     */
    calculateStatistics() {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Filter out Hikvision requests from normal requests
        const normalRequests = this.requests.filter(r => 
            (r.requestType !== 'hikvision' && r.request_type !== 'hikvision')
        );

        console.log('📊 Today:', today);
        console.log('📊 Total normal requests:', normalRequests.length);
        console.log('📊 Total bulk requests:', this.bulkRequests.length);
        console.log('📊 Total company requests:', this.companyRequests.length);

        // Today's orders from all request types
        const todayNormalOrders = normalRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            const isToday = requestDate >= today;
            const isNotHikvision = (r.requestType !== 'hikvision' && r.request_type !== 'hikvision');
            console.log('📊 Normal request:', r.requestNumber, 'Date:', r.createdAt, 'Is today:', isToday, 'Not Hikvision:', isNotHikvision);
            return isToday && isNotHikvision;
        });
        const todayBulkOrders = this.bulkRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            const isToday = requestDate >= today;
            console.log('📊 Bulk request:', r.requestNumber, 'Date:', r.createdAt, 'Is today:', isToday);
            return isToday;
        });
        const todayCompanyOrders = this.companyRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            const isToday = requestDate >= today;
            console.log('📊 Company request:', r.requestNumber, 'Date:', r.createdAt, 'Is today:', isToday);
            return isToday;
        });
        const todayOrders = todayNormalOrders.length + todayBulkOrders.length + todayCompanyOrders.length;

        // Today's laptop orders (all types combined, excluding Hikvision)
        const todayLaptopOrders = todayNormalOrders.length + todayBulkOrders.length + todayCompanyOrders.length;

        console.log('📊 Today normal orders:', todayNormalOrders.length);
        console.log('📊 Today bulk orders:', todayBulkOrders.length);
        console.log('📊 Today company orders:', todayCompanyOrders.length);
        console.log('📊 Total today orders:', todayOrders);

        const totalRevenue = normalRequests
            .filter(r => r.cost && r.cost > 0)
            .reduce((sum, r) => sum + (r.cost || 0), 0);

        // Company requests stats (separate)
        const companyRevenue = this.companyRequests
            .filter(r => r.cost && r.cost > 0)
            .reduce((sum, r) => sum + (r.cost || 0), 0);

        const companyOpenRequests = this.companyRequests.filter(r =>
            ['Received', 'Waiting Inspection', 'Under Maintenance', 'Waiting Parts'].includes(r.status)
        );
        const companyCompletedRequests = this.companyRequests.filter(r => r.status === 'Delivered');

        // Bulk requests stats (separate)
        const bulkRevenue = this.bulkRequests
            .filter(r => r.cost && r.cost > 0)
            .reduce((sum, r) => sum + (r.cost || 0), 0);

        const bulkOpenRequests = this.bulkRequests.filter(r =>
            ['Received', 'Waiting Inspection', 'Under Maintenance', 'Waiting Parts'].includes(r.status)
        );
        const bulkCompletedRequests = this.bulkRequests.filter(r => r.status === 'Delivered');

        // Normal requests stats (separate)
        const openRequests = normalRequests.filter(r =>
            ['Received', 'Waiting Inspection', 'Under Maintenance', 'Waiting Parts'].includes(r.status)
        );
        const completedRequests = normalRequests.filter(r => r.status === 'Delivered');

        // Laptops under maintenance (all types)
        const maintenanceStatuses = ['Under Maintenance', 'Waiting Inspection', 'Waiting Parts'];
        
        // Normal requests: each request = 1 laptop
        const normalLaptopsUnderMaintenance = normalRequests.filter(r =>
            maintenanceStatuses.includes(r.status)
        ).length;

        // Company requests: each request = 1 laptop
        const companyLaptopsUnderMaintenance = this.companyRequests.filter(r =>
            maintenanceStatuses.includes(r.status)
        ).length;

        // Bulk requests: count devices with maintenance status
        let bulkLaptopsUnderMaintenance = 0;
        this.bulkRequests.forEach(bulkRequest => {
            if (maintenanceStatuses.includes(bulkRequest.status)) {
                // Count all devices in this bulk request
                bulkLaptopsUnderMaintenance += (bulkRequest.devices || []).length;
            }
        });

        const totalLaptopsUnderMaintenance = normalLaptopsUnderMaintenance + companyLaptopsUnderMaintenance + bulkLaptopsUnderMaintenance;

        // Received laptops (all types)
        const receivedStatus = 'Received';
        
        // Normal requests: each request = 1 laptop
        const normalLaptopsReceived = normalRequests.filter(r => r.status === receivedStatus).length;

        // Company requests: each request = 1 laptop
        const companyLaptopsReceived = this.companyRequests.filter(r => r.status === receivedStatus).length;

        // Bulk requests: count devices with received status
        let bulkLaptopsReceived = 0;
        this.bulkRequests.forEach(bulkRequest => {
            if (bulkRequest.status === receivedStatus) {
                // Count all devices in this bulk request
                bulkLaptopsReceived += (bulkRequest.devices || []).length;
            }
        });

        const totalLaptopsReceived = normalLaptopsReceived + companyLaptopsReceived + bulkLaptopsReceived;

        // Calculate status distributions for better analytics
        const calculateStatusDistribution = (requests) => {
            const distribution = {
                'Received': 0,
                'Waiting Inspection': 0,
                'Under Maintenance': 0,
                'Waiting Parts': 0,
                'Ready': 0,
                'Delivered': 0
            };
            
            requests.forEach(r => {
                if (distribution.hasOwnProperty(r.status)) {
                    distribution[r.status]++;
                }
            });
            
            const total = Object.values(distribution).reduce((sum, val) => sum + val, 0);
            const percentages = {};
            
            Object.keys(distribution).forEach(status => {
                percentages[status] = total > 0 ? ((distribution[status] / total) * 100).toFixed(1) : 0;
            });
            
            return { distribution, percentages, total };
        };

        const normalStats = calculateStatusDistribution(normalRequests);
        
        // Calculate bulk devices distribution
        const bulkDevices = [];
        this.bulkRequests.forEach(bulk => {
            if (bulk.devices && bulk.devices.length > 0) {
                bulk.devices.forEach(device => bulkDevices.push(device));
            }
        });
        const bulkStats = calculateStatusDistribution(bulkDevices);
        
        const companyStats = calculateStatusDistribution(this.companyRequests);

        return {
            // Normal requests stats
            totalRequests: normalRequests.length,
            completedRequests: completedRequests.length,
            todayOrders: todayOrders,
            todayLaptopOrders: todayLaptopOrders,
            totalRevenue: totalRevenue,
            normalStatusDistribution: normalStats,
            
            // Company requests stats (separate)
            companyTotalRequests: this.companyRequests.length,
            companyOpenRequests: companyOpenRequests.length,
            companyCompletedRequests: companyCompletedRequests.length,
            companyRevenue: companyRevenue,
            companyStatusDistribution: companyStats,
            
            // Bulk requests stats (separate)
            bulkTotalRequests: this.bulkRequests.length,
            bulkOpenRequests: bulkOpenRequests.length,
            bulkCompletedRequests: bulkCompletedRequests.length,
            bulkRevenue: bulkRevenue,
            bulkStatusDistribution: bulkStats,
            bulkTotalDevices: bulkDevices.length,
            
            // Laptops under maintenance stats
            totalLaptopsUnderMaintenance: totalLaptopsUnderMaintenance,
            normalLaptopsUnderMaintenance: normalLaptopsUnderMaintenance,
            companyLaptopsUnderMaintenance: companyLaptopsUnderMaintenance,
            bulkLaptopsUnderMaintenance: bulkLaptopsUnderMaintenance,
            
            // Laptops received stats
            totalLaptopsReceived: totalLaptopsReceived,
            normalLaptopsReceived: normalLaptopsReceived,
            companyLaptopsReceived: companyLaptopsReceived,
            bulkLaptopsReceived: bulkLaptopsReceived,
            
            // Other stats
            totalProducts: this.products.length,
            totalOrders: this.orders.length,
            bulkRequestsCount: this.bulkRequests.length
        };
    }

    /**
     * Render charts
     */
    renderCharts() {
        this.destroyCharts();
        // Get current calculation mode from dropdown or default to 'devices'
        const mode = document.getElementById('calculationMode')?.value || 'devices';
        this.renderAllRequestsOverviewChart(mode);
    }

    /**
     * Change calculation mode for all requests overview chart
     */
    changeCalculationMode() {
        const mode = document.getElementById('calculationMode').value;
        this.renderAllRequestsOverviewChart(mode);
    }

    /**
     * Translate status to Arabic
     */
    translateStatus(status) {
        const translations = {
            'Received': 'تم الاستلام',
            'Waiting Inspection': 'بانتظار الفحص',
            'Under Maintenance': 'قيد الصيانة',
            'Waiting Parts': 'بانتظار قطع الغيار',
            'Ready': 'جاهز',
            'Delivered': 'تم التسليم'
        };
        return translations[status] || status;
    }

    /**
     * Update distribution details panel
     */
    updateDistributionDetails(statusCounts, detailedCounts, total, calculationMode) {
        const detailsContainer = document.getElementById('distributionStats');
        if (!detailsContainer) return;

        const unit = calculationMode === 'devices' ? 'جهاز' : 'طلب';
        
        let html = `
            <div style="background: rgba(59, 130, 246, 0.1); border: 1px solid rgba(59, 130, 246, 0.3); border-radius: 8px; padding: 0.75rem;">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <span style="color: #94a3b8; font-size: 0.875rem;">الإجمالي</span>
                    <span style="color: #3b82f6; font-weight: 700; font-size: 1.25rem;">${total} ${unit}</span>
                </div>
            </div>
            
            <div style="background: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.3); border-radius: 8px; padding: 0.75rem;">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <span style="color: #94a3b8; font-size: 0.875rem;">الطلبات العادية</span>
                    <span style="color: #10b981; font-weight: 600; font-size: 1rem;">${detailedCounts.normalRequests}</span>
                </div>
            </div>
            
            <div style="background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.3); border-radius: 8px; padding: 0.75rem;">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <span style="color: #94a3b8; font-size: 0.875rem;">طلبات الجملة</span>
                    <span style="color: #f59e0b; font-weight: 600; font-size: 1rem;">${calculationMode === 'devices' ? detailedCounts.bulkDevices : detailedCounts.bulkRequests}</span>
                </div>
                ${calculationMode === 'devices' ? `<div style="font-size: 0.75rem; color: #64748b; margin-top: 0.25rem;">${detailedCounts.bulkRequests} طلب يحتوي على ${detailedCounts.bulkDevices} جهاز</div>` : ''}
            </div>
            
            <div style="background: rgba(139, 92, 246, 0.1); border: 1px solid rgba(139, 92, 246, 0.3); border-radius: 8px; padding: 0.75rem;">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <span style="color: #94a3b8; font-size: 0.875rem;">طلبات الشركات</span>
                    <span style="color: #8b5cf6; font-weight: 600; font-size: 1rem;">${detailedCounts.companyRequests}</span>
                </div>
            </div>
            
            <div style="border-top: 1px solid rgba(255,255,255,0.1); padding-top: 0.75rem; margin-top: 0.5rem;">
                <h5 style="margin: 0 0 0.5rem 0; color: #e2e8f0; font-size: 0.875rem;">التوزيع حسب الحالة:</h5>
        `;

        Object.entries(statusCounts).forEach(([status, count]) => {
            if (count > 0) {
                const percentage = ((count / total) * 100).toFixed(1);
                const statusColors = {
                    'Received': '#3b82f6',
                    'Waiting Inspection': '#f59e0b',
                    'Under Maintenance': '#8b5cf6',
                    'Waiting Parts': '#ec4899',
                    'Ready': '#10b981',
                    'Delivered': '#22c55e'
                };
                const color = statusColors[status] || '#94a3b8';
                
                html += `
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem;">
                        <div style="display: flex; align-items: center; gap: 0.5rem;">
                            <div style="width: 8px; height: 8px; border-radius: 50%; background: ${color};"></div>
                            <span style="color: #94a3b8; font-size: 0.8rem;">${this.translateStatus(status)}</span>
                        </div>
                        <div style="text-align: left;">
                            <span style="color: #e2e8f0; font-weight: 600; font-size: 0.875rem;">${count}</span>
                            <span style="color: #64748b; font-size: 0.75rem;">(${percentage}%)</span>
                        </div>
                    </div>
                `;
            }
        });

        html += '</div>';
        detailsContainer.innerHTML = html;
    }

    /**
     * Destroy existing charts
     */
    destroyCharts() {
        Object.values(this.charts).forEach(chart => {
            if (chart) chart.destroy();
        });
        this.charts = {};
    }

    /**
     * Render requests chart - Enhanced with professional distribution based on real data
     */
    renderRequestsChart() {
        const ctx = document.getElementById('requestsChart');
        if (!ctx) return;

        const statusCounts = {
            'Received': 0,
            'Waiting Inspection': 0,
            'Under Maintenance': 0,
            'Waiting Parts': 0,
            'Ready': 0,
            'Delivered': 0
        };

        // Count real data from actual requests
        this.requests.forEach(r => {
            if (statusCounts.hasOwnProperty(r.status)) {
                statusCounts[r.status]++;
            }
        });

        const labels = Object.keys(statusCounts).map(status => this.translateStatus(status));
        const data = Object.values(statusCounts);
        const total = data.reduce((sum, val) => sum + val, 0);

        // If no data, show message
        if (total === 0) {
            ctx.parentElement.innerHTML = `
                <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; color: #94a3b8;">
                    <i class="fas fa-chart-pie" style="font-size: 3rem; margin-bottom: 1rem; opacity: 0.5;"></i>
                    <p style="text-align: center;">لا توجد بيانات كافية للعرض</p>
                </div>
            `;
            return;
        }

        // Professional color scheme with gradients based on workflow logic
        const backgroundColors = [
            'rgba(59, 130, 246, 0.8)',   // Received - Start of process (Blue)
            'rgba(245, 158, 11, 0.8)',   // Waiting Inspection - Next step (Amber)
            'rgba(139, 92, 246, 0.8)',   // Under Maintenance - Active work (Purple)
            'rgba(236, 72, 153, 0.8)',   // Waiting Parts - Blocked (Pink)
            'rgba(16, 185, 129, 0.8)',   // Ready - Near completion (Emerald)
            'rgba(34, 197, 94, 0.8)'     // Delivered - Completed (Green)
        ];

        const borderColors = [
            '#3b82f6',
            '#f59e0b',
            '#8b5cf6',
            '#ec4899',
            '#10b981',
            '#22c55e'
        ];

        this.charts.requests = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: labels,
                datasets: [{
                    data: data,
                    backgroundColor: backgroundColors,
                    borderColor: borderColors,
                    borderWidth: 2,
                    hoverOffset: 10
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '65%',
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: {
                            color: '#94a3b8',
                            padding: 15,
                            font: {
                                size: 12,
                                family: 'Tajawal, sans-serif'
                            },
                            usePointStyle: true,
                            pointStyle: 'circle',
                            generateLabels: function(chart) {
                                const data = chart.data;
                                return data.labels.map((label, i) => {
                                    const value = data.datasets[0].data[i];
                                    const percentage = total > 0 ? ((value / total) * 100).toFixed(1) : 0;
                                    return {
                                        text: `${label}: ${value} (${percentage}%)`,
                                        fillStyle: data.datasets[0].backgroundColor[i],
                                        hidden: false,
                                        index: i
                                    };
                                });
                            }
                        }
                    },
                    tooltip: {
                        backgroundColor: 'rgba(15, 23, 42, 0.9)',
                        titleColor: '#e2e8f0',
                        bodyColor: '#94a3b8',
                        borderColor: 'rgba(59, 130, 246, 0.3)',
                        borderWidth: 1,
                        padding: 12,
                        callbacks: {
                            label: function(context) {
                                const value = context.raw;
                                const percentage = total > 0 ? ((value / total) * 100).toFixed(1) : 0;
                                return [
                                    `العدد: ${value}`,
                                    `النسبة: ${percentage}%`,
                                    `من إجمالي ${total} طلب`
                                ];
                            }
                        }
                    }
                },
                animation: {
                    animateRotate: true,
                    animateScale: true,
                    duration: 1000,
                    easing: 'easeOutQuart'
                }
            }
        });
    }

    /**
     * Render bulk requests chart - Based on real device data
     */
    renderBulkRequestsChart() {
        const ctx = document.getElementById('bulkRequestsChart');
        if (!ctx) return;

        const statusCounts = {
            'Received': 0,
            'Waiting Inspection': 0,
            'Under Maintenance': 0,
            'Waiting Parts': 0,
            'Ready': 0,
            'Delivered': 0
        };

        // Count real devices from bulk requests
        let totalDevices = 0;
        this.bulkRequests.forEach(bulk => {
            if (bulk.devices && bulk.devices.length > 0) {
                bulk.devices.forEach(device => {
                    if (statusCounts.hasOwnProperty(device.status)) {
                        statusCounts[device.status]++;
                        totalDevices++;
                    }
                });
            }
        });

        const labels = Object.keys(statusCounts).map(status => this.translateStatus(status));
        const data = Object.values(statusCounts);
        const total = data.reduce((sum, val) => sum + val, 0);

        // If no data, show message
        if (total === 0) {
            ctx.parentElement.innerHTML = `
                <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; color: #94a3b8;">
                    <i class="fas fa-boxes" style="font-size: 3rem; margin-bottom: 1rem; opacity: 0.5;"></i>
                    <p style="text-align: center;">لا توجد أجهزة في طلبات الجملة</p>
                </div>
            `;
            return;
        }

        // Orange gradient theme for bulk requests
        const backgroundColors = [
            'rgba(245, 158, 11, 0.8)',   // Received
            'rgba(251, 146, 60, 0.8)',   // Waiting Inspection
            'rgba(234, 88, 12, 0.8)',    // Under Maintenance
            'rgba(194, 65, 12, 0.8)',    // Waiting Parts
            'rgba(154, 52, 18, 0.8)',    // Ready
            'rgba(124, 45, 18, 0.8)'     // Delivered
        ];

        this.charts.bulkRequests = new Chart(ctx, {
            type: 'polarArea',
            data: {
                labels: labels,
                datasets: [{
                    data: data,
                    backgroundColor: backgroundColors,
                    borderWidth: 2,
                    borderColor: '#1e293b'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: {
                            color: '#94a3b8',
                            padding: 12,
                            font: {
                                size: 11,
                                family: 'Tajawal, sans-serif'
                            },
                            generateLabels: function(chart) {
                                const data = chart.data;
                                return data.labels.map((label, i) => {
                                    const value = data.datasets[0].data[i];
                                    const percentage = total > 0 ? ((value / total) * 100).toFixed(1) : 0;
                                    return {
                                        text: `${label}: ${value} (${percentage}%)`,
                                        fillStyle: data.datasets[0].backgroundColor[i],
                                        hidden: false,
                                        index: i
                                    };
                                });
                            }
                        }
                    },
                    tooltip: {
                        backgroundColor: 'rgba(15, 23, 42, 0.9)',
                        callbacks: {
                            label: function(context) {
                                const value = context.raw;
                                const percentage = total > 0 ? ((value / total) * 100).toFixed(1) : 0;
                                return [
                                    `العدد: ${value}`,
                                    `النسبة: ${percentage}%`,
                                    `من إجمالي ${total} جهاز`
                                ];
                            }
                        }
                    }
                },
                scales: {
                    r: {
                        ticks: {
                            display: false
                        },
                        grid: {
                            color: 'rgba(148, 163, 184, 0.1)'
                        }
                    }
                }
            }
        });
    }

    /**
     * Render company requests chart - Based on real company request data
     */
    renderCompanyRequestsChart() {
        const ctx = document.getElementById('companyRequestsChart');
        if (!ctx) return;

        const statusCounts = {
            'Received': 0,
            'Waiting Inspection': 0,
            'Under Maintenance': 0,
            'Waiting Parts': 0,
            'Ready': 0,
            'Delivered': 0
        };

        // Count real company requests
        this.companyRequests.forEach(r => {
            if (statusCounts.hasOwnProperty(r.status)) {
                statusCounts[r.status]++;
            }
        });

        const labels = Object.keys(statusCounts).map(status => this.translateStatus(status));
        const data = Object.values(statusCounts);
        const total = data.reduce((sum, val) => sum + val, 0);

        // If no data, show message
        if (total === 0) {
            ctx.parentElement.innerHTML = `
                <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; color: #94a3b8;">
                    <i class="fas fa-building" style="font-size: 3rem; margin-bottom: 1rem; opacity: 0.5;"></i>
                    <p style="text-align: center;">لا توجد طلبات شركات</p>
                </div>
            `;
            return;
        }

        // Purple gradient theme for company requests
        const backgroundColors = [
            'rgba(139, 92, 246, 0.8)',   // Received
            'rgba(124, 58, 237, 0.8)',   // Waiting Inspection
            'rgba(109, 40, 217, 0.8)',   // Under Maintenance
            'rgba(168, 85, 247, 0.8)',   // Waiting Parts
            'rgba(192, 132, 252, 0.8)', // Ready
            'rgba(217, 70, 239, 0.8)'    // Delivered
        ];

        this.charts.companyRequests = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'طلبات الشركات',
                    data: data,
                    backgroundColor: backgroundColors,
                    borderColor: backgroundColors.map(color => color.replace('0.8', '1')),
                    borderWidth: 2,
                    borderRadius: 8
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: false
                    },
                    tooltip: {
                        backgroundColor: 'rgba(15, 23, 42, 0.9)',
                        callbacks: {
                            label: function(context) {
                                const value = context.raw;
                                const percentage = total > 0 ? ((value / total) * 100).toFixed(1) : 0;
                                return [
                                    `العدد: ${value}`,
                                    `النسبة: ${percentage}%`,
                                    `من إجمالي ${total} طلب`
                                ];
                            }
                        }
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        ticks: {
                            color: '#94a3b8',
                            stepSize: 1
                        },
                        grid: {
                            color: 'rgba(148, 163, 184, 0.1)'
                        }
                    },
                    x: {
                        ticks: {
                            color: '#94a3b8',
                            font: {
                                size: 10
                            }
                        },
                        grid: {
                            display: false
                        }
                    }
                }
            }
        });
    }

    /**
     * Render all requests overview chart - Combined view based on real data
     * @param {string} calculationMode - 'devices' (count each device) or 'requests' (count each request)
     */
    renderAllRequestsOverviewChart(calculationMode = 'devices') {
        const ctx = document.getElementById('allRequestsOverviewChart');
        if (!ctx) return;

        // Calculate combined status counts from all request types
        const combinedStatusCounts = {
            'Received': 0,
            'Waiting Inspection': 0,
            'Under Maintenance': 0,
            'Waiting Parts': 0,
            'Ready': 0,
            'Delivered': 0
        };

        // Track detailed counts for better insights
        const detailedCounts = {
            normalRequests: 0,
            bulkRequests: 0,
            bulkDevices: 0,
            companyRequests: 0
        };

        // Add normal requests
        this.requests.forEach(r => {
            if (combinedStatusCounts.hasOwnProperty(r.status)) {
                combinedStatusCounts[r.status]++;
                detailedCounts.normalRequests++;
            }
        });

        // Add bulk requests based on calculation mode
        this.bulkRequests.forEach(bulk => {
            if (calculationMode === 'devices') {
                // Count each device separately (more detailed)
                if (bulk.devices && bulk.devices.length > 0) {
                    bulk.devices.forEach(device => {
                        if (combinedStatusCounts.hasOwnProperty(device.status)) {
                            combinedStatusCounts[device.status]++;
                            detailedCounts.bulkDevices++;
                        }
                    });
                }
            } else {
                // Count each bulk request as one (regardless of device count)
                if (combinedStatusCounts.hasOwnProperty(bulk.status)) {
                    combinedStatusCounts[bulk.status]++;
                    detailedCounts.bulkRequests++;
                }
            }
        });

        // Add company requests
        this.companyRequests.forEach(r => {
            if (combinedStatusCounts.hasOwnProperty(r.status)) {
                combinedStatusCounts[r.status]++;
                detailedCounts.companyRequests++;
            }
        });

        const labels = Object.keys(combinedStatusCounts).map(status => this.translateStatus(status));
        const data = Object.values(combinedStatusCounts);
        const total = data.reduce((sum, val) => sum + val, 0);

        // Calculate mode description
        const modeDescription = calculationMode === 'devices' 
            ? 'حسب الأجهزة الفعلية' 
            : 'حسب عدد الطلبات';

        // If no data, show message
        if (total === 0) {
            ctx.parentElement.innerHTML = `
                <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; color: #94a3b8;">
                    <i class="fas fa-chart-pie" style="font-size: 4rem; margin-bottom: 1rem; opacity: 0.5;"></i>
                    <p style="text-align: center; font-size: 1.1rem;">لا توجد بيانات كافية للعرض</p>
                    <p style="text-align: center; font-size: 0.9rem; margin-top: 0.5rem;">أضف طلبات لبدء التحليل</p>
                </div>
            `;
            return;
        }

        // Premium gradient colors based on workflow logic
        const backgroundColors = [
            'rgba(59, 130, 246, 0.9)',   // Received - Start of process (Premium Blue)
            'rgba(245, 158, 11, 0.9)',   // Waiting Inspection - Next step (Amber)
            'rgba(139, 92, 246, 0.9)',   // Under Maintenance - Active work (Purple)
            'rgba(236, 72, 153, 0.9)',   // Waiting Parts - Blocked (Pink)
            'rgba(16, 185, 129, 0.9)',   // Ready - Near completion (Emerald)
            'rgba(34, 197, 94, 0.9)'     // Delivered - Completed (Green)
        ];

        // Register custom plugin for center text
        const centerTextPlugin = {
            id: 'centerText',
            beforeDraw: (chart) => {
                const ctx = chart.ctx;
                const centerX = (chart.chartArea.left + chart.chartArea.right) / 2;
                const centerY = (chart.chartArea.top + chart.chartArea.bottom) / 2;
                
                ctx.save();
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                
                // Draw total count
                ctx.font = 'bold 24px Tajawal, sans-serif';
                ctx.fillStyle = '#e2e8f0';
                ctx.fillText(total.toString(), centerX, centerY - 10);
                
                // Draw mode label
                ctx.font = '12px Tajawal, sans-serif';
                ctx.fillStyle = '#94a3b8';
                ctx.fillText(modeDescription, centerX, centerY + 15);
                
                ctx.restore();
            }
        };

        // Update distribution details panel
        this.updateDistributionDetails(combinedStatusCounts, detailedCounts, total, calculationMode);

        this.charts.allRequestsOverview = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: labels,
                datasets: [{
                    data: data,
                    backgroundColor: backgroundColors,
                    borderColor: '#1e293b',
                    borderWidth: 3,
                    hoverOffset: 15
                }]
            },
            plugins: [centerTextPlugin],
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '50%',
                plugins: {
                    legend: {
                        position: 'right',
                        labels: {
                            color: '#e2e8f0',
                            padding: 20,
                            font: {
                                size: 13,
                                family: 'Tajawal, sans-serif',
                                weight: '600'
                            },
                            usePointStyle: true,
                            pointStyle: 'circle',
                            generateLabels: function(chart) {
                                const data = chart.data;
                                return data.labels.map((label, i) => {
                                    const value = data.datasets[0].data[i];
                                    const percentage = total > 0 ? ((value / total) * 100).toFixed(1) : 0;
                                    return {
                                        text: `${label}: ${value} (${percentage}%)`,
                                        fillStyle: data.datasets[0].backgroundColor[i],
                                        hidden: false,
                                        index: i
                                    };
                                });
                            }
                        }
                    },
                    tooltip: {
                        backgroundColor: 'rgba(15, 23, 42, 0.95)',
                        titleColor: '#e2e8f0',
                        bodyColor: '#94a3b8',
                        borderColor: 'rgba(59, 130, 246, 0.5)',
                        borderWidth: 2,
                        padding: 16,
                        titleFont: {
                            size: 14,
                            family: 'Tajawal, sans-serif',
                            weight: 'bold'
                        },
                        bodyFont: {
                            size: 13,
                            family: 'Tajawal, sans-serif'
                        },
                        callbacks: {
                            label: function(context) {
                                const value = context.raw;
                                const percentage = total > 0 ? ((value / total) * 100).toFixed(1) : 0;
                                return [
                                    `العدد: ${value}`,
                                    `النسبة: ${percentage}%`,
                                    `من إجمالي ${total} ${calculationMode === 'devices' ? 'جهاز' : 'طلب'}`
                                ];
                            }
                        }
                    }
                },
                animation: {
                    animateRotate: true,
                    animateScale: true,
                    duration: 1500,
                    easing: 'easeOutElastic'
                }
            }
        });
    }

    /**
     * Render products chart
     */
    renderProductsChart() {
        const ctx = document.getElementById('productsChart');
        if (!ctx) return;

        const categoryCounts = {};
        storage.getCategories().forEach(cat => categoryCounts[cat] = 0);
        
        this.products.forEach(p => {
            if (categoryCounts.hasOwnProperty(p.category)) {
                categoryCounts[p.category]++;
            }
        });

        this.charts.products = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: Object.keys(categoryCounts),
                datasets: [{
                    label: 'Products',
                    data: Object.values(categoryCounts),
                    backgroundColor: [
                        '#3b82f6',
                        '#10b981',
                        '#f59e0b',
                        '#ef4444',
                        '#8b5cf6',
                        '#ec4899',
                        '#06b6d4',
                        '#84cc16',
                        '#f97316'
                    ],
                    borderRadius: 8
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: false
                    }
                },
                scales: {
                    x: {
                        grid: {
                            display: false
                        },
                        ticks: {
                            color: '#94a3b8'
                        }
                    },
                    y: {
                        grid: {
                            color: 'rgba(148, 163, 184, 0.1)'
                        },
                        ticks: {
                            color: '#94a3b8'
                        }
                    }
                }
            }
        });
    }

    /**
     * Render users management
     */
    renderUsers() {
        const container = document.getElementById('usersContainer');
        if (!container) return;

        if (this.users.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-users"></i>
                    <h3>لا يوجد مستخدمين</h3>
                    <p>لا يوجد مستخدمين في النظام حالياً.</p>
                    <button class="btn btn-primary" onclick="adminManager.showAddUserModal()">
                        <i class="fas fa-plus"></i> إضافة مستخدم جديد
                    </button>
                </div>
            `;
            return;
        }

        container.innerHTML = `
            <div style="display: flex; gap: 1rem; margin-bottom: 2rem;">
                <button class="btn btn-primary" onclick="adminManager.showAddUserModal()">
                    <i class="fas fa-plus"></i> إضافة مستخدم جديد
                </button>
            </div>
            <div style="display: grid; gap: 1rem;">
                ${this.users.map(user => `
                    <div class="glass-card user-card">
                        <div class="user-card-header">
                            <div class="user-avatar">${(user.name || user.username || '؟').charAt(0).toUpperCase()}</div>
                            <div class="user-info">
                                <h4>${user.name || user.username || ''}</h4>
                                <p>${user.email || user.username}</p>
                            </div>
                            <span class="user-role user-role-${user.role}">
                                ${user.role === 'admin' ? 'مدير' : user.role === 'super_admin' ? 'مدير عام' : 'مستخدم'}
                            </span>
                        </div>
                        <div class="user-actions">
                            <button class="btn btn-primary" onclick="adminManager.editUser(${user.id})">
                                <i class="fas fa-edit"></i> تعديل
                            </button>
                            ${user.id !== (this.currentUser && this.currentUser.id) && user.role !== 'super_admin' ? `
                                <button class="btn btn-danger" onclick="adminManager.deleteUser(${user.id})">
                                    <i class="fas fa-trash"></i> حذف
                                </button>
                            ` : ''}
                        </div>
                    </div>
                `).join('')}
            </div>
        `;
    }

    /**
     * Show add user modal
     */
    showAddUserModal() {
        const content = `
            <form id="addUserForm">
                <div class="form-group">
                    <label class="form-label">الاسم</label>
                    <input type="text" class="form-input" name="name" required placeholder="أدخل الاسم">
                </div>
                <div class="form-group">
                    <label class="form-label">اسم المستخدم</label>
                    <input type="text" class="form-input" name="username" required placeholder="أدخل اسم المستخدم">
                </div>
                <div class="form-group">
                    <label class="form-label">كلمة المرور</label>
                    <input type="password" class="form-input" name="password" required placeholder="أدخل كلمة المرور">
                </div>
                <div class="form-group">
                    <label class="form-label">البريد الإلكتروني</label>
                    <input type="email" class="form-input" name="email" placeholder="أدخل البريد الإلكتروني">
                </div>
                <div class="form-group">
                    <label class="form-label">الصلاحية</label>
                    <select class="form-select" name="role">
                        <option value="employee">موظف</option>
                        <option value="technician">فني</option>
                        <option value="admin">مدير</option>
                        ${this.currentUser.role === 'super_admin' ? '<option value="super_admin">مدير عام</option>' : ''}
                    </select>
                </div>
                <button type="submit" class="btn btn-primary" style="width: 100%;">
                    <i class="fas fa-plus"></i> إضافة المستخدم
                </button>
            </form>
        `;

        modalManager.create('add-user', 'إضافة مستخدم جديد', content);
        modalManager.open('add-user');

        const form = document.getElementById('addUserForm');
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            
            const userData = {
                name: form.name.value,
                username: form.username.value,
                password: form.password.value,
                email: form.email.value,
                role: form.role.value
            };

            storage.createUser(userData);
            this.loadData();
            this.renderUsers();
            modalManager.close('add-user');
            toast.success('تم إضافة المستخدم بنجاح');
        });
    }

    /**
     * Edit user
     */
    editUser(userId) {
        const user = storage.getUserById(userId);
        if (!user) return;

        const content = `
            <form id="editUserForm">
                <div class="form-group">
                    <label class="form-label">الاسم</label>
                    <input type="text" class="form-input" name="name" value="${user.name}" required>
                </div>
                <div class="form-group">
                    <label class="form-label">اسم المستخدم</label>
                    <input type="text" class="form-input" name="username" value="${user.username}" required>
                </div>
                <div class="form-group">
                    <label class="form-label">كلمة المرور (اتركها فارغة للحفاظ على الحالية)</label>
                    <input type="password" class="form-input" name="password">
                </div>
                <div class="form-group">
                    <label class="form-label">البريد الإلكتروني</label>
                    <input type="email" class="form-input" name="email" value="${user.email || ''}">
                </div>
                <div class="form-group">
                    <label class="form-label">الصلاحية</label>
                    <select class="form-select" name="role">
                        <option value="employee" ${user.role === 'employee' ? 'selected' : ''}>موظف</option>
                        <option value="technician" ${user.role === 'technician' ? 'selected' : ''}>فني</option>
                        <option value="admin" ${user.role === 'admin' ? 'selected' : ''}>مدير</option>
                        ${this.currentUser.role === 'super_admin' ? `<option value="super_admin" ${user.role === 'super_admin' ? 'selected' : ''}>مدير عام</option>` : ''}
                    </select>
                </div>
                <button type="submit" class="btn btn-primary" style="width: 100%;">
                    <i class="fas fa-save"></i> حفظ التغييرات
                </button>
            </form>
        `;

        modalManager.create('edit-user', 'تعديل المستخدم', content);
        modalManager.open('edit-user');

        const form = document.getElementById('editUserForm');
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            
            const userData = {
                name: form.name.value,
                username: form.username.value,
                email: form.email.value,
                role: form.role.value
            };

            if (form.password.value) {
                userData.password = form.password.value;
            }

            storage.updateUser(userId, userData);
            this.loadData();
            this.renderUsers();
            modalManager.close('edit-user');
            toast.success('تم تحديث المستخدم بنجاح');
        });
    }

    /**
     * Delete user
     */
    deleteUser(userId) {
        if (userId === this.currentUser.id) {
            toast.error('لا يمكنك حذف حسابك الخاص');
            return;
        }

        const content = `
            <div>
                <p style="margin-bottom: 1rem;">هل أنت متأكد من حذف هذا المستخدم؟ هذا الإجراء لا يمكن التراجع عنه.</p>
                <div style="display: flex; gap: 1rem; justify-content: flex-end;">
                    <button class="btn btn-secondary" onclick="modalManager.close('delete-user')">إلغاء</button>
                    <button class="btn btn-danger" onclick="adminManager.confirmDeleteUser(${userId})">حذف</button>
                </div>
            </div>
        `;

        modalManager.create('delete-user', 'حذف المستخدم', content);
        modalManager.open('delete-user');
    }

    /**
     * Confirm delete user
     */
    confirmDeleteUser(userId) {
        storage.deleteUser(userId);
        this.loadData();
        this.renderUsers();
        modalManager.close('delete-user');
        toast.success('تم حذف المستخدم بنجاح');
    }

    /**
     * Render products management
     */
    renderProductsManagement() {
        const container = document.getElementById('productsManagementContainer');
        if (!container) return;

        if (this.products.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-box"></i>
                    <h3>لا توجد منتجات</h3>
                    <p>لا توجد منتجات في النظام حالياً.</p>
                    <button class="btn btn-primary" onclick="adminManager.showAddProductModal()">
                        <i class="fas fa-plus"></i> إضافة منتج جديد
                    </button>
                </div>
            `;
            return;
        }

        container.innerHTML = `
            <div style="display: flex; gap: 1rem; margin-bottom: 2rem;">
                <button class="btn btn-primary" onclick="adminManager.showAddProductModal()">
                    <i class="fas fa-plus"></i> إضافة منتج جديد
                </button>
            </div>
            <div class="table-container">
                <table class="table">
                    <thead>
                        <tr>
                            <th>المنتج</th>
                            <th>التصنيف</th>
                            <th>السعر</th>
                            <th>المخزون</th>
                            <th>الحالة</th>
                            <th>الإجراءات</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${this.products.map(product => `
                            <tr>
                                <td>
                                    <div style="display: flex; align-items: center; gap: 0.5rem;">
                                        <img src="${product.image || 'assets/images/yas-logo-clean.png'}" alt="${product.name || ''}" onerror="this.onerror=null;this.src='assets/images/yas-logo-clean.png';"
                                             style="width: 40px; height: 40px; border-radius: 4px; object-fit: cover; background:#F1F5F9;">
                                        <span>${product.name}</span>
                                    </div>
                                </td>
                                <td>${product.category}</td>
                                <td>${Number(product.price || 0).toFixed(2)} ج.م</td>
                                <td>${product.stock}</td>
                                <td>
                                    <span class="status-badge ${product.stock > 0 ? 'status-active' : 'status-inactive'}">
                                        ${product.stock > 0 ? 'متوفر' : 'نفدت الكمية'}
                                    </span>
                                </td>
                                <td>
                                    <button class="btn btn-primary" style="padding: 0.375rem 0.75rem; font-size: 0.875rem;" 
                                            onclick="adminManager.editProduct(${product.id})">
                                        <i class="fas fa-edit"></i>
                                    </button>
                                    <button class="btn btn-danger" style="padding: 0.375rem 0.75rem; font-size: 0.875rem;" 
                                            onclick="adminManager.deleteProduct(${product.id})">
                                        <i class="fas fa-trash"></i>
                                    </button>
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        `;
    }

    /**
     * Show add product modal
     */
    showAddProductModal() {
        const content = `
            <form id="addProductForm">
                <div class="form-group">
                    <label class="form-label">اسم المنتج</label>
                    <input type="text" class="form-input" name="name" required placeholder="أدخل اسم المنتج">
                </div>
                <div class="form-group">
                    <label class="form-label">التصنيف</label>
                    <select class="form-select" name="category">
                        <option value="لابتوب">لابتوب</option>
                        <option value="شاشة">شاشة</option>
                        <option value="رامات">رامات</option>
                        <option value="هارد">هارد/SSD</option>
                        <option value="بطارية">بطارية</option>
                        <option value="شاحن">شاحن</option>
                        <option value="اكسسوارات">اكسسوارات</option>
                        <option value="أخرى">أخرى</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">السعر (ج.م)</label>
                    <input type="number" class="form-input" name="price" step="0.01" min="0" required placeholder="أدخل السعر">
                </div>
                <div class="form-group">
                    <label class="form-label">المخزون</label>
                    <input type="number" class="form-input" name="stock" min="0" required placeholder="الكمية المتاحة">
                </div>
                <div class="form-group">
                    <label class="form-label">صورة المنتج</label>
                    <input type="file" class="form-input" name="imageFile" accept="image/*">
                    <input type="hidden" name="image" id="productImageInput">
                </div>
                <div class="form-group">
                    <label class="form-label">الوصف</label>
                    <textarea class="form-textarea" name="description" rows="3" required placeholder="وصف المنتج"></textarea>
                </div>
                <div class="form-group">
                    <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                        <input type="checkbox" name="featured" style="width: 18px; height: 18px;">
                        <span>عرض في الصفحة الرئيسية</span>
                    </label>
                </div>
                <button type="submit" class="btn btn-primary" style="width: 100%;">
                    <i class="fas fa-plus"></i> إضافة المنتج
                </button>
            </form>
        `;

        modalManager.create('add-product', 'إضافة منتج جديد', content);
        modalManager.open('add-product');

        const form = document.getElementById('addProductForm');
        const imageFile = form.querySelector('input[name="imageFile"]');
        const imageInput = document.getElementById('productImageInput');

        imageFile.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (file) {
                const reader = new FileReader();
                reader.onload = (event) => {
                    imageInput.value = event.target.result;
                };
                reader.readAsDataURL(file);
            }
        });

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            
            const productData = {
                name: form.name.value,
                category: form.category.value,
                price: parseFloat(form.price.value),
                stock: parseInt(form.stock.value),
                image: form.image.value || 'https://via.placeholder.com/300x200/1e3a8a/ffffff?text=No+Image',
                description: form.description.value,
                featured: form.featured.checked,
                createdAt: new Date().toISOString()
            };

            storage.createProduct(productData);
            this.loadData();
            this.renderProductsManagement();
            this.renderCharts();
            modalManager.close('add-product');
            toast.success('تم إضافة المنتج بنجاح');
        });
    }

    /**
     * Edit product
     */
    editProduct(productId) {
        const product = storage.getProductById(productId);
        if (!product) return;

        const content = `
            <form id="editProductForm">
                <div class="form-group">
                    <label class="form-label">اسم المنتج</label>
                    <input type="text" class="form-input" name="name" value="${product.name}" required>
                </div>
                <div class="form-group">
                    <label class="form-label">التصنيف</label>
                    <select class="form-select" name="category">
                        <option value="لابتوب" ${product.category === 'لابتوب' ? 'selected' : ''}>لابتوب</option>
                        <option value="شاشة" ${product.category === 'شاشة' ? 'selected' : ''}>شاشة</option>
                        <option value="رامات" ${product.category === 'رامات' ? 'selected' : ''}>رامات</option>
                        <option value="هارد" ${product.category === 'هارد' ? 'selected' : ''}>هارد/SSD</option>
                        <option value="بطارية" ${product.category === 'بطارية' ? 'selected' : ''}>بطارية</option>
                        <option value="شاحن" ${product.category === 'شاحن' ? 'selected' : ''}>شاحن</option>
                        <option value="اكسسوارات" ${product.category === 'اكسسوارات' ? 'selected' : ''}>اكسسوارات</option>
                        <option value="أخرى" ${product.category === 'أخرى' ? 'selected' : ''}>أخرى</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">السعر (ج.م)</label>
                    <input type="number" class="form-input" name="price" value="${product.price}" step="0.01" min="0" required>
                </div>
                <div class="form-group">
                    <label class="form-label">المخزون</label>
                    <input type="number" class="form-input" name="stock" value="${product.stock}" min="0" required>
                </div>
                <div class="form-group">
                    <label class="form-label">صورة المنتج</label>
                    <input type="file" class="form-input" name="imageFile" accept="image/*">
                    <input type="hidden" name="image" id="editProductImageInput" value="${product.image}">
                </div>
                <div class="form-group">
                    <label class="form-label">الوصف</label>
                    <textarea class="form-textarea" name="description" rows="3" required>${product.description}</textarea>
                </div>
                <div class="form-group">
                    <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                        <input type="checkbox" name="featured" style="width: 18px; height: 18px;" ${product.featured ? 'checked' : ''}>
                        <span>عرض في الصفحة الرئيسية</span>
                    </label>
                </div>
                <button type="submit" class="btn btn-primary" style="width: 100%;">
                    <i class="fas fa-save"></i> حفظ التغييرات
                </button>
            </form>
        `;

        modalManager.create('edit-product', 'تعديل المنتج', content);
        modalManager.open('edit-product');

        const form = document.getElementById('editProductForm');
        const imageFile = form.querySelector('input[name="imageFile"]');
        const imageInput = document.getElementById('editProductImageInput');

        imageFile.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (file) {
                const reader = new FileReader();
                reader.onload = (event) => {
                    imageInput.value = event.target.result;
                };
                reader.readAsDataURL(file);
            }
        });

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            
            const productData = {
                name: form.name.value,
                category: form.category.value,
                price: parseFloat(form.price.value),
                stock: parseInt(form.stock.value),
                image: form.image.value,
                description: form.description.value
            };

            storage.updateProduct(productId, productData);
            this.loadData();
            this.renderProductsManagement();
            this.renderCharts();
            modalManager.close('edit-product');
            toast.success('تم تحديث المنتج بنجاح');
        });
    }

    /**
     * Delete product
     */
    deleteProduct(productId) {
        const content = `
            <div>
                <p style="margin-bottom: 1rem;">هل أنت متأكد من حذف هذا المنتج؟ هذا الإجراء لا يمكن التراجع عنه.</p>
                <div style="display: flex; gap: 1rem; justify-content: flex-end;">
                    <button class="btn btn-secondary" onclick="modalManager.close('delete-product')">إلغاء</button>
                    <button class="btn btn-danger" onclick="adminManager.confirmDeleteProduct(${productId})">حذف</button>
                </div>
            </div>
        `;

        modalManager.create('delete-product', 'حذف المنتج', content);
        modalManager.open('delete-product');
    }

    /**
     * Confirm delete product
     */
    confirmDeleteProduct(productId) {
        storage.deleteProduct(productId);
        this.loadData();
        this.renderProductsManagement();
        this.renderCharts();
        modalManager.close('delete-product');
        toast.success('تم حذف المنتج بنجاح');
    }

    /**
     * Switch section
     */
    async switchSection(section) {
        this.currentSection = section;

        // Update URL hash for navigation persistence
        window.location.hash = section;

        // Update sidebar
        document.querySelectorAll('.sidebar-nav-link').forEach(link => {
            link.classList.remove('active');
            if (link.dataset.section === section) {
                link.classList.add('active');
            }
        });

        // Update content
        document.querySelectorAll('.dashboard-section').forEach(sec => {
            sec.classList.remove('active');
            if (sec.id === `${section}Section`) {
                sec.classList.add('active');
            }
        });

        // Load fresh data from API
        await this.loadData();

        // Render section content
        switch (section) {
            case 'dashboard':
                this.renderStats();
                this.renderCharts();
                break;
            case 'today-requests':
                this._bulkTodayFilter = null;
                this._companyTodayFilter = null;
                this.renderTodayRequests();
                break;
            case 'requests':
                this._bulkTodayFilter = null;
                this._companyTodayFilter = null;
                this.renderRequests();
                break;
            case 'bulk-requests':
                this._bulkTodayFilter = null;
                this._companyTodayFilter = null;
                this.renderBulkRequests();
                break;
            case 'company-requests':
                this._bulkTodayFilter = null;
                this._companyTodayFilter = null;
                this.renderCompanyRequests();
                break;
            case 'hikvision-requests':
                this.renderHikvisionRequests();
                break;
            case 'statistics':
                this.renderStatistics();
                break;
            case 'users':
                this._bulkTodayFilter = null;
                this._companyTodayFilter = null;
                this.renderUsers();
                break;
            case 'products':
                this._bulkTodayFilter = null;
                this._companyTodayFilter = null;
                this.renderProductsManagement();
                break;
            case 'daily-report':
                // Set today's date by default
                const dateInput = document.getElementById('reportDate');
                if (dateInput && !dateInput.value) {
                    dateInput.value = new Date().toISOString().slice(0, 10);
                }
                this.renderDailyReport();
                // Re-render on date change
                if (dateInput) {
                    dateInput.onchange = () => this.renderDailyReport();
                }
                break;
            case 'duplicate-serials':
                this.renderDuplicateSerials();
                break;
            case 'critical-orders':
                this.renderCriticalOrders();
                break;
            case 'trash':
                this._bulkTodayFilter = null;
                this._companyTodayFilter = null;
                this.renderTrash();
                break;
        }
    }

    /**
     * Filter bulk requests with search and status filter - works on device level
     */
    filterBulkRequests(bulkRequests) {
        let filtered = [...bulkRequests];
        const searchTerm = document.getElementById('bulkSearchInput')?.value?.toLowerCase() || '';
        const statusFilter = document.getElementById('bulkStatusFilter')?.value || '';

        if (searchTerm) {
            filtered = filtered.filter(r =>
                r.requestNumber.toLowerCase().includes(searchTerm) ||
                r.customerName.toLowerCase().includes(searchTerm) ||
                r.customerPhone.includes(searchTerm) ||
                (r.recordedBy && r.recordedBy.toLowerCase().includes(searchTerm)) ||
                (r.recorded_by && r.recorded_by.toLowerCase().includes(searchTerm)) ||
                (r.devices && r.devices.some(d =>
                    (d.laptopBrand && d.laptopBrand.toLowerCase().includes(searchTerm)) ||
                    (d.laptopModel && d.laptopModel.toLowerCase().includes(searchTerm)) ||
                    (d.serialNumber && d.serialNumber.toLowerCase().includes(searchTerm))
                ))
            );
        }

        // Handle today's filter
        if (this._bulkTodayFilter) {
            const todayString = this._bulkTodayFilter;
            console.log('🔍 Filtering bulk requests for today:', todayString);
            console.log('🔍 Total bulk requests before filter:', filtered.length);
            
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            filtered = filtered.filter(r => {
                const requestDate = new Date(r.createdAt || r.created_at);
                requestDate.setHours(0, 0, 0, 0);
                const isToday = requestDate.getTime() === today.getTime();
                console.log(`🔍 Request ${r.requestNumber}: ${requestDate.toISOString().slice(0, 10)} vs ${todayString} -> ${isToday ? 'TODAY' : 'NOT TODAY'}`);
                return isToday;
            });
            
            console.log('🔍 Total bulk requests after filter:', filtered.length);
        }

        if (statusFilter) {
            if (statusFilter === 'today') {
                const today = new Date().toISOString().slice(0, 10);
                filtered = filtered.filter(r => {
                    const requestDate = new Date(r.createdAt || r.created_at).toISOString().slice(0, 10);
                    return requestDate === today;
                });
            } else if (statusFilter === 'yesterday') {
                const yesterday = new Date();
                yesterday.setDate(yesterday.getDate() - 1);
                yesterday.setHours(0, 0, 0, 0);
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                filtered = filtered.filter(r => {
                    const requestDate = new Date(r.createdAt);
                    requestDate.setHours(0, 0, 0, 0);
                    return requestDate.getTime() === yesterday.getTime();
                });
            } else if (statusFilter === 'week') {
                const weekAgo = new Date();
                weekAgo.setDate(weekAgo.getDate() - 7);
                weekAgo.setHours(0, 0, 0, 0);
                filtered = filtered.filter(r => new Date(r.createdAt) >= weekAgo);
            } else if (statusFilter === 'month') {
                const monthAgo = new Date();
                monthAgo.setMonth(monthAgo.getMonth() - 1);
                monthAgo.setHours(0, 0, 0, 0);
                filtered = filtered.filter(r => new Date(r.createdAt) >= monthAgo);
            } else {
                filtered = filtered.filter(r => r.status === statusFilter);
            }
        }

        return filtered;
    }

    /**
     * Filter expanded devices with search and status filter
     */
    filterExpandedDevices(expandedDevices) {
        let filtered = [...expandedDevices];
        const searchTerm = document.getElementById('bulkSearchInput')?.value?.toLowerCase() || '';
        const statusFilter = document.getElementById('bulkStatusFilter')?.value || '';

        if (searchTerm) {
            filtered = filtered.filter(d =>
                d.bulkRequestNumber.toLowerCase().includes(searchTerm) ||
                d.customerName.toLowerCase().includes(searchTerm) ||
                d.customerPhone.includes(searchTerm) ||
                (d.laptopBrand && d.laptopBrand.toLowerCase().includes(searchTerm)) ||
                (d.laptopModel && d.laptopModel.toLowerCase().includes(searchTerm)) ||
                (d.serialNumber && d.serialNumber.toLowerCase().includes(searchTerm))
            );
        }

        if (statusFilter) {
            filtered = filtered.filter(d => d.status === statusFilter);
        }

        return filtered;
    }

    /**
     * Render bulk requests as accordion - shows customer header with devices list inside
     */
    renderBulkRequests() {
        const container = document.getElementById('bulkRequestsContainer');
        if (!container) return;

        // Use bulk requests from separate table
        const bulkRequests = this.bulkRequests || [];
        const filteredRequests = this.filterBulkRequests(bulkRequests);

        if (filteredRequests.length === 0) {
            container.innerHTML = `
                <div class="glass-card" style="text-align: center; padding: 3rem;">
                    <i class="fas fa-boxes" style="font-size: 3rem; color: #94a3b8; margin-bottom: 1rem;"></i>
                    <p style="color: #94a3b8;">لا توجد طلبات جملة حالياً</p>
                </div>
            `;
            return;
        }

        // Count total devices
        const totalDevices = filteredRequests.reduce((sum, req) => sum + (req.devices?.length || 0), 0);

        container.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
                <h3 style="margin: 0;">طلبات الجملة (${filteredRequests.length} طلب - ${totalDevices} جهاز)</h3>
                <div style="display: flex; gap: 0.5rem;">
                    <button class="btn btn-success" onclick="adminManager.exportBulkRequestsToExcel()" style="padding: 0.5rem 1rem;">
                        <i class="fas fa-file-excel"></i> تصدير Excel
                    </button>
                    <button class="btn btn-danger" onclick="adminManager.deleteAllBulkRequests()" style="padding: 0.5rem 1rem;">
                        <i class="fas fa-trash"></i> حذف الكل
                    </button>
                </div>
            </div>
            <div style="display: flex; flex-direction: column; gap: 1rem;">
                ${filteredRequests.map(bulkRequest => {
                    const devices = bulkRequest.devices || [];
                    const deviceCount = devices.length;
                    
                    return `
                        <div class="glass-card bulk-request-accordion" style="border: 1px solid rgba(59, 130, 246, 0.3);">
                            <!-- Customer Header -->
                            <div class="bulk-request-header" 
                                 style="display: flex; justify-content: space-between; align-items: center; padding: 1.5rem; cursor: pointer; background: linear-gradient(135deg, rgba(59, 130, 246, 0.15), rgba(37, 99, 235, 0.1)); border-radius: 12px; transition: var(--transition);"
                                 onclick="adminManager.toggleBulkRequestAccordion(${bulkRequest.id})">
                                <div style="display: flex; align-items: center; gap: 1rem; flex: 1;">
                                    <div style="display: flex; flex-direction: column; gap: 0.25rem;">
                                        <div style="display: flex; align-items: center; gap: 0.5rem;">
                                            <span style="font-weight: 700; font-size: 1.1rem; color: #3b82f6;">${bulkRequest.requestNumber}</span>
                                            <span style="font-size: 0.875rem; color: #94a3b8;">${deviceCount} جهاز</span>
                                        </div>
                                        <div style="display: flex; align-items: center; gap: 1rem;">
                                            <span style="font-weight: 600; font-size: 1rem;">${bulkRequest.customerName}</span>
                                            <span style="color: #94a3b8; font-size: 0.875rem;" dir="ltr">${bulkRequest.customerPhone}</span>
                                            <span style="font-weight: 600; color: #10b981; font-size: 0.875rem;">سجل: ${bulkRequest.recordedBy || bulkRequest.recorded_by || '—'}</span>
                                        </div>
                                    </div>
                                </div>
                                <div style="display: flex; align-items: center; gap: 1rem;">
                                    <button class="btn btn-success" style="padding: 0.375rem 0.75rem; font-size: 0.875rem; background: linear-gradient(135deg, #10b981, #059669); border: none;"
                                            onclick="event.stopPropagation(); adminManager.downloadBulkRequestDevicesToExcel(${bulkRequest.id})" title="تحميل Excel للأجهزة">
                                        <i class="fas fa-file-excel"></i>
                                    </button>
                                    <span class="priority-badge ${this.getPriorityClass(bulkRequest.priority)}">${this.translatePriority(bulkRequest.priority)}</span>
                                    <span class="status-badge status-${this.getStatusClass(bulkRequest.status)}">${this.translateStatus(bulkRequest.status)}</span>
                                    <i class="fas fa-chevron-down accordion-icon" id="accordion-icon-${bulkRequest.id}" style="transition: transform 0.3s; transform: ${this.openBulkAccordions.has(bulkRequest.id) ? 'rotate(180deg)' : 'rotate(0deg)'};"></i>
                                </div>
                            </div>
                            
                            <!-- Devices List (collapsible) -->
                            <div class="bulk-request-devices" id="bulk-request-devices-${bulkRequest.id}" style="display: ${this.openBulkAccordions.has(bulkRequest.id) ? 'block' : 'none'}; padding: 1.5rem; border-top: 1px solid rgba(255, 255, 255, 0.1);">
                                ${devices.map((device, index) => {
                                    const st = this.deviceStatusMeta(device.status);
                                    const recvVal = this.formatDMY(device.receivedDate);
                                    const estVal = this.formatDMY(device.estimatedCompletionDate);
                                    return `
                                    <div class="bdev" id="bdev-${device.id}">
                                        <div class="bdev-head">
                                            <div class="bdev-title">
                                                <span class="bdev-num">جهاز #${index + 1}</span>
                                                <span class="bdev-name">${device.laptopBrand || ''} ${device.laptopModel || ''}</span>
                                            </div>
                                            <div class="bdev-actions">
                                                <span class="bdev-pill bdev-pill-${st.slug}" title="حالة الجهاز الحالية">${st.label}</span>
                                                <button type="button" class="bdev-btn bdev-btn-save" title="حفظ تواريخ الجهاز" onclick="adminManager.saveDeviceDates(${bulkRequest.id}, ${device.id})">
                                                    <i class="fas fa-floppy-disk"></i><span>حفظ</span>
                                                </button>
                                                <button type="button" class="bdev-btn" title="تعديل بيانات الجهاز" onclick="adminManager.editDevice(${bulkRequest.id}, ${index})">
                                                    <i class="fas fa-pen"></i><span>تعديل</span>
                                                </button>
                                                <button type="button" class="bdev-btn bdev-btn-danger" title="حذف الجهاز" onclick="adminManager.deleteDevice(${bulkRequest.id}, ${device.id}, ${index})">
                                                    <i class="fas fa-trash-can"></i><span>حذف</span>
                                                </button>
                                            </div>
                                        </div>
                                        <div class="bdev-grid">
                                            <div class="bdev-field">
                                                <span class="bdev-label">اسم الجهاز</span>
                                                <span class="bdev-value">${device.laptopBrand || ''} ${device.laptopModel || ''}</span>
                                            </div>
                                            <div class="bdev-field">
                                                <span class="bdev-label">السيريال</span>
                                                <span class="bdev-value bdev-mono" dir="ltr">${device.serialNumber || '—'}</span>
                                            </div>
                                            <div class="bdev-field bdev-field-wide">
                                                <span class="bdev-label">العطل</span>
                                                <span class="bdev-value">${device.problemDescription || '—'}</span>
                                            </div>
                                            <label class="bdev-field">
                                                <span class="bdev-label">تاريخ استلام اللابتوب</span>
                                                <span class="bdev-datewrap">
                                                    <input type="text" class="bdev-input bdev-date" id="bdev-recv-${device.id}" value="${recvVal}" placeholder="يوم/شهر/سنة" inputmode="numeric" autocomplete="off" dir="ltr" title="تاريخ استلام اللابتوب من العميل — اكتبه يوم/شهر/سنة">
                                                    <button type="button" class="bdev-cal" title="اختيار من التقويم" onclick="adminManager.pickDeviceDate('bdev-recv-${device.id}')"><i class="fas fa-calendar-days"></i></button>
                                                    <input type="date" class="bdev-date-native" id="bdev-recv-native-${device.id}" value="${this.formatISO(device.receivedDate)}" onchange="adminManager.applyPickedDate('bdev-recv-${device.id}', this.value)">
                                                </span>
                                            </label>
                                            <label class="bdev-field">
                                                <span class="bdev-label">تاريخ الاستلام المتوقع</span>
                                                <span class="bdev-datewrap">
                                                    <input type="text" class="bdev-input bdev-date" id="bdev-est-${device.id}" value="${estVal}" placeholder="يوم/شهر/سنة" inputmode="numeric" autocomplete="off" dir="ltr" title="التاريخ المتوقع لتسليم الجهاز — اكتبه يوم/شهر/سنة">
                                                    <button type="button" class="bdev-cal" title="اختيار من التقويم" onclick="adminManager.pickDeviceDate('bdev-est-${device.id}')"><i class="fas fa-calendar-days"></i></button>
                                                    <input type="date" class="bdev-date-native" id="bdev-est-native-${device.id}" value="${this.formatISO(device.estimatedCompletionDate)}" onchange="adminManager.applyPickedDate('bdev-est-${device.id}', this.value)">
                                                </span>
                                            </label>
                                            <label class="bdev-field">
                                                <span class="bdev-label">الحالة</span>
                                                <select class="bdev-input bdev-select" title="تغيير حالة الجهاز" onchange="adminManager.updateDeviceStatus(${bulkRequest.id}, ${device.id}, this.value)">
                                                    <option value="Received" ${device.status === 'Received' ? 'selected' : ''}>تم الاستلام</option>
                                                    <option value="Waiting Inspection" ${device.status === 'Waiting Inspection' ? 'selected' : ''}>بانتظار الفحص</option>
                                                    <option value="Under Maintenance" ${device.status === 'Under Maintenance' ? 'selected' : ''}>قيد الصيانة</option>
                                                    <option value="Waiting Parts" ${device.status === 'Waiting Parts' ? 'selected' : ''}>بانتظار قطع الغيار</option>
                                                    <option value="Ready" ${device.status === 'Ready' ? 'selected' : ''}>جاهز للتسليم</option>
                                                    <option value="Delivered" ${device.status === 'Delivered' ? 'selected' : ''}>تم التسليم</option>
                                                </select>
                                            </label>
                                        </div>
                                    </div>
                                `;}).join('')}
                                
                                <!-- Bulk Request Actions -->
                                <div class="bulk-actions-row">
                                    <button class="btn btn-success" style="padding: 0.5rem 1rem; font-size: 0.875rem; background: linear-gradient(135deg, #10b981, #059669); border: none;"
                                            onclick="adminManager.downloadBulkRequestDevicesToExcel(${bulkRequest.id})" title="تحميل Excel للأجهزة">
                                        <i class="fas fa-file-excel"></i> تحميل Excel
                                    </button>
                                    <button class="btn btn-secondary" style="padding: 0.5rem 1rem; font-size: 0.875rem;"
                                            onclick="adminManager.addDeviceToBulkRequest(${bulkRequest.id})" title="إضافة جهاز جديد">
                                        <i class="fas fa-plus"></i> إضافة جهاز
                                    </button>
                                    <button class="btn btn-secondary" style="padding: 0.5rem 1rem; font-size: 0.875rem;"
                                            onclick="adminManager.convertBulkRequestToSingle(${bulkRequest.id})" title="تحويل لطلب عادي">
                                        <i class="fas fa-laptop"></i> تحويل لعادي
                                    </button>
                                    <button class="btn btn-secondary" style="padding: 0.5rem 1rem; font-size: 0.875rem;"
                                            onclick="adminManager.convertBulkRequestToCompany(${bulkRequest.id})" title="تحويل لطلب موظفي شركة">
                                        <i class="fas fa-building"></i> تحويل لشركة
                                    </button>
                                    <button class="btn btn-danger bulk-act-delete" style="padding: 0.5rem 1rem; font-size: 0.875rem;"
                                            onclick="adminManager.deleteBulkRequest(${bulkRequest.id})">
                                        <i class="fas fa-trash"></i> حذف الطلب
                                    </button>
                                </div>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        `;
    }

    /**
     * Toggle bulk request accordion (allows multiple to be open)
     */
    toggleBulkRequestAccordion(bulkRequestId) {
        const devicesContainer = document.getElementById(`bulk-request-devices-${bulkRequestId}`);
        const icon = document.getElementById(`accordion-icon-${bulkRequestId}`);

        if (devicesContainer) {
            // Toggle the current one without closing others
            if (devicesContainer.style.display === 'none') {
                devicesContainer.style.display = 'block';
                if (icon) icon.style.transform = 'rotate(180deg)';
                this.openBulkAccordions.add(bulkRequestId); // Track as open
            } else {
                devicesContainer.style.display = 'none';
                if (icon) icon.style.transform = 'rotate(0deg)';
                this.openBulkAccordions.delete(bulkRequestId); // Remove from open set
            }
        }
    }

    /**
     * Delete individual device from bulk request
     */
    async deleteDevice(bulkRequestId, deviceId, deviceIndex) {
        const bulkRequest = this.bulkRequests.find(r => r.id === bulkRequestId);
        if (!bulkRequest || !bulkRequest.devices || !bulkRequest.devices[deviceIndex]) return;

        const device = bulkRequest.devices[deviceIndex];
        const deviceCount = bulkRequest.devices.length;

        // Don't allow deletion if it's the last device
        if (deviceCount <= 1) {
            toast.error('لا يمكن حذف الجهاز الأخير. استخدم زر حذف الطلب بالكامل.');
            return;
        }

        // Show confirmation modal
        const content = `
            <div style="text-align: center; padding: 1rem;">
                <i class="fas fa-exclamation-triangle" style="font-size: 3rem; color: #f59e0b; margin-bottom: 1rem;"></i>
                <h3 style="margin-bottom: 0.5rem;">تأكيد حذف الجهاز</h3>
                <p style="color: #94a3b8; margin-bottom: 1.5rem;">
                    هل أنت متأكد من حذف الجهاز التالي؟
                </p>
                <div style="background: rgba(59, 130, 246, 0.1); padding: 1rem; border-radius: 8px; margin-bottom: 1rem;">
                    <div style="font-weight: 600;">${device.laptopBrand} ${device.laptopModel || ''}</div>
                    ${device.serialNumber ? `<div style="font-size: 0.875rem; color: #94a3b8;" dir="ltr">SN: ${device.serialNumber}</div>` : ''}
                </div>
                <div style="display: flex; gap: 1rem; justify-content: center;">
                    <button id="confirmDeleteDevice" class="btn btn-danger">
                        <i class="fas fa-trash"></i> نعم، احذف
                    </button>
                    <button onclick="modalManager.close('delete-device')" class="btn btn-secondary">
                        <i class="fas fa-times"></i> إلغاء
                    </button>
                </div>
            </div>
        `;

        modalManager.create('delete-device', 'حذف الجهاز', content);
        modalManager.open('delete-device');

        document.getElementById('confirmDeleteDevice').addEventListener('click', async () => {
            try {
                loading.show('جاري حذف الجهاز...');

                const response = await fetch(`/api/bulk-requests/devices/${deviceId}`, {
                    method: 'DELETE'
                });

                if (!response.ok) {
                    const errorText = await response.text();
                    console.error('Error response:', errorText);
                    throw new Error('Failed to delete device');
                }

                const result = await response.json();
                console.log('Device deleted:', result);

                await this.loadData();
                this.renderBulkRequests();
                modalManager.close('delete-device');
                loading.hide();
                toast.success('تم حذف الجهاز بنجاح');
            } catch (error) {
                loading.hide();
                console.error('Error deleting device:', error);
                toast.error('فشل حذف الجهاز: ' + error.message);
            }
        });
    }

    /**
     * Edit individual device in bulk request
     */
    editDevice(bulkRequestId, deviceIndex) {
        const bulkRequest = this.bulkRequests.find(r => r.id === bulkRequestId);
        if (!bulkRequest || !bulkRequest.devices || !bulkRequest.devices[deviceIndex]) return;

        const device = bulkRequest.devices[deviceIndex];

        const content = `
            <form id="editDeviceForm">
                <div class="form-group">
                    <label class="form-label">ماركة اللابتوب *</label>
                    <select class="form-input" name="laptopBrand" required>
                        <option value="Acer" ${device.laptopBrand === 'Acer' ? 'selected' : ''}>Acer</option>
                        <option value="Apple" ${device.laptopBrand === 'Apple' ? 'selected' : ''}>Apple (MacBook)</option>
                        <option value="Asus" ${device.laptopBrand === 'Asus' ? 'selected' : ''}>Asus</option>
                        <option value="Dell" ${device.laptopBrand === 'Dell' ? 'selected' : ''}>Dell</option>
                        <option value="HP" ${device.laptopBrand === 'HP' ? 'selected' : ''}>HP</option>
                        <option value="Lenovo" ${device.laptopBrand === 'Lenovo' ? 'selected' : ''}>Lenovo</option>
                        <option value="MSI" ${device.laptopBrand === 'MSI' ? 'selected' : ''}>MSI</option>
                        <option value="Microsoft" ${device.laptopBrand === 'Microsoft' ? 'selected' : ''}>Microsoft Surface</option>
                        <option value="Samsung" ${device.laptopBrand === 'Samsung' ? 'selected' : ''}>Samsung</option>
                        <option value="Sony" ${device.laptopBrand === 'Sony' ? 'selected' : ''}>Sony Vaio</option>
                        <option value="Toshiba" ${device.laptopBrand === 'Toshiba' ? 'selected' : ''}>Toshiba</option>
                        <option value="LG" ${device.laptopBrand === 'LG' ? 'selected' : ''}>LG</option>
                        <option value="Other" ${device.laptopBrand === 'Other' ? 'selected' : ''}>أخرى</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">موديل اللابتوب *</label>
                    <input type="text" class="form-input" name="laptopModel" value="${device.laptopModel || ''}" required>
                </div>
                <div class="form-group">
                    <label class="form-label">الرقم التسلسلي</label>
                    <input type="text" class="form-input" name="serialNumber" value="${device.serialNumber || ''}">
                </div>
                <div class="form-group">
                    <label class="form-label">تاريخ الاستلام</label>
                    <input type="date" class="form-input" name="receivedDate" value="${device.receivedDate ? device.receivedDate.split('T')[0] : ''}">
                </div>
                <div class="form-group">
                    <label class="form-label">الأولوية</label>
                    <select class="form-input" name="priority">
                        <option value="Low" ${device.priority === 'Low' ? 'selected' : ''}>منخفضة</option>
                        <option value="Medium" ${device.priority === 'Medium' ? 'selected' : ''}>متوسطة</option>
                        <option value="High" ${device.priority === 'High' ? 'selected' : ''}>عالية</option>
                        <option value="Urgent" ${device.priority === 'Urgent' ? 'selected' : ''}>عاجلة</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">وصف المشكلة *</label>
                    <textarea class="form-textarea" name="problemDescription" rows="3" required>${device.problemDescription || ''}</textarea>
                </div>
                <div class="form-group">
                    <label class="form-label">الحالة</label>
                    <select class="form-input" name="status">
                        <option value="Received" ${device.status === 'Received' ? 'selected' : ''}>تم الاستلام</option>
                        <option value="Waiting Inspection" ${device.status === 'Waiting Inspection' ? 'selected' : ''}>بانتظار الفحص</option>
                        <option value="Under Maintenance" ${device.status === 'Under Maintenance' ? 'selected' : ''}>قيد الصيانة</option>
                        <option value="Waiting Parts" ${device.status === 'Waiting Parts' ? 'selected' : ''}>بانتظار قطع الغيار</option>
                        <option value="Ready" ${device.status === 'Ready' ? 'selected' : ''}>جاهز للتسليم</option>
                        <option value="Delivered" ${device.status === 'Delivered' ? 'selected' : ''}>تم التسليم</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">التكلفة</label>
                    <input type="number" class="form-input" name="cost" value="${device.cost || 0}" min="0" step="0.01">
                </div>
                <div class="form-group">
                    <label class="form-label">تاريخ ووقت الاستلام المتوقع</label>
                    <input type="datetime-local" class="form-input" name="estimatedCompletionDate" value="${device.estimatedCompletionDate ? new Date(device.estimatedCompletionDate).toISOString().slice(0, 16) : ''}">
                </div>
                <button type="submit" class="btn btn-primary" style="width: 100%;">
                    <i class="fas fa-save"></i> حفظ التغييرات
                </button>
            </form>
        `;

        modalManager.create('edit-device', `تعديل الجهاز #${deviceIndex + 1}`, content);
        modalManager.open('edit-device');

        const form = document.getElementById('editDeviceForm');
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            
            // Handle estimated completion date
            const estimatedCompletionDateValue = form.estimatedCompletionDate.value;
            let estimatedCompletionDate = null;
            if (estimatedCompletionDateValue) {
                const dateObj = new Date(estimatedCompletionDateValue);
                if (!isNaN(dateObj.getTime())) {
                    estimatedCompletionDate = dateObj.toISOString();
                }
            }
            
            const deviceData = {
                laptopBrand: form.laptopBrand.value,
                laptopModel: form.laptopModel.value,
                serialNumber: form.serialNumber.value,
                receivedDate: form.receivedDate.value,
                priority: form.priority.value,
                problemDescription: form.problemDescription.value,
                status: form.status.value,
                cost: parseFloat(form.cost.value) || 0,
                estimatedCompletionDate: estimatedCompletionDate
            };

            try {
                loading.show('جاري حفظ التغييرات...');
                
                const response = await fetch(`/api/bulk-requests/devices/${device.id}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(deviceData)
                });

                if (!response.ok) {
                    const errorText = await response.text();
                    console.error('Error response:', errorText);
                    throw new Error('Failed to update device');
                }

                const result = await response.json();
                console.log('Device updated:', result);

                await this.loadData();
                this.renderBulkRequests();
                modalManager.close('edit-device');
                loading.hide();
                toast.success('تم تحديث الجهاز بنجاح');
            } catch (error) {
                loading.hide();
                console.error('Error updating device:', error);
                toast.error('فشل تحديث الجهاز: ' + error.message);
            }
        });
    }

    /**
     * Add device to bulk request
     */
    async addDeviceToBulkRequest(bulkRequestId) {
        const bulkRequest = this.bulkRequests.find(r => r.id === bulkRequestId);
        if (!bulkRequest) return;

        const content = `
            <form id="addDeviceForm">
                <div class="form-group">
                    <label class="form-label">ماركة اللابتوب *</label>
                    <select class="form-input" name="laptopBrand" required>
                        <option value="">اختر ماركة اللابتوب</option>
                        <option value="Acer">Acer</option>
                        <option value="Apple">Apple (MacBook)</option>
                        <option value="Asus">Asus</option>
                        <option value="Dell">Dell</option>
                        <option value="HP">HP</option>
                        <option value="Lenovo">Lenovo</option>
                        <option value="MSI">MSI</option>
                        <option value="Microsoft">Microsoft Surface</option>
                        <option value="Samsung">Samsung</option>
                        <option value="Sony">Sony Vaio</option>
                        <option value="Toshiba">Toshiba</option>
                        <option value="LG">LG</option>
                        <option value="Other">أخرى</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">موديل اللابتوب *</label>
                    <input type="text" class="form-input" name="laptopModel" required>
                </div>
                <div class="form-group">
                    <label class="form-label">الرقم التسلسلي</label>
                    <input type="text" class="form-input" name="serialNumber">
                </div>
                <div class="form-group">
                    <label class="form-label">تاريخ الاستلام</label>
                    <input type="date" class="form-input" name="receivedDate" value="${new Date().toISOString().split('T')[0]}">
                </div>
                <div class="form-group">
                    <label class="form-label">الأولوية</label>
                    <select class="form-input" name="priority">
                        <option value="Low">منخفضة</option>
                        <option value="Medium" selected>متوسطة</option>
                        <option value="High">عالية</option>
                        <option value="Urgent">عاجلة</option>
                    </select>
                </div>
                <div class="form-group">
                    <label class="form-label">وصف المشكلة *</label>
                    <textarea class="form-textarea" name="problemDescription" rows="3" required></textarea>
                </div>
                <button type="submit" class="btn btn-primary" style="width: 100%;">
                    <i class="fas fa-plus"></i> إضافة الجهاز
                </button>
            </form>
        `;

        modalManager.create('add-device', 'إضافة جهاز جديد', content);
        modalManager.open('add-device');

        const form = document.getElementById('addDeviceForm');
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            
            const deviceData = {
                laptopBrand: form.laptopBrand.value,
                laptopModel: form.laptopModel.value,
                serialNumber: form.serialNumber.value,
                receivedDate: form.receivedDate.value,
                priority: form.priority.value,
                problemDescription: form.problemDescription.value,
                status: 'Received',
                cost: 0
            };

            try {
                loading.show('جاري إضافة الجهاز...');
                
                const response = await fetch(`/api/bulk-requests/${bulkRequestId}/devices`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(deviceData)
                });

                if (!response.ok) {
                    const errorText = await response.text();
                    console.error('Error response:', errorText);
                    throw new Error('Failed to add device');
                }

                const result = await response.json();
                console.log('Device added:', result);

                await this.loadData();
                this.renderBulkRequests();
                modalManager.close('add-device');
                loading.hide();
                toast.success('تم إضافة الجهاز بنجاح');
            } catch (error) {
                loading.hide();
                console.error('Error adding device:', error);
                toast.error('فشل إضافة الجهاز: ' + error.message);
            }
        });
    }

    /**
     * Export bulk requests to Excel
     */
    async exportBulkRequestsToExcel() {
        try {
            loading.show('جاري تصدير البيانات...');

            const bulkRequests = this.bulkRequests || [];
            
            if (bulkRequests.length === 0) {
                toast.error('لا توجد طلبات جملة للتصدير');
                loading.hide();
                return;
            }

            // Check if XLSX is available
            if (typeof XLSX === 'undefined') {
                toast.error('مكتبة Excel غير متاحة');
                loading.hide();
                return;
            }
            
            // Prepare data for Excel
            const excelData = [];
            
            bulkRequests.forEach(bulkRequest => {
                const devices = bulkRequest.devices || [];
                
                devices.forEach((device, index) => {
                    excelData.push({
                        'رقم الطلب': bulkRequest.requestNumber,
                        'اسم العميل': bulkRequest.customerName,
                        'رقم الهاتف': bulkRequest.customerPhone,
                        'من سجل البيانات': bulkRequest.recordedBy || bulkRequest.recorded_by || '',
                        'رقم الجهاز': index + 1,
                        'ماركة اللابتوب': device.laptopBrand || '',
                        'موديل اللابتوب': device.laptopModel || '',
                        'الرقم التسلسلي': device.serialNumber || '',
                        'وصف المشكلة': device.problemDescription || '',
                        'حالة الجهاز': device.status || '',
                        'حالة الطلب': bulkRequest.status,
                        'الأولوية': bulkRequest.priority,
                        'تاريخ استلام اللابتوب': device.receivedDate ? Utils.formatDate(device.receivedDate) : '',
                            'تاريخ الاستلام المتوقع': device.estimatedCompletionDate ? Utils.formatDate(device.estimatedCompletionDate) : (device.estimated_completion_date ? Utils.formatDate(device.estimated_completion_date) : ''),
                        'التاريخ': Utils.formatDate(bulkRequest.createdAt),
                        'ملاحظات': bulkRequest.notes || ''
                    });
                });
            });

            // Create worksheet
            const worksheet = XLSX.utils.json_to_sheet(excelData);
            
            // Create workbook
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'طلبات الجملة');
            
            // Generate Excel file
            XLSX.writeFile(workbook, `bulk_requests_${new Date().toISOString().split('T')[0]}.xlsx`);
            
            loading.hide();
            toast.success('تم تصدير البيانات بنجاح');
        } catch (error) {
            loading.hide();
            console.error('Error exporting to Excel:', error);
            toast.error('فشل تصدير البيانات');
        }
    }

    /**
     * Export single bulk request to Excel
     */
    async exportSingleBulkRequestToExcel(bulkRequestId) {
        try {
            loading.show('جاري تصدير البيانات...');

            const bulkRequest = this.bulkRequests.find(r => r.id === bulkRequestId);
            
            if (!bulkRequest) {
                toast.error('لم يتم العثور على الطلب');
                loading.hide();
                return;
            }

            // Check if XLSX is available
            if (typeof XLSX === 'undefined') {
                toast.error('مكتبة Excel غير متاحة');
                loading.hide();
                return;
            }
            
            // Prepare data for Excel
            const excelData = [];
            const devices = bulkRequest.devices || [];
            
            devices.forEach((device, index) => {
                excelData.push({
                    'رقم الطلب': bulkRequest.requestNumber,
                    'اسم العميل': bulkRequest.customerName,
                    'رقم الهاتف': bulkRequest.customerPhone,
                    'من سجل البيانات': bulkRequest.recordedBy || bulkRequest.recorded_by || '',
                    'رقم الجهاز': index + 1,
                    'ماركة اللابتوب': device.laptopBrand || '',
                    'موديل اللابتوب': device.laptopModel || '',
                    'الرقم التسلسلي': device.serialNumber || '',
                    'وصف المشكلة': device.problemDescription || '',
                    'حالة الجهاز': device.status || '',
                    'حالة الطلب': bulkRequest.status,
                    'الأولوية': bulkRequest.priority,
                    'تاريخ استلام اللابتوب': device.receivedDate ? Utils.formatDate(device.receivedDate) : '',
                            'تاريخ الاستلام المتوقع': device.estimatedCompletionDate ? Utils.formatDate(device.estimatedCompletionDate) : (device.estimated_completion_date ? Utils.formatDate(device.estimated_completion_date) : ''),
                    'التاريخ': Utils.formatDate(bulkRequest.createdAt),
                    'ملاحظات': bulkRequest.notes || ''
                });
            });

            // Create worksheet
            const worksheet = XLSX.utils.json_to_sheet(excelData);
            
            // Create workbook
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, `${bulkRequest.requestNumber}`);
            
            // Generate Excel file
            XLSX.writeFile(workbook, `${bulkRequest.requestNumber}_${new Date().toISOString().split('T')[0]}.xlsx`);
            
            loading.hide();
            toast.success('تم تصدير البيانات بنجاح');
        } catch (error) {
            loading.hide();
            console.error('Error exporting to Excel:', error);
            toast.error('فشل تصدير البيانات');
        }
    }

    /**
     * Export critical orders to Excel
     */
    async exportCriticalOrdersToExcel() {
        try {
            loading.show('جاري تصدير البيانات...');

            // Get all critical orders and apply current filters
            const criticalOrders = this.getCriticalOrders();
            const filteredOrders = this.filterCriticalOrders(criticalOrders);

            if (filteredOrders.length === 0) {
                toast.error('لا توجد طلبات حرجة للتصدير');
                loading.hide();
                return;
            }

            // Check if XLSX is available
            if (typeof XLSX === 'undefined') {
                toast.error('مكتبة Excel غير متاحة');
                loading.hide();
                return;
            }

            // Prepare data for Excel
            const excelData = filteredOrders.map(order => ({
                'رقم الطلب': order.requestNumber,
                'الرقم التسلسلي': order.serialNumber || 'غير متوفر',
                'اسم العميل': order.customerName,
                'رقم الهاتف': order.phone || '',
                'نوع الطلب': this.translateOrderType(order.type),
                'تاريخ الإنشاء': Utils.formatDate(order.createdAt),
                'العمر بالأيام': order.age,
                'مستوى الخطورة': this.translateSeverity(order.severity),
                'الحالة الحالية': this.translateStatus(order.status)
            }));

            // Create worksheet
            const worksheet = XLSX.utils.json_to_sheet(excelData);

            // Set column widths
            const colWidths = [
                { wch: 15 }, // رقم الطلب
                { wch: 20 }, // الرقم التسلسلي
                { wch: 25 }, // اسم العميل
                { wch: 15 }, // رقم الهاتف
                { wch: 15 }, // نوع الطلب
                { wch: 15 }, // تاريخ الإنشاء
                { wch: 12 }, // العمر بالأيام
                { wch: 15 }, // مستوى الخطورة
                { wch: 20 }  // الحالة الحالية
            ];
            worksheet['!cols'] = colWidths;

            // Create workbook
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'الطلبات الحرجة');

            // Generate Excel file with date in filename
            const today = new Date().toISOString().split('T')[0];
            XLSX.writeFile(workbook, `Critical_Orders_${today}.xlsx`);

            loading.hide();
            toast.success('تم تصدير البيانات بنجاح');
        } catch (error) {
            loading.hide();
            console.error('Error exporting critical orders to Excel:', error);
            toast.error('فشل تصدير البيانات');
        }
    }

    /**
     * Export normal requests to Excel
     */
    async exportRequestsToExcel() {
        try {
            loading.show('جاري تصدير البيانات...');

            // Use filtered requests based on current filters
            const filteredRequests = this.filterRequests();

            if (filteredRequests.length === 0) {
                toast.error('لا توجد طلبات للتصدير');
                loading.hide();
                return;
            }

            // Check if XLSX is available
            if (typeof XLSX === 'undefined') {
                toast.error('مكتبة Excel غير متاحة');
                loading.hide();
                return;
            }

            // Prepare data for Excel
            const excelData = filteredRequests.map(request => ({
                'رقم الطلب': request.requestNumber,
                'اسم العميل': request.fullName,
                'رقم الهاتف': request.phone,
                'من سجل البيانات': request.recordedBy || request.recorded_by || '',
                'ماركة اللابتوب': request.laptopBrand || '',
                'موديل اللابتوب': request.laptopModel || '',
                'الرقم التسلسلي': request.serialNumber || '',
                'وصف المشكلة': request.problemDescription || '',
                'الحالة': request.status,
                'الأولوية': request.priority,
                'التكلفة': request.cost || 0,
                'الفني': request.technician || '',
                'تاريخ الاستلام': request.receivedDate || '',
                'تاريخ الاستلام المتوقع': request.estimatedCompletionDate ? Utils.formatDate(request.estimatedCompletionDate) : (request.estimated_completion_date ? Utils.formatDate(request.estimated_completion_date) : ''),
                'تاريخ الإنشاء': Utils.formatDate(request.createdAt),
                'ملاحظات': request.notes || '',
                'رد الإدارة': request.adminReply || ''
            }));

            // Create worksheet
            const worksheet = XLSX.utils.json_to_sheet(excelData);
            
            // Create workbook
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'الطلبات العادية');
            
            // Generate Excel file
            XLSX.writeFile(workbook, `requests_${new Date().toISOString().split('T')[0]}.xlsx`);
            
            loading.hide();
            toast.success('تم تصدير البيانات بنجاح');
        } catch (error) {
            loading.hide();
            console.error('Error exporting to Excel:', error);
            toast.error('فشل تصدير البيانات');
        }
    }

    /**
     * Export filtered requests to Excel based on current filters
     * This allows users to export specific filtered results (e.g., only "Delivered" status)
     */
    async exportFilteredRequests() {
        try {
            loading.show('جاري تصدير البيانات المفلترة...');

            // Get current filter values
            const statusFilter = document.getElementById('statusFilter')?.value || 'All';
            const brandFilter = document.getElementById('brandFilter')?.value || 'All';
            const priorityFilter = document.getElementById('priorityFilter')?.value || 'All';
            const dateFrom = document.getElementById('dateFrom')?.value || '';
            const dateTo = document.getElementById('dateTo')?.value || '';
            const searchQuery = document.getElementById('requestSearch')?.value || '';

            // Apply filters to requests
            let filteredRequests = [...this.requests];

            // Apply status filter
            if (statusFilter !== 'All') {
                if (statusFilter === 'today') {
                    const today = new Date().toISOString().split('T')[0];
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && r.createdAt.startsWith(today)
                    );
                } else if (statusFilter === 'yesterday') {
                    const yesterday = new Date();
                    yesterday.setDate(yesterday.getDate() - 1);
                    const yesterdayStr = yesterday.toISOString().split('T')[0];
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && r.createdAt.startsWith(yesterdayStr)
                    );
                } else if (statusFilter === 'week') {
                    const weekAgo = new Date();
                    weekAgo.setDate(weekAgo.getDate() - 7);
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && new Date(r.createdAt) >= weekAgo
                    );
                } else if (statusFilter === 'month') {
                    const monthAgo = new Date();
                    monthAgo.setMonth(monthAgo.getMonth() - 1);
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && new Date(r.createdAt) >= monthAgo
                    );
                } else {
                    // Specific status
                    filteredRequests = filteredRequests.filter(r => r.status === statusFilter);
                }
            }

            // Apply brand filter
            if (brandFilter !== 'All') {
                filteredRequests = filteredRequests.filter(r => r.laptopBrand === brandFilter);
            }

            // Apply priority filter
            if (priorityFilter !== 'All') {
                filteredRequests = filteredRequests.filter(r => r.priority === priorityFilter);
            }

            // Apply date range filter
            if (dateFrom) {
                filteredRequests = filteredRequests.filter(r => 
                    r.createdAt && r.createdAt >= dateFrom
                );
            }
            if (dateTo) {
                filteredRequests = filteredRequests.filter(r => 
                    r.createdAt && r.createdAt <= dateTo + 'T23:59:59'
                );
            }

            // Apply search filter
            if (searchQuery) {
                const query = searchQuery.toLowerCase();
                filteredRequests = filteredRequests.filter(r => 
                    (r.fullName && r.fullName.toLowerCase().includes(query)) ||
                    (r.phone && r.phone.includes(query)) ||
                    (r.laptopBrand && r.laptopBrand.toLowerCase().includes(query)) ||
                    (r.requestNumber && r.requestNumber.toLowerCase().includes(query))
                );
            }

            if (filteredRequests.length === 0) {
                toast.error('لا توجد طلبات تطابق الفلاتر الحالية');
                loading.hide();
                return;
            }

            // Check if XLSX is available
            if (typeof XLSX === 'undefined') {
                toast.error('مكتبة Excel غير متاحة');
                loading.hide();
                return;
            }

            // Create descriptive filename based on filters
            let filename = 'filtered_requests';
            if (statusFilter !== 'All') {
                filename += `_${statusFilter}`;
            }
            if (brandFilter !== 'All') {
                filename += `_${brandFilter}`;
            }
            filename += `_${new Date().toISOString().split('T')[0]}`;

            // Prepare data for Excel
            const excelData = filteredRequests.map(request => ({
                'رقم الطلب': request.requestNumber,
                'اسم العميل': request.fullName,
                'رقم الهاتف': request.phone,
                'من سجل البيانات': request.recordedBy || request.recorded_by || '',
                'ماركة اللابتوب': request.laptopBrand || '',
                'موديل اللابتوب': request.laptopModel || '',
                'الرقم التسلسلي': request.serialNumber || '',
                'وصف المشكلة': request.problemDescription || '',
                'الحالة': request.status,
                'الأولوية': request.priority,
                'التكلفة': request.cost || 0,
                'الفني': request.technician || '',
                'تاريخ الاستلام': request.receivedDate || '',
                'تاريخ الاستلام المتوقع': request.estimatedCompletionDate ? Utils.formatDate(request.estimatedCompletionDate) : (request.estimated_completion_date ? Utils.formatDate(request.estimated_completion_date) : ''),
                'تاريخ الإنشاء': Utils.formatDate(request.createdAt),
                'ملاحظات': request.notes || '',
                'رد الإدارة': request.adminReply || ''
            }));

            // Create worksheet
            const worksheet = XLSX.utils.json_to_sheet(excelData);
            
            // Create workbook
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'الطلبات المفلترة');
            
            // Generate Excel file
            XLSX.writeFile(workbook, `${filename}.xlsx`);
            
            loading.hide();
            toast.success(`تم تصدير ${filteredRequests.length} طلب بنجاح`);
        } catch (error) {
            loading.hide();
            console.error('Error exporting filtered requests to Excel:', error);
            toast.error('فشل تصدير البيانات المفلترة');
        }
    }

    /**
     * Export filtered bulk requests to Excel based on current filters
     */
    async exportFilteredBulkRequests() {
        try {
            loading.show('جاري تصدير طلبات الجملة المفلترة...');

            // Get current filter values
            const statusFilter = document.getElementById('bulkStatusFilter')?.value || '';
            const searchQuery = document.getElementById('bulkSearchInput')?.value || '';

            // Apply filters to bulk requests
            let filteredRequests = [...this.bulkRequests];

            // Apply status filter
            if (statusFilter) {
                if (statusFilter === 'today') {
                    const today = new Date().toISOString().split('T')[0];
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && r.createdAt.startsWith(today)
                    );
                } else if (statusFilter === 'yesterday') {
                    const yesterday = new Date();
                    yesterday.setDate(yesterday.getDate() - 1);
                    const yesterdayStr = yesterday.toISOString().split('T')[0];
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && r.createdAt.startsWith(yesterdayStr)
                    );
                } else if (statusFilter === 'week') {
                    const weekAgo = new Date();
                    weekAgo.setDate(weekAgo.getDate() - 7);
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && new Date(r.createdAt) >= weekAgo
                    );
                } else if (statusFilter === 'month') {
                    const monthAgo = new Date();
                    monthAgo.setMonth(monthAgo.getMonth() - 1);
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && new Date(r.createdAt) >= monthAgo
                    );
                } else {
                    // Specific status
                    filteredRequests = filteredRequests.filter(r => r.status === statusFilter);
                }
            }

            // Apply search filter
            if (searchQuery) {
                const query = searchQuery.toLowerCase();
                filteredRequests = filteredRequests.filter(r => 
                    (r.customerName && r.customerName.toLowerCase().includes(query)) ||
                    (r.requestNumber && r.requestNumber.toLowerCase().includes(query))
                );
            }

            if (filteredRequests.length === 0) {
                toast.error('لا توجد طلبات جملة تطابق الفلاتر الحالية');
                loading.hide();
                return;
            }

            // Check if XLSX is available
            if (typeof XLSX === 'undefined') {
                toast.error('مكتبة Excel غير متاحة');
                loading.hide();
                return;
            }

            // Create descriptive filename based on filters
            let filename = 'filtered_bulk_requests';
            if (statusFilter) {
                filename += `_${statusFilter}`;
            }
            filename += `_${new Date().toISOString().split('T')[0]}`;

            // Expand bulk requests to individual devices for Excel
            const deviceRows = [];
            filteredRequests.forEach(request => {
                if (request.devices && request.devices.length > 0) {
                    request.devices.forEach(device => {
                        deviceRows.push({
                            'رقم الطلب': request.requestNumber,
                            'اسم العميل': request.customerName,
                            'رقم الهاتف': request.customerPhone,
                            'من سجل البيانات': request.recordedBy || request.recorded_by || '',
                            'ماركة اللابتوب': device.laptopBrand,
                            'موديل اللابتوب': device.laptopModel,
                            'الرقم التسلسلي': device.serialNumber,
                            'وصف المشكلة': device.problemDescription,
                            'الحالة': device.status,
                            'التكلفة': request.cost || 0,
                            'الفني': request.technician || '',
                            'تاريخ استلام اللابتوب': device.receivedDate ? Utils.formatDate(device.receivedDate) : '',
                            'تاريخ الاستلام المتوقع': device.estimatedCompletionDate ? Utils.formatDate(device.estimatedCompletionDate) : (device.estimated_completion_date ? Utils.formatDate(device.estimated_completion_date) : ''),
                            'تاريخ الإنشاء': Utils.formatDate(request.createdAt),
                            'ملاحظات': request.notes || ''
                        });
                    });
                }
            });

            // Create worksheet
            const worksheet = XLSX.utils.json_to_sheet(deviceRows);
            
            // Create workbook
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'طلبات الجملة المفلترة');
            
            // Generate Excel file
            XLSX.writeFile(workbook, `${filename}.xlsx`);
            
            loading.hide();
            toast.success(`تم تصدير ${deviceRows.length} جهاز من ${filteredRequests.length} طلب جملة بنجاح`);
        } catch (error) {
            loading.hide();
            console.error('Error exporting filtered bulk requests to Excel:', error);
            toast.error('فشل تصدير طلبات الجملة المفلترة');
        }
    }

    /**
     * Export filtered company requests to Excel based on current filters
     */
    async exportFilteredCompanyRequests() {
        try {
            loading.show('جاري تصدير طلبات الشركات المفلترة...');

            // Get current filter values
            const statusFilter = document.getElementById('companyStatusFilter')?.value || '';
            const searchQuery = document.getElementById('companySearchInput')?.value || '';

            // Apply filters to company requests
            let filteredRequests = [...this.companyRequests];

            // Apply status filter
            if (statusFilter) {
                if (statusFilter === 'today') {
                    const today = new Date().toISOString().split('T')[0];
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && r.createdAt.startsWith(today)
                    );
                } else if (statusFilter === 'yesterday') {
                    const yesterday = new Date();
                    yesterday.setDate(yesterday.getDate() - 1);
                    const yesterdayStr = yesterday.toISOString().split('T')[0];
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && r.createdAt.startsWith(yesterdayStr)
                    );
                } else if (statusFilter === 'week') {
                    const weekAgo = new Date();
                    weekAgo.setDate(weekAgo.getDate() - 7);
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && new Date(r.createdAt) >= weekAgo
                    );
                } else if (statusFilter === 'month') {
                    const monthAgo = new Date();
                    monthAgo.setMonth(monthAgo.getMonth() - 1);
                    filteredRequests = filteredRequests.filter(r => 
                        r.createdAt && new Date(r.createdAt) >= monthAgo
                    );
                } else {
                    // Specific status
                    filteredRequests = filteredRequests.filter(r => r.status === statusFilter);
                }
            }

            // Apply search filter
            if (searchQuery) {
                const query = searchQuery.toLowerCase();
                filteredRequests = filteredRequests.filter(r => 
                    (r.fullName && r.fullName.toLowerCase().includes(query)) ||
                    (r.companyName && r.companyName.toLowerCase().includes(query)) ||
                    (r.requestNumber && r.requestNumber.toLowerCase().includes(query))
                );
            }

            if (filteredRequests.length === 0) {
                toast.error('لا توجد طلبات شركات تطابق الفلاتر الحالية');
                loading.hide();
                return;
            }

            // Check if XLSX is available
            if (typeof XLSX === 'undefined') {
                toast.error('مكتبة Excel غير متاحة');
                loading.hide();
                return;
            }

            // Create descriptive filename based on filters
            let filename = 'filtered_company_requests';
            if (statusFilter) {
                filename += `_${statusFilter}`;
            }
            filename += `_${new Date().toISOString().split('T')[0]}`;

            // Prepare data for Excel
            const excelData = filteredRequests.map(request => ({
                'رقم الطلب': request.requestNumber || request.request_number,
                'الاسم': request.fullName || request.full_name || '',
                'رقم الهاتف': request.phone || '',
                'من سجل البيانات': request.recordedBy || request.recorded_by || '',
                'اسم الموظف': request.employeeName || request.employee_name || '',
                'ماركة اللابتوب': request.laptopBrand || request.laptop_brand || '',
                'موديل اللابتوب': request.laptopModel || request.laptop_model || '',
                'الرقم التسلسلي': request.serialNumber || request.serial_number || '',
                'وصف المشكلة': request.problemDescription || request.problem_description || '',
                'الحالة': request.status,
                'الأولوية': request.priority,
                'التكلفة': request.cost || 0,
                'الفني': request.technician || '',
                'تاريخ الاستلام': request.receivedDate || '',
                'تاريخ الإنشاء': Utils.formatDate(request.createdAt || request.created_at),
                'ملاحظات': request.notes || ''
            }));

            // Create worksheet
            const worksheet = XLSX.utils.json_to_sheet(excelData);
            
            // Create workbook
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'طلبات الشركات المفلترة');
            
            // Generate Excel file
            XLSX.writeFile(workbook, `${filename}.xlsx`);
            
            loading.hide();
            toast.success(`تم تصدير ${filteredRequests.length} طلب شركة بنجاح`);
        } catch (error) {
            loading.hide();
            console.error('Error exporting filtered company requests to Excel:', error);
            toast.error('فشل تصدير طلبات الشركات المفلترة');
        }
    }

    /**
     * Export company requests to Excel
     */
    async exportCompanyRequestsToExcel() {
        try {
            loading.show('جاري تصدير البيانات...');

            // Use filtered requests based on current filters
            const companyRequests = this.companyRequests || [];
            const filteredRequests = this.filterCompanyRequests(companyRequests);
            
            if (filteredRequests.length === 0) {
                toast.error('لا توجد طلبات شركات للتصدير');
                loading.hide();
                return;
            }

            // Check if XLSX is available
            if (typeof XLSX === 'undefined') {
                toast.error('مكتبة Excel غير متاحة');
                loading.hide();
                return;
            }
            
            // Prepare data for Excel
            const excelData = filteredRequests.map(request => ({
                'رقم الطلب': request.requestNumber || request.request_number,
                'الاسم': request.fullName || request.full_name || '',
                'رقم الهاتف': request.phone || '',
                'من سجل البيانات': request.recordedBy || request.recorded_by || '',
                'اسم الموظف': request.employeeName || request.employee_name || '',
                'ماركة اللابتوب': request.laptopBrand || request.laptop_brand || '',
                'موديل اللابتوب': request.laptopModel || request.laptop_model || '',
                'الرقم التسلسلي': request.serialNumber || request.serial_number || '',
                'وصف المشكلة': request.problemDescription || request.problem_description || '',
                'الحالة': request.status,
                'الأولوية': request.priority,
                'التكلفة': request.cost || 0,
                'الفني': request.technician || '',
                'تاريخ الاستلام': request.receivedDate || '',
                'تاريخ الاستلام المتوقع': request.estimatedCompletionDate ? Utils.formatDate(request.estimatedCompletionDate) : (request.estimated_completion_date ? Utils.formatDate(request.estimated_completion_date) : ''),
                'تاريخ الإنشاء': Utils.formatDate(request.createdAt || request.created_at),
                'ملاحظات': request.notes || ''
            }));

            // Create worksheet
            const worksheet = XLSX.utils.json_to_sheet(excelData);
            
            // Create workbook
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'طلبات الشركات');
            
            // Generate Excel file
            XLSX.writeFile(workbook, `company_requests_${new Date().toISOString().split('T')[0]}.xlsx`);
            
            loading.hide();
            toast.success('تم تصدير البيانات بنجاح');
        } catch (error) {
            loading.hide();
            console.error('Error exporting to Excel:', error);
            toast.error('فشل تصدير البيانات');
        }
    }

    /**
     * Render company requests table
     */
    renderCompanyRequests() {
        const container = document.getElementById('companyRequestsContainer');
        if (!container) return;

        const companyRequests = this.companyRequests || [];
        const filteredRequests = this.filterCompanyRequests(companyRequests);
        const { data, pages } = this.paginate(filteredRequests);

        if (data.length === 0) {
            container.innerHTML = `
                <div class="glass-card" style="text-align: center; padding: 3rem;">
                    <i class="fas fa-building" style="font-size: 3rem; color: #94a3b8; margin-bottom: 1rem;"></i>
                    <p style="color: #94a3b8;">لا توجد طلبات موظفي الشركة حالياً</p>
                </div>
            `;
            return;
        }

        container.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
                <h3 style="margin: 0;">طلبات موظفي الشركة (${filteredRequests.length})</h3>
                <div style="display: flex; gap: 0.5rem;">
                    <button class="btn btn-success" onclick="adminManager.exportCompanyRequestsToExcel()" style="padding: 0.5rem 1rem;">
                        <i class="fas fa-file-excel"></i> تصدير Excel
                    </button>
                    <button onclick="adminManager.deleteAllCompanyRequests()" class="btn btn-danger" style="padding: 0.5rem 1rem; font-size: 0.875rem;">
                        <i class="fas fa-trash"></i> حذف الكل
                    </button>
                </div>
            </div>
            <div style="overflow-x: auto; max-height: 70vh;">
                <table class="table" style="font-size: 0.85rem;">
                    <thead>
                        <tr>
                            <th style="padding: 0.5rem;">رقم الطلب</th>
                            <th style="padding: 0.5rem;">الاسم</th>
                            <th style="padding: 0.5rem;">الهاتف</th>
                            <th style="padding: 0.5rem;">من سجل البيانات</th>
                            <th style="padding: 0.5rem;">اسم الموظف</th>
                            <th style="padding: 0.5rem;">الجهاز</th>
                            <th style="padding: 0.5rem;">الرقم التسلسلي</th>
                            <th style="padding: 0.5rem;">الحالة</th>
                            <th style="padding: 0.5rem;">الأولوية</th>
                            <th style="padding: 0.5rem;">رد الإدارة</th>
                            <th style="padding: 0.5rem;">الفني</th>
                            <th style="padding: 0.5rem;">التاريخ</th>
                            <th style="padding: 0.5rem;">إجراءات</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${data.map(companyRequest => `
                            <tr style="transition: background-color 0.2s;">
                                <td style="padding: 0.5rem; font-weight: 600; color: #3b82f6;">${companyRequest.request_number || companyRequest.requestNumber}</td>
                                <td style="padding: 0.5rem; font-weight: 600;">${companyRequest.full_name || companyRequest.fullName}</td>
                                <td style="padding: 0.5rem;" dir="ltr">${companyRequest.phone}</td>
                                <td style="padding: 0.5rem; font-weight: 600; color: #10b981;">${companyRequest.recorded_by || companyRequest.recordedBy || '—'}</td>
                                <td style="padding: 0.5rem; font-weight: 600; color: #8b5cf6;">${companyRequest.employee_name || companyRequest.employeeName || '—'}</td>
                                <td style="padding: 0.5rem;">${companyRequest.laptop_brand || companyRequest.laptopBrand} ${companyRequest.laptop_model || companyRequest.laptopModel || ''}</td>
                                <td style="padding: 0.5rem; font-size: 0.8rem; color: #94a3b8;" dir="ltr">${companyRequest.serial_number || companyRequest.serialNumber || '—'}</td>
                                <td style="padding: 0.5rem;">
                                    <select class="form-select" style="padding: 0.2rem; font-size: 0.75rem; background: rgba(255, 255, 255, 0.9); backdrop-filter: blur(10px); border: 1px solid rgba(0, 0, 0, 0.1); min-width: 100px;" onchange="adminManager.updateCompanyRequestStatus(${companyRequest.id}, this.value)">
                                        <option value="Received" ${companyRequest.status === 'Received' ? 'selected' : ''} style="background-color: rgba(59, 130, 246, 0.9); color: white;">تم الاستلام</option>
                                        <option value="Waiting Inspection" ${companyRequest.status === 'Waiting Inspection' ? 'selected' : ''} style="background-color: rgba(245, 158, 11, 0.9); color: white;">بانتظار الفحص</option>
                                        <option value="Under Maintenance" ${companyRequest.status === 'Under Maintenance' ? 'selected' : ''} style="background-color: rgba(139, 92, 246, 0.9); color: white;">قيد الصيانة</option>
                                        <option value="Waiting Parts" ${companyRequest.status === 'Waiting Parts' ? 'selected' : ''} style="background-color: rgba(239, 68, 68, 0.9); color: white;">بانتظار قطع الغيار</option>
                                        <option value="Ready" ${companyRequest.status === 'Ready' ? 'selected' : ''} style="background-color: rgba(16, 185, 129, 0.9); color: white;">جاهز للتسليم</option>
                                        <option value="Delivered" ${companyRequest.status === 'Delivered' ? 'selected' : ''} style="background-color: rgba(107, 114, 128, 0.9); color: white;">تم التسليم للعميل</option>
                                    </select>
                                </td>
                                <td style="padding: 0.5rem;"><span class="priority-badge ${this.getPriorityClass(companyRequest.priority)}" style="font-size: 0.75rem; padding: 0.25rem 0.5rem;">${this.translatePriority(companyRequest.priority)}</span></td>
                                <td style="padding: 0.5rem; max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${companyRequest.admin_reply || companyRequest.adminReply || '—'}</td>
                                <td style="padding: 0.5rem;">${companyRequest.technician || '—'}</td>
                                <td style="padding: 0.5rem;">${Utils.formatDate(companyRequest.created_at || companyRequest.createdAt)}</td>
                                <td style="padding: 0.5rem;">
                                    <div style="display: flex; gap: 0.25rem; flex-wrap: wrap;">
                                        <button class="btn btn-primary" style="padding: 0.25rem 0.5rem; font-size: 0.75rem;"
                                                onclick="adminManager.viewCompanyRequest(${companyRequest.id})">
                                            <i class="fas fa-eye"></i>
                                        </button>
                                        <button class="btn btn-secondary" style="padding: 0.25rem 0.5rem; font-size: 0.75rem;"
                                                onclick="adminManager.quickEditCompanyRequest(${companyRequest.id})" title="تعديل سريع">
                                            <i class="fas fa-edit"></i>
                                        </button>
                                        <button class="btn btn-secondary" style="padding: 0.25rem 0.5rem; font-size: 0.75rem;"
                                                onclick="adminManager.convertCompanyRequestToSingle(${companyRequest.id})" title="تحويل لطلب عادي">
                                            <i class="fas fa-laptop"></i>
                                        </button>
                                        <button class="btn btn-secondary" style="padding: 0.25rem 0.5rem; font-size: 0.75rem;"
                                                onclick="adminManager.convertCompanyRequestToBulk(${companyRequest.id})" title="تحويل لطلب جملة">
                                            <i class="fas fa-boxes"></i>
                                        </button>
                                        <button class="btn btn-danger" style="padding: 0.25rem 0.5rem; font-size: 0.75rem;"
                                                onclick="adminManager.deleteCompanyRequest(${companyRequest.id})">
                                            <i class="fas fa-trash"></i>
                                        </button>
                                    </div>
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
            <div id="companyRequestsPagination" style="margin-top: 1.5rem;"></div>
        `;

        this.renderPagination('companyRequestsPagination', pages);
    }

    /**
     * Render critical orders page
     */
    renderCriticalOrders() {
        const container = document.getElementById('criticalOrdersContainer');
        if (!container) return;

        // Get all critical orders from all sources
        const criticalOrders = this.getCriticalOrders();
        const filteredOrders = this.filterCriticalOrders(criticalOrders);
        const { data, pages } = this.paginate(filteredOrders);

        // Handle empty page scenario: if current page is beyond available pages, go to last page
        if (this.currentPage > pages && pages > 0) {
            this.currentPage = pages;
            const { data: newData, pages: newPages } = this.paginate(this.filterCriticalOrders(criticalOrders));
            this.renderCriticalSummaryCards(criticalOrders);
            this.renderCriticalOrdersTable(newData, newPages);
            return;
        }

        // Render summary cards
        this.renderCriticalSummaryCards(criticalOrders);

        if (data.length === 0) {
            container.innerHTML = `
                <div class="glass-card" style="text-align: center; padding: 3rem;">
                    <i class="fas fa-check-circle" style="font-size: 3rem; color: #10b981; margin-bottom: 1rem;"></i>
                    <p style="color: #94a3b8;">لا توجد طلبات حرجة حالياً</p>
                </div>
            `;
            return;
        }

        this.renderCriticalOrdersTable(data, pages);
    }

    renderCriticalOrdersTable(data, pages) {
        const container = document.getElementById('criticalOrdersContainer');
        if (!container) return;

        container.innerHTML = `
            <div style="overflow-x: auto;">
                <table class="table" style="font-size: 0.85rem;">
                    <thead>
                        <tr>
                            <th style="padding: 0.5rem;">رقم الطلب</th>
                            <th style="padding: 0.5rem;">الرقم التسلسلي</th>
                            <th style="padding: 0.5rem;">اسم العميل</th>
                            <th style="padding: 0.5rem;">الهاتف</th>
                            <th style="padding: 0.5rem;">النوع</th>
                            <th style="padding: 0.5rem;">تاريخ الإنشاء</th>
                            <th style="padding: 0.5rem;">العمر (أيام)</th>
                            <th style="padding: 0.5rem;">الحالة</th>
                            <th style="padding: 0.5rem;">الخطورة</th>
                            <th style="padding: 0.5rem;">إجراءات</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${data.map(order => `
                            <tr style="transition: background-color 0.2s;">
                                <td style="padding: 0.5rem; font-weight: 600;">${order.requestNumber}</td>
                                <td style="padding: 0.5rem; font-size: 0.8rem; color: #64748b;" dir="ltr">${order.serialNumber || 'غير متوفر'}</td>
                                <td style="padding: 0.5rem; font-weight: 600;">${order.customerName}</td>
                                <td style="padding: 0.5rem;" dir="ltr">${order.phone || '—'}</td>
                                <td style="padding: 0.5rem;">${this.translateOrderType(order.type)}</td>
                                <td style="padding: 0.5rem;">${Utils.formatDate(order.createdAt)}</td>
                                <td style="padding: 0.5rem; font-weight: 600;">${order.age}</td>
                                <td style="padding: 0.5rem;">
                                    <span class="status-badge ${this.getStatusClass(order.status)}">${this.translateStatus(order.status)}</span>
                                </td>
                                <td style="padding: 0.5rem;">
                                    <span class="priority-badge" style="${this.getSeverityStyle(order.severity)}">${this.translateSeverity(order.severity)}</span>
                                </td>
                                <td style="padding: 0.5rem;">
                                    <button class="btn btn-primary" style="padding: 0.25rem 0.5rem; font-size: 0.75rem;"
                                            onclick="adminManager.openCriticalOrder('${order.type}', ${order.id})">
                                        <i class="fas fa-eye"></i>
                                    </button>
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
            <div id="criticalOrdersPagination" style="margin-top: 1.5rem;"></div>
        `;

        this.renderPagination('criticalOrdersPagination', pages);
    }

    /**
     * Get all critical orders (2+ days old, not delivered)
     */
    getCriticalOrders() {
        const criticalOrders = [];
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Add normal requests
        this.requests.forEach(req => {
            if (req.status !== 'Delivered') {
                const createdDate = new Date(req.createdAt || req.created_at);
                const ageInDays = Math.floor((today - createdDate) / (1000 * 60 * 60 * 24));
                if (ageInDays >= 2) {
                    criticalOrders.push({
                        ...req,
                        type: 'normal',
                        requestNumber: req.requestNumber,
                        customerName: req.fullName,
                        phone: req.phone,
                        serialNumber: req.serialNumber || '',
                        createdAt: req.createdAt || req.created_at,
                        status: req.status,
                        age: ageInDays,
                        severity: this.getSeverity(ageInDays)
                    });
                }
            }
        });

        // Add bulk requests - handle multiple devices
        this.bulkRequests.forEach(req => {
            if (req.status !== 'Delivered') {
                const createdDate = new Date(req.createdAt || req.created_at);
                const ageInDays = Math.floor((today - createdDate) / (1000 * 60 * 60 * 24));
                if (ageInDays >= 2) {
                    // Collect all serial numbers from devices
                    let serialNumbers = [];
                    if (req.devices && Array.isArray(req.devices)) {
                        serialNumbers = req.devices
                            .map(d => d.serialNumber)
                            .filter(sn => sn && sn.trim() !== '');
                    }

                    criticalOrders.push({
                        ...req,
                        type: 'bulk',
                        requestNumber: req.requestNumber,
                        customerName: req.customerName,
                        phone: req.customerPhone,
                        serialNumber: serialNumbers.length > 0 ? serialNumbers.join(', ') : '',
                        createdAt: req.createdAt || req.created_at,
                        status: req.status,
                        age: ageInDays,
                        severity: this.getSeverity(ageInDays)
                    });
                }
            }
        });

        // Add company requests
        this.companyRequests.forEach(req => {
            if (req.status !== 'Delivered') {
                const createdDate = new Date(req.createdAt || req.created_at);
                const ageInDays = Math.floor((today - createdDate) / (1000 * 60 * 60 * 24));
                if (ageInDays >= 2) {
                    criticalOrders.push({
                        ...req,
                        type: 'company',
                        requestNumber: req.request_number || req.requestNumber,
                        customerName: req.full_name || req.fullName,
                        phone: req.phone,
                        serialNumber: req.serial_number || req.serialNumber || '',
                        createdAt: req.createdAt || req.created_at,
                        status: req.status,
                        age: ageInDays,
                        severity: this.getSeverity(ageInDays)
                    });
                }
            }
        });

        // Sort by age (oldest first)
        criticalOrders.sort((a, b) => b.age - a.age);

        return criticalOrders;
    }

    /**
     * Filter critical orders based on severity, type, and status
     */
    filterCriticalOrders(orders) {
        const severityFilter = document.getElementById('criticalSeverityFilter')?.value || 'all';
        const typeFilter = document.getElementById('criticalTypeFilter')?.value || 'all';
        const statusFilter = document.getElementById('criticalStatusFilter')?.value || 'all';

        let filtered = [...orders];

        // Filter by severity
        if (severityFilter !== 'all') {
            filtered = filtered.filter(order => {
                switch (severityFilter) {
                    case '2-5':
                        return order.age >= 2 && order.age <= 5;
                    case '6-15':
                        return order.age >= 6 && order.age <= 15;
                    case '16-30':
                        return order.age >= 16 && order.age <= 30;
                    case '30+':
                        return order.age > 30;
                    default:
                        return true;
                }
            });
        }

        // Filter by type
        if (typeFilter !== 'all') {
            filtered = filtered.filter(order => order.type === typeFilter);
        }

        // Filter by status
        if (statusFilter !== 'all') {
            filtered = filtered.filter(order => order.status === statusFilter);
        }

        return filtered;
    }

    /**
     * Render critical orders summary cards
     */
    renderCriticalSummaryCards(orders) {
        const container = document.getElementById('criticalSummaryCards');
        if (!container) return;

        const counts = {
            total: orders.length,
            earlyWarning: orders.filter(o => o.age >= 2 && o.age <= 5).length,
            delayed: orders.filter(o => o.age >= 6 && o.age <= 15).length,
            severelyDelayed: orders.filter(o => o.age >= 16 && o.age <= 30).length,
            criticallyDelayed: orders.filter(o => o.age > 30).length
        };

        container.innerHTML = `
            <div class="glass-card" style="padding: 1.5rem; background: linear-gradient(135deg, rgba(239, 68, 68, 0.15), rgba(220, 38, 38, 0.1)); border: 2px solid #ef4444;">
                <div style="text-align: center;">
                    <h3 style="margin: 0; color: #ef4444; font-size: 1.5rem;">${counts.total}</h3>
                    <p style="margin: 0; color: #94a3b8; font-size: 0.875rem;">إجمالي الطلبات الحرجة</p>
                </div>
            </div>
            <div class="glass-card" style="padding: 1.5rem; background: linear-gradient(135deg, rgba(245, 158, 11, 0.15), rgba(234, 179, 8, 0.1)); border: 2px solid #f59e0b;">
                <div style="text-align: center;">
                    <h3 style="margin: 0; color: #f59e0b; font-size: 1.5rem;">${counts.earlyWarning}</h3>
                    <p style="margin: 0; color: #94a3b8; font-size: 0.875rem;">2-5 أيام (تحذير)</p>
                </div>
            </div>
            <div class="glass-card" style="padding: 1.5rem; background: linear-gradient(135deg, rgba(249, 115, 22, 0.15), rgba(234, 88, 12, 0.1)); border: 2px solid #f97316;">
                <div style="text-align: center;">
                    <h3 style="margin: 0; color: #f97316; font-size: 1.5rem;">${counts.delayed}</h3>
                    <p style="margin: 0; color: #94a3b8; font-size: 0.875rem;">6-15 يوم (متأخر)</p>
                </div>
            </div>
            <div class="glass-card" style="padding: 1.5rem; background: linear-gradient(135deg, rgba(239, 68, 68, 0.15), rgba(220, 38, 38, 0.1)); border: 2px solid #ef4444;">
                <div style="text-align: center;">
                    <h3 style="margin: 0; color: #ef4444; font-size: 1.5rem;">${counts.severelyDelayed}</h3>
                    <p style="margin: 0; color: #94a3b8; font-size: 0.875rem;">16-30 يوم (شديد التأخير)</p>
                </div>
            </div>
            <div class="glass-card" style="padding: 1.5rem; background: linear-gradient(135deg, rgba(153, 27, 27, 0.25), rgba(127, 29, 29, 0.2)); border: 2px solid #7f1d1d;">
                <div style="text-align: center;">
                    <h3 style="margin: 0; color: #7f1d1d; font-size: 1.5rem;">${counts.criticallyDelayed}</h3>
                    <p style="margin: 0; color: #94a3b8; font-size: 0.875rem;">أكثر من 30 يوم (حرج)</p>
                </div>
            </div>
        `;
    }

    /**
     * Get severity level based on age in days
     */
    getSeverity(ageInDays) {
        if (ageInDays >= 2 && ageInDays <= 5) return 'early-warning';
        if (ageInDays >= 6 && ageInDays <= 15) return 'delayed';
        if (ageInDays >= 16 && ageInDays <= 30) return 'severely-delayed';
        if (ageInDays > 30) return 'critically-delayed';
        return 'early-warning';
    }

    /**
     * Translate severity level to Arabic
     */
    translateSeverity(severity) {
        const translations = {
            'early-warning': 'تحذير',
            'delayed': 'متأخر',
            'severely-delayed': 'شديد التأخير',
            'critically-delayed': 'حرج'
        };
        return translations[severity] || severity;
    }

    /**
     * Get CSS style for severity badge
     */
    getSeverityStyle(severity) {
        const styles = {
            'early-warning': 'background: linear-gradient(135deg, rgba(245, 158, 11, 0.9), rgba(234, 179, 8, 0.8)); color: white;',
            'delayed': 'background: linear-gradient(135deg, rgba(249, 115, 22, 0.9), rgba(234, 88, 12, 0.8)); color: white;',
            'severely-delayed': 'background: linear-gradient(135deg, rgba(239, 68, 68, 0.9), rgba(220, 38, 38, 0.8)); color: white;',
            'critically-delayed': 'background: linear-gradient(135deg, rgba(153, 27, 27, 0.9), rgba(127, 29, 29, 0.8)); color: white;'
        };
        return styles[severity] || styles['early-warning'];
    }

    /**
     * Translate order type to Arabic
     */
    translateOrderType(type) {
        const translations = {
            'normal': 'عادي',
            'bulk': 'جملة',
            'company': 'موظفي شركة'
        };
        return translations[type] || type;
    }

    /**
     * Open critical order details
     */
    openCriticalOrder(type, id) {
        switch (type) {
            case 'normal':
                this.viewRequest(id);
                break;
            case 'bulk':
                this.viewBulkRequest(id);
                break;
            case 'company':
                this.viewCompanyRequest(id);
                break;
        }
    }

    /**
     * Update critical orders badge
     */
    updateCriticalBadge() {
        const criticalOrders = this.getCriticalOrders();
        const badge = document.getElementById('sidebarCriticalBadge');
        if (badge) {
            if (criticalOrders.length > 0) {
                badge.textContent = criticalOrders.length;
                badge.style.display = 'flex';
            } else {
                badge.style.display = 'none';
            }
        }
    }

    /**
     * Filter company requests
     */
    filterCompanyRequests(requests) {
        const searchTerm = document.getElementById('companySearchInput')?.value?.toLowerCase() || '';
        const statusFilter = document.getElementById('companyStatusFilter')?.value || '';

        let filtered = [...requests];

        // Search filter
        if (searchTerm) {
            filtered = filtered.filter(r =>
                ((r.full_name || r.fullName) && (r.full_name || r.fullName).toLowerCase().includes(searchTerm)) ||
                (r.phone && r.phone.includes(searchTerm)) ||
                ((r.recorded_by || r.recordedBy) && (r.recorded_by || r.recordedBy).toLowerCase().includes(searchTerm)) ||
                ((r.employee_name || r.employeeName) && (r.employee_name || r.employeeName).toLowerCase().includes(searchTerm)) ||
                ((r.request_number || r.requestNumber) && (r.request_number || r.requestNumber).toLowerCase().includes(searchTerm)) ||
                ((r.serial_number || r.serialNumber) && (r.serial_number || r.serialNumber).toLowerCase().includes(searchTerm)) ||
                ((r.laptop_brand || r.laptopBrand) && (r.laptop_brand || r.laptopBrand).toLowerCase().includes(searchTerm))
            );
        }

        // Handle today's filter
        if (this._companyTodayFilter) {
            const todayString = this._companyTodayFilter;
            console.log('🔍 Filtering company requests for today:', todayString);
            console.log('🔍 Total company requests before filter:', filtered.length);
            
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            filtered = filtered.filter(r => {
                const requestDate = new Date(r.createdAt || r.created_at);
                requestDate.setHours(0, 0, 0, 0);
                const isToday = requestDate.getTime() === today.getTime();
                console.log(`🔍 Request ${r.requestNumber}: ${requestDate.toISOString().slice(0, 10)} vs ${todayString} -> ${isToday ? 'TODAY' : 'NOT TODAY'}`);
                return isToday;
            });
            
            console.log('🔍 Total company requests after filter:', filtered.length);
        }

        // Special maintenance filter
        if (this._companySpecialFilter === 'maintenance') {
            const maintenanceStatuses = ['Under Maintenance', 'Waiting Inspection', 'Waiting Parts'];
            filtered = filtered.filter(r => maintenanceStatuses.includes(r.status));
        } else if (this._companySpecialFilter === 'received') {
            filtered = filtered.filter(r => r.status === 'Received');
        }

        // Status filter
        if (statusFilter) {
            if (statusFilter === 'today') {
                const today = new Date().toISOString().slice(0, 10);
                filtered = filtered.filter(r => {
                    const requestDate = new Date(r.createdAt || r.created_at).toISOString().slice(0, 10);
                    return requestDate === today;
                });
            } else if (statusFilter === 'yesterday') {
                const yesterday = new Date();
                yesterday.setHours(0, 0, 0, 0);
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                filtered = filtered.filter(r => {
                    const requestDate = new Date(r.createdAt || r.created_at);
                    requestDate.setHours(0, 0, 0, 0);
                    return requestDate.getTime() === yesterday.getTime();
                });
            } else if (statusFilter === 'week') {
                const weekAgo = new Date();
                weekAgo.setDate(weekAgo.getDate() - 7);
                weekAgo.setHours(0, 0, 0, 0);
                filtered = filtered.filter(r => new Date(r.createdAt || r.created_at) >= weekAgo);
            } else if (statusFilter === 'month') {
                const monthAgo = new Date();
                monthAgo.setMonth(monthAgo.getMonth() - 1);
                monthAgo.setHours(0, 0, 0, 0);
                filtered = filtered.filter(r => new Date(r.createdAt || r.created_at) >= monthAgo);
            } else {
                filtered = filtered.filter(r => r.status === statusFilter);
            }
        }

        return filtered;
    }

    /**
     * View company request details
     */
    async viewCompanyRequest(companyRequestId) {
        try {
            const response = await fetch(`/api/company-requests/${companyRequestId}`);
            if (!response.ok) throw new Error('Failed to fetch company request details');
            
            const companyRequest = await response.json();
            
            const content = `
                <div style="max-height: 70vh; overflow-y: auto;">
                    <div class="request-card-header">
                        <div>
                            <h3 style="font-size: 1.5rem; margin-bottom: 0.5rem;">${companyRequest.request_number || companyRequest.requestNumber}</h3>
                            <span class="status-badge ${this.getStatusClass(companyRequest.status)}">${this.translateStatus(companyRequest.status)}</span>
                        </div>
                    </div>
                    <div class="request-details">
                        <div class="request-detail-item"><span class="request-detail-label">الاسم</span><span class="request-detail-value">${companyRequest.full_name || companyRequest.fullName || ''}</span></div>
                        <div class="request-detail-item">
                            <span class="request-detail-label">رقم الهاتف</span>
                            <div style="display: flex; gap: 0.5rem; align-items: center;">
                                <span class="request-detail-value" id="companyRequestPhone_${companyRequest.id}">${companyRequest.phone || ''}</span>
                                <button type="button" onclick="adminManager.enableCompanyRequestPhoneEdit(${companyRequest.id})" class="btn" style="padding: 0.25rem 0.5rem; font-size: 0.75rem; white-space: nowrap; background: rgba(59, 130, 246, 0.2); border: 1px solid rgba(59, 130, 246, 0.5);">
                                    <i class="fas fa-edit"></i> تعديل
                                </button>
                            </div>
                        </div>
                        <div class="request-detail-item"><span class="request-detail-label">من سجل البيانات</span><span class="request-detail-value" style="font-weight: 600; color: #10b981;">${companyRequest.recorded_by || companyRequest.recordedBy || '—'}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">اسم الموظف</span><span class="request-detail-value">${companyRequest.employee_name || companyRequest.employeeName || '—'}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">الجهاز</span><span class="request-detail-value">${companyRequest.laptop_brand || companyRequest.laptopBrand || ''} ${companyRequest.laptop_model || companyRequest.laptopModel || ''}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">الرقم التسلسلي</span><span class="request-detail-value" dir="ltr">${companyRequest.serial_number || companyRequest.serialNumber || '—'}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">تاريخ الاستلام المتوقع</span><span class="request-detail-value">${companyRequest.estimatedCompletionDate ? Utils.formatDate(companyRequest.estimatedCompletionDate) : (companyRequest.estimated_completion_date ? Utils.formatDate(companyRequest.estimated_completion_date) : '—')}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">تاريخ الطلب</span><span class="request-detail-value">${Utils.formatDate(companyRequest.created_at || companyRequest.createdAt)}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">المشكلة</span><span class="request-detail-value">${companyRequest.problem_description || companyRequest.problemDescription || ''}</span></div>
                    </div>

                    <form id="editCompanyRequestForm" style="margin-top: 1.5rem;">
                        <div class="form-group">
                            <label class="form-label">رقم الهاتف</label>
                            <input type="tel" class="form-input" name="phone" value="${companyRequest.phone || ''}" placeholder="أدخل رقم الهاتف">
                        </div>
                        <div class="form-group">
                            <label class="form-label">وصف المشكلة</label>
                            <textarea class="form-textarea" name="problemDescription" rows="3">${companyRequest.problem_description || companyRequest.problemDescription || ''}</textarea>
                        </div>
                        <div class="form-group">
                            <label class="form-label">رد الإدارة</label>
                            <textarea class="form-textarea" name="adminReply" rows="3">${companyRequest.admin_reply || companyRequest.adminReply || ''}</textarea>
                        </div>
                        <div class="form-group">
                            <label class="form-label">تكلفة الصيانة (ج.م)</label>
                            <input type="number" class="form-input" name="cost" value="${companyRequest.cost || ''}" placeholder="أدخل تكلفة الصيانة" min="0" step="0.01">
                        </div>
                        <div class="form-group">
                            <label class="form-label">الفني المسؤول (يمكن اختيار أكثر من فني)</label>
                            <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 0.5rem; max-height: 200px; overflow-y: auto; border: 1px solid #374151; border-radius: 0.375rem; padding: 0.5rem;">
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذ ابراهيم" ${companyRequest.technician && companyRequest.technician.includes('استاذ ابراهيم') ? 'checked' : ''}> استاذ ابراهيم
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذ محمد شاهين" ${companyRequest.technician && companyRequest.technician.includes('استاذ محمد شاهين') ? 'checked' : ''}> استاذ محمد شاهين
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="علياء" ${companyRequest.technician && companyRequest.technician.includes('علياء') ? 'checked' : ''}> علياء
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="سلمي" ${companyRequest.technician && companyRequest.technician.includes('سلمي') ? 'checked' : ''}> سلمي
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذة سهير رمزي" ${companyRequest.technician && companyRequest.technician.includes('استاذة سهير رمزي') ? 'checked' : ''}> استاذة سهير رمزي
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذة ناديه" ${companyRequest.technician && companyRequest.technician.includes('استاذة ناديه') ? 'checked' : ''}> استاذة ناديه
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذة ام كلثوم" ${companyRequest.technician && companyRequest.technician.includes('استاذة ام كلثوم') ? 'checked' : ''}> استاذة ام كلثوم
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذة اسماء" ${companyRequest.technician && companyRequest.technician.includes('استاذة اسماء') ? 'checked' : ''}> استاذة اسماء
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذ خالد و عبدالله رضا" ${companyRequest.technician && companyRequest.technician.includes('استاذ خالد و عبدالله رضا') ? 'checked' : ''}> استاذ خالد و عبدالله رضا
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذ محمد علي و عم وليد" ${companyRequest.technician && companyRequest.technician.includes('استاذ محمد علي و عم وليد') ? 'checked' : ''}> استاذ محمد علي و عم وليد
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="الاستاذ عبد الدالي" ${companyRequest.technician && companyRequest.technician.includes('الاستاذ عبد الدالي') ? 'checked' : ''}> الاستاذ عبد الدالي
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="الاستاذ نادر" ${companyRequest.technician && companyRequest.technician.includes('الاستاذ نادر') ? 'checked' : ''}> الاستاذ نادر
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="الاستاذ عبدالله موسي" ${companyRequest.technician && companyRequest.technician.includes('الاستاذ عبدالله موسي') ? 'checked' : ''}> الاستاذ عبدالله موسي
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذ احمد اسلام و احمد طه" ${companyRequest.technician && companyRequest.technician.includes('استاذ احمد اسلام و احمد طه') ? 'checked' : ''}> استاذ احمد اسلام و احمد طه
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="المهندس عبد الفتاح وادم" ${companyRequest.technician && companyRequest.technician.includes('المهندس عبد الفتاح وادم') ? 'checked' : ''}> المهندس عبد الفتاح وادم
                                </label>
                            </div>
                        </div>
                        <div class="form-group">
                            <label class="form-label">تاريخ ووقت الاستلام المتوقع</label>
                            <input type="datetime-local" class="form-input" name="estimatedCompletionDate" value="${companyRequest.estimatedCompletionDate ? new Date(companyRequest.estimatedCompletionDate).toISOString().slice(0, 16) : (companyRequest.estimated_completion_date ? new Date(companyRequest.estimated_completion_date).toISOString().slice(0, 16) : '')}">
                        </div>
                        <div class="form-group">
                            <label class="form-label">تحديث الحالة</label>
                            <select class="form-select" name="status">
                                <option value="Received" ${companyRequest.status === 'Received' ? 'selected' : ''}>تم الاستلام</option>
                                <option value="Waiting Inspection" ${companyRequest.status === 'Waiting Inspection' ? 'selected' : ''}>بانتظار الفحص</option>
                                <option value="Under Maintenance" ${companyRequest.status === 'Under Maintenance' ? 'selected' : ''}>قيد الصيانة</option>
                                <option value="Waiting Parts" ${companyRequest.status === 'Waiting Parts' ? 'selected' : ''}>بانتظار قطع الغيار</option>
                                <option value="Ready" ${companyRequest.status === 'Ready' ? 'selected' : ''}>جاهز للتسليم</option>
                                <option value="Delivered" ${companyRequest.status === 'Delivered' ? 'selected' : ''}>تم التسليم للعميل</option>
                            </select>
                        </div>
                        <button type="submit" class="btn btn-primary"><i class="fas fa-save"></i> حفظ التغييرات</button>
                    </form>
                </div>
            `;

            modalManager.safeDestroy('view-company-request');
            modalManager.create('view-company-request', 'تفاصيل الطلب', content);

            const form = document.getElementById('editCompanyRequestForm');
            if (form) {
                form.addEventListener('submit', async (e) => {
                    e.preventDefault();
                    e.stopPropagation();

                    const estimatedCompletionDateValue = form.estimatedCompletionDate.value;
                let estimatedCompletionDate = null;
                if (estimatedCompletionDateValue) {
                    const dateObj = new Date(estimatedCompletionDateValue);
                    if (!isNaN(dateObj.getTime())) {
                        estimatedCompletionDate = dateObj.toISOString();
                    }
                }

                const updateData = {
                    phone: form.phone.value,
                    problemDescription: form.problemDescription.value,
                    adminReply: form.adminReply.value,
                    cost: parseFloat(form.cost.value) || 0,
                    technician: Array.from(form.querySelectorAll('input[name="technician"]:checked')).map(cb => cb.value).join(' و '),
                    estimatedCompletionDate: estimatedCompletionDate,
                    status: form.status.value
                };

                try {
                    const response = await fetch(`/api/company-requests/${companyRequestId}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(updateData)
                    });

                    if (!response.ok) throw new Error('Failed to update company request');

                    const updatedData = await response.json();

                    // Update local data instead of reloading everything
                    const index = this.companyRequests.findIndex(r => r.id === companyRequestId);
                    if (index !== -1) {
                        this.companyRequests[index] = { ...this.companyRequests[index], ...updatedData };
                        this.renderCompanyRequests();
                    }

                    toast.success('تم تحديث الطلب بنجاح');
                    modalManager.close('view-company-request');
                } catch (error) {
                    console.error('Error updating company request:', error);
                    toast.error('فشل تحديث الطلب');
                }
                });
            }

            modalManager.open('view-company-request');
        } catch (error) {
            console.error('Error viewing company request:', error);
            toast.error('فشل تحميل تفاصيل الطلب');
        }
    }

    /**
     * Delete company request
     */
    async deleteCompanyRequest(companyRequestId) {
        if (!confirm('هل أنت متأكد من حذف طلب موظفي الشركة؟ سيتم نقله إلى سلة المحذوفات ويمكن استعادته.')) {
            return;
        }

        try {
            const response = await fetch(`/api/company-requests/${companyRequestId}/soft-delete`, {
                method: 'PUT'
            });

            if (response.ok) {
                toast.success('تم نقل طلب موظفي الشركة إلى سلة المحذوفات');
                await this.loadData();
                this.renderCompanyRequests();
            } else {
                throw new Error('Failed to soft delete company request');
            }
        } catch (error) {
            console.error('Error soft deleting company request:', error);
            toast.error('فشل في حذف طلب موظفي الشركة');
        }
    }

    /**
     * Convert company request to bulk request
     */
    async convertCompanyRequestToBulk(companyRequestId) {
        if (!confirm('هل أنت متأكد من تحويل هذا الطلب إلى طلب جملة؟ سيتم نقله من قسم طلبات موظفي الشركة إلى قسم طلبات الجملة.')) {
            return;
        }

        try {
            loading.show('جاري تحويل الطلب...');
            const response = await fetch(`/api/company-requests/${companyRequestId}/convert-to-bulk`, {
                method: 'POST'
            });

            if (response.ok) {
                const result = await response.json();
                toast.success('تم تحويل الطلب إلى طلب جملة بنجاح');
                await this.loadData();
                this.renderCompanyRequests();
            } else {
                throw new Error('Failed to convert request');
            }
        } catch (error) {
            console.error('Error converting company request to bulk:', error);
            toast.error('فشل في تحويل الطلب');
        } finally {
            loading.hide();
        }
    }

    /**
     * Read the server's Arabic error message from a failed response
     */
    async readServerError(response, fallback) {
        try {
            const data = await response.json();
            if (data && data.error) return data.error;
        } catch (e) { /* not json */ }
        return fallback || 'فشل في تحويل الطلب';
    }

    /**
     * Convert company request to single request
     */
    async convertCompanyRequestToSingle(companyRequestId) {
        if (!confirm('هل أنت متأكد من تحويل هذا الطلب إلى طلب عادي؟ الطلب هيتنقل من قسم موظفي الشركة لقسم الطلبات العادية برقم من سلسلة YAS.')) {
            return;
        }

        try {
            loading.show('جاري تحويل الطلب...');
            const response = await fetch(`/api/company-requests/${companyRequestId}/convert-to-single`, {
                method: 'POST'
            });

            if (response.ok) {
                toast.success('تم تحويل الطلب بنجاح');
                await this.loadData();
                this.renderCompanyRequests();
            } else {
                throw new Error(await this.readServerError(response, 'فشل في تحويل الطلب'));
            }
        } catch (error) {
            toast.error(error.message || 'فشل في تحويل الطلب');
        } finally {
            loading.hide();
        }
    }

    /**
     * Convert bulk request to single request
     */
    async convertBulkRequestToSingle(bulkRequestId) {
        const bulk = (this.bulkRequests || []).find(r => r.id === bulkRequestId);
        const deviceCount = bulk && bulk.devices ? bulk.devices.length : 1;
        if (deviceCount > 1) {
            toast.error('الطلب فيه ' + deviceCount + ' أجهزة. الطلب العادي بياخد جهاز واحد بس — استخدم «تحويل لشركة» عشان كل الأجهزة تتنقل، أو احذف الأجهزة الزيادة الأول.');
            return;
        }
        if (!confirm('هل أنت متأكد من تحويل هذا الطلب إلى طلب عادي؟ الطلب هيتنقل من قسم طلبات الجملة لقسم الطلبات العادية برقم من سلسلة YAS، وجهاز واحد هيتنقل معاه.')) {
            return;
        }

        try {
            loading.show('جاري تحويل الطلب...');
            const response = await fetch(`/api/bulk-requests/${bulkRequestId}/convert-to-single`, {
                method: 'POST'
            });

            if (response.ok) {
                toast.success('تم تحويل الطلب بنجاح');
                await this.loadData();
                this.renderBulkRequests();
            } else {
                throw new Error(await this.readServerError(response, 'فشل في تحويل الطلب'));
            }
        } catch (error) {
            toast.error(error.message || 'فشل في تحويل الطلب');
        } finally {
            loading.hide();
        }
    }

    /**
     * Convert bulk request to company request
     */
    async convertBulkRequestToCompany(bulkRequestId) {
        const bulk = (this.bulkRequests || []).find(r => r.id === bulkRequestId);
        const deviceCount = bulk && bulk.devices ? bulk.devices.length : 0;
        if (!confirm('هل أنت متأكد من تحويل هذا الطلب إلى طلب موظفي شركة؟ كل الأجهزة (' + deviceCount + ' جهاز) هتتنقل من قسم طلبات الجملة لقسم طلبات موظفي الشركة، وكل جهاز هيتحول لطلب مستقل برقم من سلسلة YAS-COMP. مفيش جهاز هيتشال.')) {
            return;
        }

        try {
            loading.show('جاري تحويل الطلب...');
            const response = await fetch(`/api/bulk-requests/${bulkRequestId}/convert-to-company`, {
                method: 'POST'
            });

            if (response.ok) {
                const result = await response.json();
                const n = result && result.count ? result.count : deviceCount;
                toast.success('تم تحويل الطلب إلى ' + n + ' طلب موظفي شركة بنجاح');
                await this.loadData();
                this.renderBulkRequests();
            } else {
                throw new Error(await this.readServerError(response, 'فشل في تحويل الطلب'));
            }
        } catch (error) {
            console.error('Error converting bulk request to company:', error);
            toast.error(error.message || 'فشل في تحويل الطلب');
        } finally {
            loading.hide();
        }
    }

    /**
     * Delete all company requests
     */
    async deleteAllCompanyRequests() {
        if (!confirm('هل أنت متأكد من حذف جميع طلبات موظفي الشركة؟ هذا الإجراء لا يمكن التراجع عنه.')) {
            return;
        }

        try {
            const response = await fetch('/api/company-requests', {
                method: 'DELETE'
            });

            if (response.ok) {
                toast.success('تم حذف جميع طلبات موظفي الشركة بنجاح');
                await this.loadData();
                this.renderCompanyRequests();
            } else {
                toast.error('فشل حذف الطلبات');
            }
        } catch (error) {
            console.error('Error deleting all company requests:', error);
            toast.error('فشل حذف جميع الطلبات');
        }
    }

    /**
     * Delete all bulk requests
     */
    async deleteAllBulkRequests() {
        if (!confirm('هل أنت متأكد من حذف جميع طلبات الجملة؟ هذا الإجراء لا يمكن التراجع عنه.')) {
            return;
        }

        try {
            const response = await fetch('/api/bulk-requests', {
                method: 'DELETE'
            });

            if (response.ok) {
                toast.success('تم حذف جميع طلبات الجملة بنجاح');
                await this.loadData();
                this.renderBulkRequests();
            } else {
                const errorText = await response.text();
                console.error('Delete all failed:', errorText);
                toast.error('فشل حذف جميع الطلبات');
            }
        } catch (error) {
            console.error('Error deleting all bulk requests:', error);
            toast.error('فشل حذف جميع الطلبات');
        }
    }
    groupBulkRequestsByCustomer(requests) {
        const groups = {};
        
        requests.forEach(request => {
            const key = request.phone;
            if (!groups[key]) {
                groups[key] = {
                    customerName: request.fullName,
                    customerPhone: request.phone,
                    deviceCount: 0,
                    requestNumbers: [],
                    status: request.status,
                    createdAt: request.createdAt
                };
            }
            groups[key].deviceCount++;
            groups[key].requestNumbers.push(request.requestNumber);
        });

        return Object.values(groups);
    }

    /**
     * Filter bulk requests
     */
    filterBulkRequests(requests) {
        const searchTerm = document.getElementById('bulkSearchInput')?.value?.toLowerCase() || '';
        const statusFilter = document.getElementById('bulkStatusFilter')?.value || 'All';

        let filtered = [...requests];

        // Search filter - by request number, brand, and serial number
        if (searchTerm) {
            filtered = filtered.filter(r => 
                (r.requestNumber && r.requestNumber.toLowerCase().includes(searchTerm)) ||
                (r.devices && r.devices.some(d => 
                    (d.laptopBrand && d.laptopBrand.toLowerCase().includes(searchTerm)) ||
                    (d.serialNumber && d.serialNumber.toLowerCase().includes(searchTerm))
                ))
            );
        }

        // Special maintenance filter
        if (this._bulkSpecialFilter === 'maintenance') {
            const maintenanceStatuses = ['Under Maintenance', 'Waiting Inspection', 'Waiting Parts'];
            filtered = filtered.filter(r => maintenanceStatuses.includes(r.status));
        } else if (this._bulkSpecialFilter === 'received') {
            filtered = filtered.filter(r => r.status === 'Received');
        }

        // Status filter
        if (statusFilter !== 'All' && statusFilter !== '') {
            if (statusFilter === 'today') {
                const today = new Date().toISOString().slice(0, 10);
                filtered = filtered.filter(r => {
                    const requestDate = new Date(r.createdAt || r.created_at).toISOString().slice(0, 10);
                    return requestDate === today;
                });
            } else {
                filtered = filtered.filter(r => r.status === statusFilter);
            }
        }

        return filtered;
    }

    /**
     * View all devices in a bulk request
     */
    async viewBulkRequestDevices(bulkRequestId) {
        try {
            const response = await fetch(`/api/bulk-requests/${bulkRequestId}`);
            if (!response.ok) throw new Error('Failed to fetch bulk request details');
            
            const bulkRequest = await response.json();
            
            const content = `
                <div style="max-height: 70vh; overflow-y: auto;">
                    <div class="request-card-header">
                        <div>
                            <h3 style="font-size: 1.5rem; margin-bottom: 0.5rem;">${bulkRequest.requestNumber} - جميع الأجهزة</h3>
                            <span class="status-badge ${this.getStatusClass(bulkRequest.status)}">${this.translateStatus(bulkRequest.status)}</span>
                        </div>
                        <button type="button" onclick="adminManager.exportSingleBulkRequestToExcel(${bulkRequestId})" class="btn btn-success" style="padding: 0.5rem 1rem;">
                            <i class="fas fa-file-excel"></i> تصدير Excel
                        </button>
                    </div>
                    <div class="request-details">
                        <div class="request-detail-item"><span class="request-detail-label">اسم العميل</span><span class="request-detail-value">${bulkRequest.customerName}</span></div>
                        <div class="request-detail-item">
                            <span class="request-detail-label">رقم الهاتف</span>
                            <div style="display: flex; gap: 0.5rem; align-items: center;">
                                <span class="request-detail-value" id="bulkRequestDevicesPhone_${bulkRequest.id}" style="font-weight: 600; color: #3b82f6;">${bulkRequest.customerPhone || '—'}</span>
                                <button type="button" onclick="adminManager.enableBulkRequestPhoneEdit(${bulkRequest.id})" class="btn" style="padding: 0.25rem 0.5rem; font-size: 0.75rem; white-space: nowrap; background: rgba(59, 130, 246, 0.2); border: 1px solid rgba(59, 130, 246, 0.5);">
                                    <i class="fas fa-edit"></i> تعديل
                                </button>
                            </div>
                        </div>
                        <div class="request-detail-item"><span class="request-detail-label">من سجل البيانات</span><span class="request-detail-value" style="font-weight: 600; color: #10b981;">${bulkRequest.recordedBy || bulkRequest.recorded_by || '—'}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">عدد الأجهزة</span><span class="request-detail-value">${bulkRequest.deviceCount}</span></div>
                    </div>

                    <div style="margin-top: 1.5rem;">
                        <button type="button" onclick="adminManager.showAddDeviceModal(${bulkRequest.id})" class="btn btn-primary" style="width: 100%; display: flex; align-items: center; justify-content: center; gap: 0.5rem;">
                            <i class="fas fa-plus"></i> إضافة لابتوب جديد
                        </button>
                    </div>

                    <div style="margin-top: 1.5rem;">
                        <h4 style="margin-bottom: 1rem; color: #94a3b8;">الأجهزة</h4>
                        <div style="overflow-x: auto;">
                            <table class="table">
                                <thead>
                                    <tr>
                                        <th>#</th>
                                        <th>الماركة</th>
                                        <th>الموديل</th>
                                        <th>الرقم التسلسلي</th>
                                        <th>الحالة</th>
                                        <th>رد الإدارة</th>
                                        <th>التكلفة</th>
                                        <th>الفني</th>
                                        <th>تاريخ الاستلام المتوقع</th>
                                        <th>إجراءات</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${bulkRequest.devices.map((device, index) => `
                                        <tr>
                                            <td style="font-weight: 600;">${device.deviceNumber}</td>
                                            <td>${device.laptopBrand}</td>
                                            <td>${device.laptopModel}</td>
                                            <td dir="ltr" style="color: #94a3b8;">${device.serialNumber || '—'}</td>
                                            <td>
                                                <div style="display: flex; align-items: center; gap: 0.5rem;">
                                                    <span class="status-badge ${this.getStatusClass(device.status)}" style="font-size: 0.8rem; padding: 0.25rem 0.5rem;">${this.translateStatus(device.status)}</span>
                                                    <select class="form-select" style="padding: 0.25rem; font-size: 0.8rem; background: rgba(255, 255, 255, 0.9); backdrop-filter: blur(10px); border: 1px solid rgba(0, 0, 0, 0.1); width: auto;" onchange="adminManager.updateDeviceStatus(${bulkRequestId}, ${device.id}, this.value)">
                                                        <option value="Received" ${device.status === 'Received' ? 'selected' : ''} style="background-color: rgba(59, 130, 246, 0.9); color: white;">تم الاستلام</option>
                                                        <option value="Waiting Inspection" ${device.status === 'Waiting Inspection' ? 'selected' : ''} style="background-color: rgba(245, 158, 11, 0.9); color: white;">بانتظار الفحص</option>
                                                        <option value="Under Maintenance" ${device.status === 'Under Maintenance' ? 'selected' : ''} style="background-color: rgba(139, 92, 246, 0.9); color: white;">قيد الصيانة</option>
                                                        <option value="Waiting Parts" ${device.status === 'Waiting Parts' ? 'selected' : ''} style="background-color: rgba(239, 68, 68, 0.9); color: white;">بانتظار قطع الغيار</option>
                                                        <option value="Ready" ${device.status === 'Ready' ? 'selected' : ''} style="background-color: rgba(16, 185, 129, 0.9); color: white;">جاهز للتسليم</option>
                                                        <option value="Delivered" ${device.status === 'Delivered' ? 'selected' : ''} style="background-color: rgba(107, 114, 128, 0.9); color: white;">تم التسليم للعميل</option>
                                                    </select>
                                                </div>
                                            </td>
                                            <td>${device.adminReply || '—'}</td>
                                            <td>${device.cost > 0 ? device.cost : '—'}</td>
                                            <td>${device.technician || '—'}</td>
                                            <td>${device.estimatedCompletionDate ? Utils.formatDate(device.estimatedCompletionDate) : '—'}</td>
                                            <td>
                                                <button class="btn btn-primary" style="padding: 0.25rem 0.5rem; font-size: 0.8rem;"
                                                        onclick="adminManager.viewBulkDevice(${bulkRequestId}, ${device.id})">
                                                    <i class="fas fa-edit"></i> تعديل
                                                </button>
                                            </td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            `;
            
            const modalId = `view-bulk-devices-${bulkRequestId}`;
            modalManager.create(modalId, 'أجهزة طلب الجملة', content);
            modalManager.open(modalId);
        } catch (error) {
            console.error('Error viewing bulk request devices:', error);
            toast.error('فشل في تحميل الأجهزة');
        }
    }

    /**
     * Update bulk request status directly from table
     */
    async updateBulkRequestStatus(bulkRequestId, newStatus) {
        try {
            // Update only the status field
            const updateResponse = await fetch(`/api/bulk-requests/${bulkRequestId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: newStatus })
            });

            if (!updateResponse.ok) throw new Error('Failed to update bulk request status');

            toast.success('تم تحديث حالة الطلب بنجاح');
            await this.loadData();
            this.renderBulkRequests();

            // Update Critical Orders if currently viewing that section
            if (this.currentSection === 'critical-orders') {
                this.renderCriticalOrders();
            }
            // Always update badge
            this.updateCriticalBadge();
        } catch (error) {
            console.error('Error updating bulk request status:', error);
            toast.error('فشل تحديث حالة الطلب');
        }
    }

    /**
     * Update individual device status in bulk request
     */
    async updateDeviceStatus(bulkRequestId, deviceArrayIndex, newStatus) {
        try {
            // Get the bulk request
            const bulkRequest = this.bulkRequests.find(r => r.id === bulkRequestId);
            if (!bulkRequest) {
                toast.error('لم يتم العثور على الطلب');
                return;
            }

            // Update the specific device status
            const devices = bulkRequest.devices || [];
            if (devices[deviceArrayIndex]) {
                devices[deviceArrayIndex].status = newStatus;
            }

            // Update the bulk request with the modified devices
            const updateResponse = await fetch(`/api/bulk-requests/${bulkRequestId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ devices: devices })
            });

            if (!updateResponse.ok) throw new Error('Failed to update device status');

            toast.success('تم تحديث حالة الجهاز بنجاح');
            await this.loadData();
            this.renderBulkRequests();
        } catch (error) {
            console.error('Error updating device status:', error);
            toast.error('فشل تحديث حالة الجهاز');
        }
    }

    /**
     * Update company request status directly from table
     */
    async updateCompanyRequestStatus(companyRequestId, newStatus) {
        try {
            const updateResponse = await fetch(`/api/company-requests/${companyRequestId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: newStatus })
            });

            if (!updateResponse.ok) throw new Error('Failed to update company request status');

            toast.success('تم تحديث حالة الطلب بنجاح');
            await this.loadData();
            this.renderCompanyRequests();

            // Update Critical Orders if currently viewing that section
            if (this.currentSection === 'critical-orders') {
                this.renderCriticalOrders();
            }
            // Always update badge
            this.updateCriticalBadge();
        } catch (error) {
            console.error('Error updating company request status:', error);
            toast.error('فشل تحديث حالة الطلب');
        }
    }

    /**
     * Update request status directly from table
     */
    async updateRequestStatus(requestId, newStatus) {
        try {
            const updateResponse = await fetch(`/api/requests/${requestId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: newStatus })
            });

            if (!updateResponse.ok) throw new Error('Failed to update request status');

            // Update local data instead of reloading everything
            const index = this.requests.findIndex(r => r.id === requestId);
            if (index !== -1) {
                this.requests[index].status = newStatus;
                this.renderRequests();
                this.renderStats();
                this.renderCharts();
            }

            toast.success('تم تحديث حالة الطلب بنجاح');
        } catch (error) {
            console.error('Error updating request status:', error);
            toast.error('فشل تحديث حالة الطلب');
        }
    }

    /**
     * Update device status directly from table
     */
    async updateDeviceStatus(bulkRequestId, deviceId, newStatus) {
        try {
            console.log('Updating device status:', { bulkRequestId, deviceId, newStatus });

            // Update device status using the device-specific endpoint
            const updateResponse = await fetch(`/api/bulk-requests/devices/${deviceId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: newStatus })
            });

            if (!updateResponse.ok) {
                const errorText = await updateResponse.text();
                console.error('Error response:', errorText);
                throw new Error('Failed to update device status');
            }

            const result = await updateResponse.json();
            console.log('Device status updated:', result);

            // Reload data from server to get fresh data
            await this.loadData();
            this.renderBulkRequests();

            toast.success('تم تحديث حالة الجهاز بنجاح');
        } catch (error) {
            console.error('Error updating device status:', error);
            toast.error('فشل تحديث حالة الجهاز: ' + error.message);
        }
    }

    /**
     * dd/mm/yyyy formatting for the two device dates
     */
    formatDMY(value) {
        if (!value) return '';
        const d = new Date(value);
        if (isNaN(d.getTime())) return '';
        const p2 = (n) => String(n).padStart(2, '0');
        return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear();
    }

    formatISO(value) {
        if (!value) return '';
        const d = new Date(value);
        if (isNaN(d.getTime())) return '';
        const p2 = (n) => String(n).padStart(2, '0');
        return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
    }

    /**
     * Parse dd/mm/yyyy (also d/m/yyyy and yyyy-mm-dd) into an ISO string at 09:00 local
     */
    parseDMY(value) {
        if (!value) return null;
        const v = String(value).trim();
        let y, m, day;
        let mt = v.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
        if (mt) { day = +mt[1]; m = +mt[2]; y = +mt[3]; }
        else {
            mt = v.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/);
            if (!mt) return null;
            y = +mt[1]; m = +mt[2]; day = +mt[3];
        }
        if (m < 1 || m > 12 || day < 1 || day > 31) return null;
        const d = new Date(y, m - 1, day, 9, 0, 0);
        if (d.getFullYear() !== y || d.getMonth() !== m - 1 || d.getDate() !== day) return null;
        return d.toISOString();
    }

    pickDeviceDate(textId) {
        const native = document.getElementById(textId + '-native');
        if (!native) return;
        try { native.showPicker(); } catch (e) { native.click(); }
    }

    applyPickedDate(textId, isoValue) {
        const text = document.getElementById(textId);
        if (text) text.value = this.formatDMY(isoValue);
    }

    /**
     * Status label + colour key for a bulk device
     */
    deviceStatusMeta(status) {
        const map = {
            'Received': { slug: 'received', label: 'تم الاستلام' },
            'Waiting Inspection': { slug: 'inspection', label: 'بانتظار الفحص' },
            'Under Maintenance': { slug: 'maintenance', label: 'قيد الصيانة' },
            'Waiting Parts': { slug: 'parts', label: 'بانتظار قطع الغيار' },
            'Ready': { slug: 'ready', label: 'جاهز للتسليم' },
            'Delivered': { slug: 'delivered', label: 'تم التسليم' }
        };
        return map[status] || { slug: 'received', label: status || 'تم الاستلام' };
    }

    /**
     * Save the two dates of a bulk device to the database
     */
    async saveDeviceDates(bulkRequestId, deviceId) {
        const recvEl = document.getElementById('bdev-recv-' + deviceId);
        const estEl = document.getElementById('bdev-est-' + deviceId);
        const recvRaw = recvEl ? recvEl.value.trim() : '';
        const estRaw = estEl ? estEl.value.trim() : '';
        if (recvRaw && !this.parseDMY(recvRaw)) {
            toast.error('تاريخ استلام اللابتوب غير صحيح — اكتبه يوم/شهر/سنة');
            return;
        }
        if (estRaw && !this.parseDMY(estRaw)) {
            toast.error('تاريخ الاستلام المتوقع غير صحيح — اكتبه يوم/شهر/سنة');
            return;
        }
        const receivedDate = this.parseDMY(recvRaw);
        const estimatedCompletionDate = this.parseDMY(estRaw);
        try {
            loading.show('جاري حفظ التواريخ...');
            const res = await fetch('/api/bulk-requests/devices/' + deviceId, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ receivedDate: receivedDate, estimatedCompletionDate: estimatedCompletionDate })
            });
            if (!res.ok) {
                const t = await res.text();
                console.error('Error response:', t);
                throw new Error('فشل حفظ التواريخ');
            }
            const saved = await res.json();
            const bulk = this.bulkRequests.find(r => r.id === bulkRequestId);
            if (bulk && bulk.devices) {
                const dev = bulk.devices.find(d => d.id === deviceId);
                if (dev) {
                    dev.receivedDate = saved.receivedDate;
                    dev.estimatedCompletionDate = saved.estimatedCompletionDate;
                }
            }
            loading.hide();
            toast.success('تم حفظ تواريخ الجهاز');
        } catch (err) {
            loading.hide();
            console.error('Error saving device dates:', err);
            toast.error('فشل حفظ التواريخ: ' + err.message);
        }
    }

    /**
     * View bulk device details
     */
    async viewBulkDevice(bulkRequestId, deviceId) {
        try {
            const response = await fetch(`/api/bulk-requests/${bulkRequestId}`);
            if (!response.ok) throw new Error('Failed to fetch bulk request details');
            
            const bulkRequest = await response.json();
            const device = bulkRequest.devices.find(d => d.id === deviceId);
            
            if (!device) {
                toast.error('الجهاز غير موجود');
                return;
            }
            
            const content = `
                <div style="max-height: 70vh; overflow-y: auto;">
                    <div class="request-card-header">
                        <div>
                            <h3 style="font-size: 1.5rem; margin-bottom: 0.5rem;">${bulkRequest.requestNumber} - جهاز #${device.deviceNumber}</h3>
                            <span class="status-badge ${this.getStatusClass(device.status)}">${this.translateStatus(device.status)}</span>
                        </div>
                    </div>
                    <div class="request-details">
                        <div class="request-detail-item"><span class="request-detail-label">اسم العميل</span><span class="request-detail-value">${bulkRequest.customerName}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">رقم الهاتف</span><span class="request-detail-value">${bulkRequest.customerPhone}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">الجهاز</span><span class="request-detail-value">${device.laptopBrand} ${device.laptopModel || ''}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">الرقم التسلسلي</span><span class="request-detail-value" dir="ltr">${device.serialNumber || '—'}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">تاريخ الاستلام</span><span class="request-detail-value">${device.receivedDate ? Utils.formatDate(device.receivedDate) : '—'}</span></div>
                        <div class="request-detail-item"><span class="request-detail-label">المشكلة</span><span class="request-detail-value">${device.problemDescription}</span></div>
                    </div>

                    <form id="editBulkDeviceForm" style="margin-top: 1.5rem;">
                        <div class="form-group">
                            <label class="form-label">رقم الهاتف</label>
                            <input type="tel" class="form-input" name="phone" value="${bulkRequest.customerPhone || ''}" placeholder="أدخل رقم الهاتف">
                        </div>
                        <div class="form-group">
                            <label class="form-label">وصف المشكلة</label>
                            <textarea class="form-textarea" name="problemDescription" rows="3">${device.problemDescription || ''}</textarea>
                        </div>
                        <div class="form-group">
                            <label class="form-label">رد الإدارة</label>
                            <textarea class="form-textarea" name="adminReply" rows="3">${device.adminReply || ''}</textarea>
                        </div>
                        <div class="form-group">
                            <label class="form-label">تكلفة الصيانة (ج.م)</label>
                            <input type="number" class="form-input" name="cost" value="${device.cost || ''}" placeholder="أدخل تكلفة الصيانة" min="0" step="0.01">
                        </div>
                        <div class="form-group">
                            <label class="form-label">الفني المسؤول (يمكن اختيار أكثر من فني)</label>
                            <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 0.5rem; max-height: 200px; overflow-y: auto; border: 1px solid #374151; border-radius: 0.375rem; padding: 0.5rem;">
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذ ابراهيم" ${device.technician && device.technician.includes('استاذ ابراهيم') ? 'checked' : ''}> استاذ ابراهيم
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذ محمد شاهين" ${device.technician && device.technician.includes('استاذ محمد شاهين') ? 'checked' : ''}> استاذ محمد شاهين
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="علياء" ${device.technician && device.technician.includes('علياء') ? 'checked' : ''}> علياء
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="سلمي" ${device.technician && device.technician.includes('سلمي') ? 'checked' : ''}> سلمي
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذة سهير رمزي" ${device.technician && device.technician.includes('استاذة سهير رمزي') ? 'checked' : ''}> استاذة سهير رمزي
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذة ناديه" ${device.technician && device.technician.includes('استاذة ناديه') ? 'checked' : ''}> استاذة ناديه
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذة ام كلثوم" ${device.technician && device.technician.includes('استاذة ام كلثوم') ? 'checked' : ''}> استاذة ام كلثوم
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذة اسماء" ${device.technician && device.technician.includes('استاذة اسماء') ? 'checked' : ''}> استاذة اسماء
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذ خالد و عبدالله رضا" ${device.technician && device.technician.includes('استاذ خالد و عبدالله رضا') ? 'checked' : ''}> استاذ خالد و عبدالله رضا
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذ محمد علي و عم وليد" ${device.technician && device.technician.includes('استاذ محمد علي و عم وليد') ? 'checked' : ''}> استاذ محمد علي و عم وليد
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="الاستاذ عبد الدالي" ${device.technician && device.technician.includes('الاستاذ عبد الدالي') ? 'checked' : ''}> الاستاذ عبد الدالي
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="الاستاذ نادر" ${device.technician && device.technician.includes('الاستاذ نادر') ? 'checked' : ''}> الاستاذ نادر
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="الاستاذ عبدالله موسي" ${device.technician && device.technician.includes('الاستاذ عبدالله موسي') ? 'checked' : ''}> الاستاذ عبدالله موسي
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="استاذ احمد اسلام و احمد طه" ${device.technician && device.technician.includes('استاذ احمد اسلام و احمد طه') ? 'checked' : ''}> استاذ احمد اسلام و احمد طه
                                </label>
                                <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                    <input type="checkbox" name="technician" value="المهندس عبد الفتاح وادم" ${device.technician && device.technician.includes('المهندس عبد الفتاح وادم') ? 'checked' : ''}> المهندس عبد الفتاح وادم
                                </label>
                            </div>
                        </div>
                        <div class="form-group">
                            <label class="form-label">تاريخ ووقت الاستلام المتوقع</label>
                            <input type="datetime-local" class="form-input" name="estimatedCompletionDate" value="${device.estimatedCompletionDate ? new Date(device.estimatedCompletionDate).toISOString().slice(0, 16) : ''}">
                        </div>
                        <div class="form-group">
                            <label class="form-label">حالة الطلب</label>
                            <select class="form-select" name="status">
                                <option value="Received" ${device.status === 'Received' ? 'selected' : ''}>تم الاستلام</option>
                                <option value="Waiting Inspection" ${device.status === 'Waiting Inspection' ? 'selected' : ''}>بانتظار الفحص</option>
                                <option value="Under Maintenance" ${device.status === 'Under Maintenance' ? 'selected' : ''}>قيد الصيانة</option>
                                <option value="Waiting Parts" ${device.status === 'Waiting Parts' ? 'selected' : ''}>بانتظار قطع الغيار</option>
                                <option value="Ready" ${device.status === 'Ready' ? 'selected' : ''}>جاهز للتسليم</option>
                                <option value="Delivered" ${device.status === 'Delivered' ? 'selected' : ''}>تم التسليم للعميل</option>
                            </select>
                        </div>
                        <button type="submit" class="btn btn-primary"><i class="fas fa-save"></i> حفظ التغييرات</button>
                    </form>
                </div>
            `;
            
            const modalId = `view-bulk-device-${deviceId}`;
            modalManager.create(modalId, 'تفاصيل الجهاز', content);
            modalManager.open(modalId);

            setTimeout(() => {
                const form = document.getElementById('editBulkDeviceForm');
                if (!form) {
                    console.error('Form not found');
                    return;
                }
                
                form.addEventListener('submit', async (e) => {
                    e.preventDefault();
                    
                    const estimatedCompletionDateValue = form.estimatedCompletionDate.value;
                    let estimatedCompletionDate = null;
                    if (estimatedCompletionDateValue) {
                        const dateObj = new Date(estimatedCompletionDateValue);
                        if (!isNaN(dateObj.getTime())) {
                            estimatedCompletionDate = dateObj.toISOString();
                        }
                    }
                    
                    // Update device with all fields
                    const deviceUpdateData = {
                        problemDescription: form.problemDescription.value,
                        adminReply: form.adminReply.value,
                        cost: form.cost.value ? parseFloat(form.cost.value) : 0,
                        technician: Array.from(form.querySelectorAll('input[name="technician"]:checked')).map(cb => cb.value).join(' و '),
                        estimatedCompletionDate: estimatedCompletionDate,
                        status: form.status.value
                    };

                    // Update bulk request phone
                    const bulkUpdateData = {
                        customerPhone: form.phone.value
                    };

                    try {
                        // Update device with all fields
                        const deviceResponse = await fetch(`/api/bulk-requests/devices/${deviceId}`, {
                            method: 'PUT',
                            headers: {
                                'Content-Type': 'application/json'
                            },
                            body: JSON.stringify(deviceUpdateData)
                        });

                        if (!deviceResponse.ok) throw new Error('Failed to update device');

                        // Update bulk request phone
                        const bulkResponse = await fetch(`/api/bulk-requests/${bulkRequestId}`, {
                            method: 'PUT',
                            headers: {
                                'Content-Type': 'application/json'
                            },
                            body: JSON.stringify(bulkUpdateData)
                        });

                        if (!bulkResponse.ok) throw new Error('Failed to update bulk request');

                        // Update local data
                        const bulkRequestIndex = this.bulkRequests.findIndex(br => br.id === bulkRequestId);
                        if (bulkRequestIndex !== -1) {
                            this.bulkRequests[bulkRequestIndex].customerPhone = bulkUpdateData.customerPhone;
                            const deviceIndex = this.bulkRequests[bulkRequestIndex].devices.findIndex(d => d.id === deviceId);
                            if (deviceIndex !== -1) {
                                this.bulkRequests[bulkRequestIndex].devices[deviceIndex] = {
                                    ...this.bulkRequests[bulkRequestIndex].devices[deviceIndex],
                                    problemDescription: deviceUpdateData.problemDescription,
                                    adminReply: deviceUpdateData.adminReply,
                                    cost: deviceUpdateData.cost,
                                    technician: deviceUpdateData.technician,
                                    estimatedCompletionDate: deviceUpdateData.estimatedCompletionDate,
                                    status: deviceUpdateData.status
                                };
                            }
                        }

                        toast.success('تم تحديث الجهاز بنجاح');
                        modalManager.close(modalId);
                        this.renderBulkRequests();
                    } catch (error) {
                        console.error('Error updating device:', error);
                        toast.error('فشل تحديث الجهاز');
                    }
                });
            }, 100);
        } catch (error) {
            console.error('Error viewing bulk device:', error);
            toast.error('فشل في تحميل تفاصيل الجهاز');
        }
    }

    async viewBulkRequest(bulkRequestId) {
        try {
            const response = await fetch(`/api/bulk-requests/${bulkRequestId}`);
            if (!response.ok) throw new Error('Failed to fetch bulk request details');
            
            const bulkRequest = await response.json();
            
            // Get first device for display details
            const firstDevice = bulkRequest.devices && bulkRequest.devices.length > 0 ? bulkRequest.devices[0] : null;
            
            const content = `
                <div style="max-height: 70vh; overflow-y: auto;">
                    <div class="request-card-header">
                        <div>
                            <h3 style="font-size: 1.5rem; margin-bottom: 0.5rem;">${bulkRequest.requestNumber}</h3>
                            <span class="status-badge ${this.getStatusClass(bulkRequest.status)}">${this.translateStatus(bulkRequest.status)}</span>
                    </div>
                </div>
                <div class="request-details">
                    <div class="request-detail-item"><span class="request-detail-label">اسم العميل</span><span class="request-detail-value">${bulkRequest.customerName}</span></div>
                    <div class="request-detail-item">
                        <span class="request-detail-label">رقم الهاتف</span>
                        <div style="display: flex; gap: 0.5rem; align-items: center;">
                            <span class="request-detail-value" id="bulkRequestPhone_${bulkRequest.id}" style="font-weight: 600; color: #3b82f6;">${bulkRequest.customerPhone || '—'}</span>
                            <button type="button" onclick="adminManager.enableBulkRequestPhoneEdit(${bulkRequest.id})" class="btn" style="padding: 0.25rem 0.5rem; font-size: 0.75rem; white-space: nowrap; background: rgba(59, 130, 246, 0.2); border: 1px solid rgba(59, 130, 246, 0.5);">
                                <i class="fas fa-edit"></i> تعديل
                            </button>
                        </div>
                    </div>
                    <div class="request-detail-item"><span class="request-detail-label">الجهاز</span><span class="request-detail-value">${firstDevice ? `${firstDevice.laptopBrand} ${firstDevice.laptopModel || ''}` : '—'}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">الرقم التسلسلي</span><span class="request-detail-value" dir="ltr">${firstDevice ? (firstDevice.serialNumber || '—') : '—'}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">تاريخ الاستلام</span><span class="request-detail-value">${firstDevice ? (firstDevice.receivedDate ? Utils.formatDate(firstDevice.receivedDate) : '—') : '—'}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">تاريخ الاستلام المتوقع</span><span class="request-detail-value">${bulkRequest.estimatedCompletionDate ? Utils.formatDate(bulkRequest.estimatedCompletionDate) : (bulkRequest.estimated_completion_date ? Utils.formatDate(bulkRequest.estimated_completion_date) : '—')}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">تاريخ الطلب</span><span class="request-detail-value">${Utils.formatDate(bulkRequest.createdAt)}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">المشكلة</span><span class="request-detail-value">${firstDevice ? firstDevice.problemDescription : '—'}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">عدد الأجهزة</span><span class="request-detail-value">${bulkRequest.deviceCount}</span></div>
                </div>

                ${bulkRequest.devices && bulkRequest.devices.length > 1 ? `
                <div style="margin-top: 1.5rem;">
                    <h4 style="margin-bottom: 1rem; color: #94a3b8;">جميع الأجهزة</h4>
                    <div style="overflow-x: auto;">
                        <table class="table">
                            <thead>
                                <tr>
                                    <th>#</th>
                                    <th>الماركة</th>
                                    <th>الموديل</th>
                                    <th>الرقم التسلسلي</th>
                                    <th>تاريخ الاستلام</th>
                                    <th>الأولوية</th>
                                    <th>المشكلة</th>
                                    <th>الحالة</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${bulkRequest.devices.map((device, index) => `
                                    <tr>
                                        <td style="font-weight: 600;">${device.deviceNumber}</td>
                                        <td>${device.laptopBrand}</td>
                                        <td>${device.laptopModel}</td>
                                        <td dir="ltr" style="color: #94a3b8;">${device.serialNumber || '—'}</td>
                                        <td>${device.receivedDate ? Utils.formatDate(device.receivedDate) : '—'}</td>
                                        <td><span class="priority-badge ${this.getPriorityClass(device.priority)}">${this.translatePriority(device.priority)}</span></td>
                                        <td style="max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${device.problemDescription}</td>
                                        <td><span class="status-badge ${this.getStatusClass(device.status)}">${this.translateStatus(device.status)}</span></td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
                ` : ''}

                <div style="margin-top: 1.5rem;">
                    <button type="button" onclick="adminManager.showAddDeviceModal(${bulkRequest.id})" class="btn btn-primary" style="width: 100%; display: flex; align-items: center; justify-content: center; gap: 0.5rem;">
                        <i class="fas fa-plus"></i> إضافة لابتوب جديد
                    </button>
                </div>

                <form id="editBulkRequestForm" style="margin-top: 1.5rem;">
                    <div class="form-group">
                        <label class="form-label">رقم الطلب</label>
                        <input type="text" class="form-input" name="requestNumber" value="${bulkRequest.requestNumber || ''}" readonly style="background: rgba(59, 130, 246, 0.1);">
                    </div>
                    <div class="form-group">
                        <label class="form-label">رقم الهاتف</label>
                        <input type="tel" class="form-input" name="customerPhone" value="${bulkRequest.customerPhone || ''}" placeholder="أدخل رقم الهاتف">
                    </div>
                    <div class="form-group">
                        <label class="form-label">رد الإدارة</label>
                        <textarea class="form-textarea" name="adminReply" rows="3">${bulkRequest.adminReply || ''}</textarea>
                    </div>
                    <div class="form-group">
                        <label class="form-label">تكلفة الصيانة (ج.م)</label>
                        <input type="number" class="form-input" name="cost" value="${bulkRequest.cost || ''}" placeholder="أدخل تكلفة الصيانة" min="0" step="0.01">
                    </div>
                    <div class="form-group">
                        <label class="form-label">الفني المسؤول (يمكن اختيار أكثر من فني)</label>
                        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 0.5rem; max-height: 200px; overflow-y: auto; border: 1px solid #374151; border-radius: 0.375rem; padding: 0.5rem;">
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذ ابراهيم" ${bulkRequest.technician && bulkRequest.technician.includes('استاذ ابراهيم') ? 'checked' : ''}> استاذ ابراهيم
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذ محمد شاهين" ${bulkRequest.technician && bulkRequest.technician.includes('استاذ محمد شاهين') ? 'checked' : ''}> استاذ محمد شاهين
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="علياء" ${bulkRequest.technician && bulkRequest.technician.includes('علياء') ? 'checked' : ''}> علياء
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="سلمي" ${bulkRequest.technician && bulkRequest.technician.includes('سلمي') ? 'checked' : ''}> سلمي
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذة سهير رمزي" ${bulkRequest.technician && bulkRequest.technician.includes('استاذة سهير رمزي') ? 'checked' : ''}> استاذة سهير رمزي
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذة ناديه" ${bulkRequest.technician && bulkRequest.technician.includes('استاذة ناديه') ? 'checked' : ''}> استاذة ناديه
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذة ام كلثوم" ${bulkRequest.technician && bulkRequest.technician.includes('استاذة ام كلثوم') ? 'checked' : ''}> استاذة ام كلثوم
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذة اسماء" ${bulkRequest.technician && bulkRequest.technician.includes('استاذة اسماء') ? 'checked' : ''}> استاذة اسماء
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذ خالد و عبدالله رضا" ${bulkRequest.technician && bulkRequest.technician.includes('استاذ خالد و عبدالله رضا') ? 'checked' : ''}> استاذ خالد و عبدالله رضا
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذ محمد علي و عم وليد" ${bulkRequest.technician && bulkRequest.technician.includes('استاذ محمد علي و عم وليد') ? 'checked' : ''}> استاذ محمد علي و عم وليد
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="الاستاذ عبد الدالي" ${bulkRequest.technician && bulkRequest.technician.includes('الاستاذ عبد الدالي') ? 'checked' : ''}> الاستاذ عبد الدالي
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="الاستاذ نادر" ${bulkRequest.technician && bulkRequest.technician.includes('الاستاذ نادر') ? 'checked' : ''}> الاستاذ نادر
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="الاستاذ عبدالله موسي" ${bulkRequest.technician && bulkRequest.technician.includes('الاستاذ عبدالله موسي') ? 'checked' : ''}> الاستاذ عبدالله موسي
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذ احمد اسلام و احمد طه" ${bulkRequest.technician && bulkRequest.technician.includes('استاذ احمد اسلام و احمد طه') ? 'checked' : ''}> استاذ احمد اسلام و احمد طه
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="المهندس عبد الفتاح وادم" ${bulkRequest.technician && bulkRequest.technician.includes('المهندس عبد الفتاح وادم') ? 'checked' : ''}> المهندس عبد الفتاح وادم
                            </label>
                        </div>
                    </div>
                    <div class="form-group">
                        <label class="form-label">تاريخ ووقت الاستلام المتوقع</label>
                        <input type="datetime-local" class="form-input" name="estimatedCompletionDate" value="${bulkRequest.estimatedCompletionDate ? new Date(bulkRequest.estimatedCompletionDate).toISOString().slice(0, 16) : (bulkRequest.estimated_completion_date ? new Date(bulkRequest.estimated_completion_date).toISOString().slice(0, 16) : '')}">
                    </div>
                    <div class="form-group">
                        <label class="form-label">تحديث الحالة</label>
                        <select class="form-select" name="status">
                            <option value="Received" ${bulkRequest.status === 'Received' ? 'selected' : ''}>تم الاستلام</option>
                            <option value="Waiting Inspection" ${bulkRequest.status === 'Waiting Inspection' ? 'selected' : ''}>بانتظار الفحص</option>
                            <option value="Under Maintenance" ${bulkRequest.status === 'Under Maintenance' ? 'selected' : ''}>قيد الصيانة</option>
                            <option value="Waiting Parts" ${bulkRequest.status === 'Waiting Parts' ? 'selected' : ''}>بانتظار قطع الغيار</option>
                            <option value="Ready" ${bulkRequest.status === 'Ready' ? 'selected' : ''}>جاهز للتسليم</option>
                            <option value="Delivered" ${bulkRequest.status === 'Delivered' ? 'selected' : ''}>تم التسليم للعميل</option>
                        </select>
                    </div>
                    <button type="submit" class="btn btn-primary"><i class="fas fa-save"></i> حفظ التغييرات</button>
                </form>
            </div>
        `;

        const modalId = `view-bulk-request-${bulkRequestId}`;
        modalManager.safeDestroy(modalId);
        modalManager.create(modalId, 'تفاصيل طلب الجملة', content);

        const form = document.getElementById('editBulkRequestForm');
        if (form) {
            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                e.stopPropagation();

                const estimatedCompletionDateValue = form.estimatedCompletionDate.value;
                let estimatedCompletionDate = null;
                if (estimatedCompletionDateValue) {
                    const dateObj = new Date(estimatedCompletionDateValue);
                    if (!isNaN(dateObj.getTime())) {
                        estimatedCompletionDate = dateObj.toISOString();
                    }
                }

                const updateData = {
                    customerPhone: form.customerPhone.value,
                    adminReply: form.adminReply.value,
                    cost: form.cost.value ? parseFloat(form.cost.value) : 0,
                    technician: Array.from(form.querySelectorAll('input[name="technician"]:checked')).map(cb => cb.value).join(' و '),
                    estimatedCompletionDate: estimatedCompletionDate,
                    status: form.status.value
                };

                try {
                    const response = await fetch(`/api/bulk-requests/${bulkRequestId}`, {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify(updateData)
                    });

                    if (!response.ok) throw new Error('Failed to update bulk request');

                    toast.success('تم تحديث الطلب بنجاح');
                    modalManager.close(modalId);
                    await this.loadData();
                    this.renderBulkRequests();
                } catch (error) {
                    console.error('Error updating bulk request:', error);
                    toast.error('فشل تحديث الطلب');
                }
            });
        }

        modalManager.open(modalId);
        } catch (error) {
            console.error('Error viewing bulk request:', error);
            toast.error('فشل في تحميل تفاصيل طلب الجملة');
        }
    }

    async deleteBulkRequest(bulkRequestId) {
        if (!confirm('هل أنت متأكد من حذف طلب الجملة؟ سيتم نقله إلى سلة المحذوفات ويمكن استعادته.')) {
            return;
        }

        try {
            const response = await fetch(`/api/bulk-requests/${bulkRequestId}/soft-delete`, {
                method: 'PUT'
            });

            if (response.ok) {
                toast.success('تم نقل طلب الجملة إلى سلة المحذوفات');
                await this.loadData();
                this.renderBulkRequests();
            } else {
                throw new Error('Failed to soft delete bulk request');
            }
        } catch (error) {
            console.error('Error soft deleting bulk request:', error);
            toast.error('فشل في حذف طلب الجملة');
        }
    }

    async deleteRequest(requestId) {
        if (!confirm('هل أنت متأكد من حذف هذا الطلب؟ سيتم نقله إلى سلة المحذوفات ويمكن استعادته.')) {
            return;
        }

        try {
            const response = await fetch(`/api/requests/${requestId}/soft-delete`, {
                method: 'PUT'
            });

            if (response.ok) {
                toast.success('تم نقل الطلب إلى سلة المحذوفات');
                await this.loadData();
                this.renderRequests();
            } else {
                throw new Error('Failed to soft delete request');
            }
        } catch (error) {
            console.error('Error soft deleting request:', error);
            toast.error('فشل في حذف الطلب');
        }
    }

    async convertRequestToBulk(requestId) {
        if (!confirm('هل أنت متأكد من تحويل هذا الطلب إلى طلب جملة؟ سيتم نقله من قسم الطلبات العادية إلى قسم طلبات الجملة.')) {
            return;
        }

        try {
            loading.show('جاري تحويل الطلب...');
            const response = await fetch(`/api/requests/${requestId}/convert-to-bulk`, {
                method: 'POST'
            });

            if (response.ok) {
                const result = await response.json();
                toast.success('تم تحويل الطلب إلى طلب جملة بنجاح');
                await this.loadData();
                this.renderRequests();
            } else {
                throw new Error('Failed to convert request');
            }
        } catch (error) {
            console.error('Error converting request to bulk:', error);
            toast.error('فشل في تحويل الطلب');
        } finally {
            loading.hide();
        }
    }

    async convertRequestToCompany(requestId) {
        if (!confirm('هل أنت متأكد من تحويل هذا الطلب إلى طلب موظفي شركة؟ سيتم نقله من قسم الطلبات العادية إلى قسم طلبات موظفي الشركة.')) {
            return;
        }

        try {
            loading.show('جاري تحويل الطلب...');
            const response = await fetch(`/api/requests/${requestId}/convert-to-company`, {
                method: 'POST'
            });

            if (response.ok) {
                const result = await response.json();
                toast.success('تم تحويل الطلب إلى طلب موظفي شركة بنجاح');
                await this.loadData();
                this.renderRequests();
            } else {
                throw new Error('Failed to convert request');
            }
        } catch (error) {
            console.error('Error converting request to company:', error);
            toast.error('فشل في تحويل الطلب');
        } finally {
            loading.hide();
        }
    }



    /**
     * Render requests table
     */
    renderRequests() {
        const container = document.getElementById('requestsContainer');
        if (!container) return;

        const filteredRequests = this.filterRequests();
        const { data, pages } = this.paginate(filteredRequests);

        if (data.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-inbox"></i>
                    <h3>No Requests Found</h3>
                    <p>There are no maintenance requests to display.</p>
                </div>
            `;
            return;
        }

        container.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
                <h3 style="margin: 0;">الطلبات (${filteredRequests.length})</h3>
                <div style="display: flex; gap: 0.5rem;">
                    <button class="btn btn-success" onclick="adminManager.exportRequestsToExcel()" style="padding: 0.5rem 1rem;">
                        <i class="fas fa-file-excel"></i> تصدير Excel
                    </button>
                    <button class="btn btn-danger" onclick="adminManager.deleteAllRequests()" style="padding: 0.5rem 1rem;">
                        <i class="fas fa-trash"></i> حذف الكل
                    </button>
                </div>
            </div>
            <div class="table-container" style="overflow-x: auto;">
                <table class="table" style="min-width: 1000px;">
                    <thead>
                        <tr>
                            <th class="table-hide-mobile">Request #</th>
                            <th>Customer</th>
                            <th class="table-hide-mobile">Phone</th>
                            <th>من سجل البيانات</th>
                            <th>Device</th>
                            <th>Status</th>
                            <th class="table-hide-mobile">Priority</th>
                            <th class="table-hide-mobile">Cost</th>
                            <th>Technician</th>
                            <th class="table-hide-mobile">Received</th>
                            <th>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${data.map(request => `
                            <tr>
                                <td class="table-hide-mobile"><strong>${request.requestNumber}</strong></td>
                                <td>${request.fullName}</td>
                                <td class="table-hide-mobile" dir="ltr">${request.phone}</td>
                                <td style="font-weight: 600; color: #10b981;">${request.recordedBy || request.recorded_by || '—'}</td>
                                <td>
                                    <div>${request.laptopBrand} ${request.laptopModel || ''}</div>
                                    ${request.serialNumber && request.serialNumber !== 'N/A' ? `<div style="font-size: 0.875rem; color: #94a3b8;" dir="ltr">SN: ${request.serialNumber}</div>` : ''}
                                </td>
                                <td>
                                    <select class="form-select" style="padding: 0.25rem; font-size: 0.8rem; background: rgba(255, 255, 255, 0.9); backdrop-filter: blur(10px); border: 1px solid rgba(0, 0, 0, 0.1);" onchange="adminManager.updateRequestStatus(${request.id}, this.value)">
                                        <option value="Received" ${request.status === 'Received' ? 'selected' : ''} style="background-color: rgba(59, 130, 246, 0.9); color: white;">تم الاستلام</option>
                                        <option value="Waiting Inspection" ${request.status === 'Waiting Inspection' ? 'selected' : ''} style="background-color: rgba(245, 158, 11, 0.9); color: white;">بانتظار الفحص</option>
                                        <option value="Under Maintenance" ${request.status === 'Under Maintenance' ? 'selected' : ''} style="background-color: rgba(139, 92, 246, 0.9); color: white;">قيد الصيانة</option>
                                        <option value="Waiting Parts" ${request.status === 'Waiting Parts' ? 'selected' : ''} style="background-color: rgba(239, 68, 68, 0.9); color: white;">بانتظار قطع الغيار</option>
                                        <option value="Ready" ${request.status === 'Ready' ? 'selected' : ''} style="background-color: rgba(16, 185, 129, 0.9); color: white;">جاهز للتسليم</option>
                                        <option value="Delivered" ${request.status === 'Delivered' ? 'selected' : ''} style="background-color: rgba(107, 114, 128, 0.9); color: white;">تم التسليم للعميل</option>
                                    </select>
                                </td>
                                <td class="table-hide-mobile">${this.translatePriority(request.priority)}</td>
                                <td class="table-hide-mobile">${request.cost > 0 ? Utils.formatCurrency(request.cost) : '—'}</td>
                                <td>${request.technician || '—'}</td>
                                <td class="table-hide-mobile">${request.receivedDate || '—'}</td>
                                <td>
                                    <button class="btn btn-primary" style="padding: 0.375rem 0.75rem; font-size: 0.875rem;"
                                            onclick="adminManager.viewRequest(${request.id})">
                                        <i class="fas fa-eye"></i>
                                    </button>
                                    <button class="btn btn-secondary" style="padding: 0.375rem 0.75rem; font-size: 0.875rem; margin-right: 0.5rem;"
                                            onclick="adminManager.quickEditRequest(${request.id})" title="تعديل سريع">
                                        <i class="fas fa-edit"></i>
                                    </button>
                                    <button class="btn btn-secondary" style="padding: 0.375rem 0.75rem; font-size: 0.875rem; margin-right: 0.5rem;"
                                            onclick="adminManager.convertRequestToBulk(${request.id})" title="تحويل لطلب جملة">
                                        <i class="fas fa-boxes"></i>
                                    </button>
                                    <button class="btn btn-secondary" style="padding: 0.375rem 0.75rem; font-size: 0.875rem; margin-right: 0.5rem;"
                                            onclick="adminManager.convertRequestToCompany(${request.id})" title="تحويل لطلب موظفي شركة">
                                        <i class="fas fa-building"></i>
                                    </button>
                                    <button class="btn btn-danger" style="padding: 0.375rem 0.75rem; font-size: 0.875rem; margin-right: 0.5rem;"
                                            onclick="adminManager.deleteRequest(${request.id})">
                                        <i class="fas fa-trash"></i>
                                    </button>
                                </td>
                            </tr>`).join('')}
                    </tbody>
                </table>
            </div>
            <div id="requestsPagination"></div>
        `;

        this.renderPagination('requestsPagination', pages);
    }

    /**
     * Filter requests with advanced search
     */
    filterRequests() {
        let filtered = [...this.requests];
        const searchTerm = document.getElementById('requestSearch')?.value?.toLowerCase() || '';
        const statusFilter = document.getElementById('statusFilter')?.value || 'All';
        const brandFilter = document.getElementById('brandFilter')?.value || 'All';
        const priorityFilter = document.getElementById('priorityFilter')?.value || 'All';
        const dateFrom = document.getElementById('dateFrom')?.value || '';
        const dateTo = document.getElementById('dateTo')?.value || '';

        // Exclude Hikvision requests from normal requests section
        filtered = filtered.filter(r => 
            (r.requestType !== 'hikvision' && r.request_type !== 'hikvision')
        );

        if (searchTerm) {
            // reset special filter on manual search
            this._specialFilter = null;
            filtered = filtered.filter(r =>
                r.requestNumber.toLowerCase().includes(searchTerm) ||
                r.fullName.toLowerCase().includes(searchTerm) ||
                r.phone.includes(searchTerm) ||
                (r.recordedBy && r.recordedBy.toLowerCase().includes(searchTerm)) ||
                (r.recorded_by && r.recorded_by.toLowerCase().includes(searchTerm)) ||
                (r.laptopBrand && r.laptopBrand.toLowerCase().includes(searchTerm)) ||
                (r.laptopModel && r.laptopModel.toLowerCase().includes(searchTerm)) ||
                (r.serialNumber && r.serialNumber.toLowerCase().includes(searchTerm)) ||
                (r.problemDescription && r.problemDescription.toLowerCase().includes(searchTerm))
            );
        }

        const activeFilter = this._specialFilter || statusFilter;

        if (activeFilter === 'maintenance') {
            const maintenanceStatuses = ['Under Maintenance', 'Waiting Inspection', 'Waiting Parts'];
            filtered = filtered.filter(r => maintenanceStatuses.includes(r.status));
        } else if (activeFilter === 'received') {
            filtered = filtered.filter(r => r.status === 'Received');
        } else if (activeFilter === 'today') {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const todayEnd = new Date();
            todayEnd.setHours(23, 59, 59, 999);
            
            filtered = filtered.filter(r => {
                const requestDate = new Date(r.createdAt);
                requestDate.setHours(0, 0, 0, 0);
                return requestDate.getTime() >= today.getTime() && requestDate.getTime() <= todayEnd.getTime();
            });
            
            console.log(`📅 Today filter applied: ${filtered.length} requests found for today ${today.toISOString().slice(0, 10)}`);
        } else if (activeFilter === 'yesterday') {
            const yesterday = new Date();
            yesterday.setDate(yesterday.getDate() - 1);
            yesterday.setHours(0, 0, 0, 0);
            filtered = filtered.filter(r => {
                const requestDate = new Date(r.createdAt);
                requestDate.setHours(0, 0, 0, 0);
                return requestDate.getTime() === yesterday.getTime();
            });
        } else if (activeFilter === 'week') {
            const weekAgo = new Date();
            weekAgo.setDate(weekAgo.getDate() - 7);
            weekAgo.setHours(0, 0, 0, 0);
            filtered = filtered.filter(r => new Date(r.createdAt) >= weekAgo);
        } else if (activeFilter === 'month') {
            const monthAgo = new Date();
            monthAgo.setMonth(monthAgo.getMonth() - 1);
            monthAgo.setHours(0, 0, 0, 0);
            filtered = filtered.filter(r => new Date(r.createdAt) >= monthAgo);
        } else if (activeFilter === 'open') {
            filtered = filtered.filter(r => r.status !== 'Delivered');
        } else if (activeFilter === 'completed') {
            filtered = filtered.filter(r => r.status === 'Delivered');
        } else if (activeFilter !== 'All') {
            filtered = filtered.filter(r => r.status === activeFilter);
        }

        // Brand filter
        if (brandFilter !== 'All') {
            filtered = filtered.filter(r => r.laptopBrand === brandFilter);
        }

        // Priority filter
        if (priorityFilter !== 'All') {
            filtered = filtered.filter(r => r.priority === priorityFilter);
        }

        // Date range filter
        if (dateFrom) {
            const fromDate = new Date(dateFrom);
            fromDate.setHours(0, 0, 0, 0);
            filtered = filtered.filter(r => new Date(r.createdAt) >= fromDate);
        }
        if (dateTo) {
            const toDate = new Date(dateTo);
            toDate.setHours(23, 59, 59, 999);
            filtered = filtered.filter(r => new Date(r.createdAt) <= toDate);
        }

        return filtered;
    }

    /**
     * Clear all filters
     */
    clearFilters() {
        document.getElementById('requestSearch').value = '';
        document.getElementById('statusFilter').value = 'All';
        document.getElementById('brandFilter').value = 'All';
        document.getElementById('priorityFilter').value = 'All';
        document.getElementById('dateFrom').value = '';
        document.getElementById('dateTo').value = '';
        this._specialFilter = null; // Clear special filter
        this.currentPage = 1;
        this.renderRequests();
    }

    paginate(data) {
        const start = (this.currentPage - 1) * this.itemsPerPage;
        const end = start + this.itemsPerPage;
        return { data: data.slice(start, end), pages: Math.ceil(data.length / this.itemsPerPage) };
    }

    renderPagination(containerId, totalPages) {
        const container = document.getElementById(containerId);
        if (!container || totalPages <= 1) {
            if (container) container.innerHTML = '';
            return;
        }
        let html = '<div class="pagination">';
        html += `<button ${this.currentPage === 1 ? 'disabled' : ''} onclick="adminManager.goToPage(${this.currentPage - 1})"><i class="fas fa-chevron-left"></i></button>`;
        const startPage = Math.max(1, this.currentPage - 2);
        const endPage = Math.min(totalPages, this.currentPage + 2);
        for (let i = startPage; i <= endPage; i++) {
            html += `<button class="${i === this.currentPage ? 'active' : ''}" onclick="adminManager.goToPage(${i})">${i}</button>`;
        }
        html += `<button ${this.currentPage === totalPages ? 'disabled' : ''} onclick="adminManager.goToPage(${this.currentPage + 1})"><i class="fas fa-chevron-right"></i></button>`;
        html += '</div>';
        container.innerHTML = html;
    }

    goToPage(page) {
        this.currentPage = page;
        // Render the appropriate section based on current section
        switch (this.currentSection) {
            case 'requests':
                this.renderRequests();
                break;
            case 'bulk-requests':
                this.renderBulkRequests();
                break;
            case 'company-requests':
                this.renderCompanyRequests();
                break;
            case 'critical-orders':
                this.renderCriticalOrders();
                break;
            case 'users':
                this.renderUsers();
                break;
            case 'products':
                this.renderProductsManagement();
                break;
            case 'trash':
                this.renderTrash();
                break;
            default:
                this.renderRequests();
        }
    }

    /**
     * Navigate from stat card to relevant section with optional filter
     */
    openStatFilter(section, filter) {
        this.currentPage = 1;
        this.switchSection(section);

        if (section === 'requests') {
            // Wait for DOM to render then set the filter
            setTimeout(() => {
                const statusFilter = document.getElementById('statusFilter');
                if (statusFilter) {
                    // Handle 'today' filter by setting date range
                    if (filter === 'today') {
                        const today = new Date().toISOString().slice(0, 10);
                        document.getElementById('dateFrom').value = today;
                        document.getElementById('dateTo').value = today;
                        statusFilter.value = 'All';
                        this._specialFilter = null;
                    } else if (filter === 'open' || filter === 'completed' || filter === 'maintenance' || filter === 'received') {
                        statusFilter.value = 'All'; // will be handled by filterRequests
                        this._specialFilter = filter;
                    } else if (filter === 'waiting') {
                        statusFilter.value = 'Waiting Inspection';
                        this._specialFilter = null;
                    } else if (filter === 'waiting_parts') {
                        statusFilter.value = 'Waiting Parts';
                        this._specialFilter = null;
                    } else if (filter === 'ready') {
                        statusFilter.value = 'Ready';
                        this._specialFilter = null;
                    } else if (filter === 'delivered') {
                        statusFilter.value = 'Delivered';
                        this._specialFilter = null;
                    } else {
                        statusFilter.value = filter;
                        this._specialFilter = null;
                    }
                    this.renderRequests();
                }
            }, 50);
        } else if (section === 'company-requests') {
            setTimeout(() => {
                const statusFilter = document.getElementById('companyStatusFilter');
                if (statusFilter) {
                    if (filter === 'maintenance' || filter === 'received') {
                        statusFilter.value = ''; // will be handled by filterCompanyRequests
                        this._companySpecialFilter = filter;
                    } else {
                        statusFilter.value = filter;
                        this._companySpecialFilter = null;
                    }
                    this.renderCompanyRequests();
                }
            }, 50);
        } else if (section === 'bulk-requests') {
            setTimeout(() => {
                const statusFilter = document.getElementById('bulkStatusFilter');
                if (statusFilter) {
                    if (filter === 'maintenance' || filter === 'received') {
                        statusFilter.value = ''; // will be handled by filterBulkRequests
                        this._bulkSpecialFilter = filter;
                    } else {
                        statusFilter.value = filter;
                        this._bulkSpecialFilter = null;
                    }
                    this.renderBulkRequests();
                }
            }, 50);
        }
    }

    /**
     * Set today's filter for a specific section
     */
    setTodayFilter(section) {
        this.currentPage = 1;

        if (section === 'requests') {
            const statusFilter = document.getElementById('statusFilter');
            if (statusFilter) {
                statusFilter.value = 'today';
                this._specialFilter = null;
                this.renderRequests();
            }
        } else if (section === 'bulk') {
            const statusFilter = document.getElementById('bulkStatusFilter');
            if (statusFilter) {
                statusFilter.value = 'today';
                this._bulkSpecialFilter = null;
                this.renderBulkRequests();
            }
        } else if (section === 'company') {
            const statusFilter = document.getElementById('companyStatusFilter');
            if (statusFilter) {
                statusFilter.value = 'today';
                this._companySpecialFilter = null;
                this.renderCompanyRequests();
            }
        }
    }

    /**
     * Perform global search across all request types with enhanced capabilities
     * Supports multiple search terms separated by commas or semicolons
     * Uses optimized server-side search API
     */
    async performGlobalSearch() {
        const searchInput = document.getElementById('globalSearchInput').value.trim();
        const todayOnly = document.getElementById('todayOnlyFilter')?.checked || false;
        
        if (!searchInput) {
            toast.warning('الرجاء إدخال كلمة البحث');
            return;
        }

        // Parse multiple search terms (support Arabic comma, English comma, and semicolon)
        const searchTerms = searchInput
            .split(/[،;,]/) // Split by Arabic comma, English comma, or semicolon
            .map(term => term.toLowerCase().trim())
            .filter(term => term.length > 0);

        if (searchTerms.length === 0) {
            toast.warning('الرجاء إدخال كلمة بحث صحيحة');
            return;
        }

        console.log('🔍 Multi-term search:', searchTerms, 'Today only:', todayOnly);

        try {
            // Search for each term and combine results
            const allResults = [];
            const searchTermInfo = [];

            for (const searchTerm of searchTerms) {
                // Use the optimized search API endpoint
                const response = await fetch(`/api/search?q=${encodeURIComponent(searchTerm)}`);
                
                if (!response.ok) {
                    throw new Error('Search API request failed');
                }

                const apiResults = await response.json();
                
                // Helper function to check if date is today
                const isToday = (dateString) => {
                    if (!dateString) return false;
                    const date = new Date(dateString);
                    const today = new Date();
                    return date.toDateString() === today.toDateString();
                };

                // Convert API results to the format expected by display function
                // Add search term to track which term matched this result
                apiResults.requests.forEach(req => {
                    // Exclude Hikvision requests from global search
                    if (req.requestType === 'hikvision' || req.request_type === 'hikvision') {
                        return;
                    }
                    
                    const isRequestToday = isToday(req.createdAt);
                    if (!todayOnly || isRequestToday) {
                        allResults.push({
                            type: 'normal',
                            id: req.id,
                            requestNumber: req.requestNumber,
                            fullName: req.fullName,
                            phone: req.phone,
                            email: req.email || '',
                            laptopBrand: req.laptopBrand,
                            laptopModel: req.laptopModel,
                            serialNumber: req.serialNumber,
                            status: req.status,
                            priority: req.priority,
                            createdAt: req.createdAt,
                            cost: req.cost,
                            estimatedCompletionDate: req.estimatedCompletionDate || null,
                            receivedDate: req.receivedDate || null,
                            matchedTerm: searchTerm,
                            isToday: isRequestToday
                        });
                    }
                });

                apiResults.bulkRequests.forEach(req => {
                    const devices = req.devices || [];
                    const isRequestToday = isToday(req.createdAt);
                    if (!todayOnly || isRequestToday) {
                        const hasMatchingDevice = devices.some(d =>
                            d.serialNumber?.toLowerCase().includes(searchTerm) ||
                            d.laptopBrand?.toLowerCase().includes(searchTerm) ||
                            d.laptopModel?.toLowerCase().includes(searchTerm)
                        );

                        allResults.push({
                            type: 'bulk',
                            id: req.id,
                            requestNumber: req.requestNumber,
                            fullName: req.customerName,
                            phone: req.customerPhone,
                            email: req.customerEmail || '',
                            laptopBrand: `طلب جملة (${req.deviceCount || devices.length || 0} لابتوب)`,
                            laptopModel: devices.find(d =>
                                d.serialNumber?.toLowerCase().includes(searchTerm) ||
                                d.laptopBrand?.toLowerCase().includes(searchTerm) ||
                                d.laptopModel?.toLowerCase().includes(searchTerm)
                            )?.laptopModel || '',
                            serialNumber: devices.find(d => d.serialNumber?.toLowerCase().includes(searchTerm))?.serialNumber || '',
                            status: req.status,
                            priority: req.priority,
                            createdAt: req.createdAt,
                            cost: req.totalCost || 0,
                            estimatedCompletionDate: req.estimatedCompletionDate || null,
                            receivedDate: req.receivedDate || null,
                            matchedTerm: searchTerm,
                            isToday: isRequestToday
                        });
                    }
                });

                apiResults.companyRequests.forEach(req => {
                    const isRequestToday = isToday(req.createdAt);
                    if (!todayOnly || isRequestToday) {
                        allResults.push({
                            type: 'company',
                            id: req.id,
                            requestNumber: req.requestNumber,
                            fullName: req.fullName,
                            phone: req.phone,
                            email: '',
                            laptopBrand: req.laptopBrand,
                            laptopModel: req.laptopModel,
                            serialNumber: req.serialNumber,
                            status: req.status,
                            priority: req.priority,
                            createdAt: req.createdAt,
                            cost: req.cost,
                            estimatedCompletionDate: req.estimatedCompletionDate || null,
                            receivedDate: req.receivedDate || null,
                            matchedTerm: searchTerm,
                            isToday: isRequestToday
                        });
                    }
                });

                searchTermInfo.push({
                    term: searchTerm,
                    count: apiResults.requests.length + apiResults.bulkRequests.length + apiResults.companyRequests.length
                });
            }

            // Remove duplicates based on request number and type
            const uniqueResults = [];
            const seen = new Set();
            
            allResults.forEach(result => {
                const key = `${result.type}-${result.requestNumber}`;
                if (!seen.has(key)) {
                    seen.add(key);
                    uniqueResults.push(result);
                }
            });

            this.currentSearchResults = uniqueResults;
            this.currentSearchTermInfo = searchTermInfo;
            this.displayGlobalSearchResults(uniqueResults, searchTermInfo, todayOnly);
            
        } catch (error) {
            console.error('Error using search API, falling back to client-side search:', error);
            
            // Fallback to client-side search if API fails
            const allResults = [];
            const searchTermInfo = [];

            // Helper function to check if date is today
            const isToday = (dateString) => {
                if (!dateString) return false;
                const date = new Date(dateString);
                const today = new Date();
                return date.toDateString() === today.toDateString();
            };

            for (const searchTerm of searchTerms) {
                const results = [];

                // Search in normal requests - enhanced with more fields
                this.requests.forEach(req => {
                    const isRequestToday = isToday(req.createdAt);
                    if (!todayOnly || isRequestToday) {
                        if (
                            (req.requestNumber && req.requestNumber.toLowerCase().includes(searchTerm)) ||
                            (req.fullName && req.fullName.toLowerCase().includes(searchTerm)) ||
                            (req.phone && req.phone.includes(searchTerm)) ||
                            (req.email && req.email.toLowerCase().includes(searchTerm)) ||
                            (req.serialNumber && req.serialNumber.toLowerCase().includes(searchTerm)) ||
                            (req.laptopBrand && req.laptopBrand.toLowerCase().includes(searchTerm)) ||
                            (req.laptopModel && req.laptopModel.toLowerCase().includes(searchTerm)) ||
                            (req.status && req.status.toLowerCase().includes(searchTerm)) ||
                            (req.priority && req.priority.toLowerCase().includes(searchTerm))
                        ) {
                            results.push({
                                type: 'normal',
                                requestNumber: req.requestNumber,
                                fullName: req.fullName,
                                phone: req.phone,
                                email: req.email || '',
                                laptopBrand: req.laptopBrand,
                                laptopModel: req.laptopModel,
                                serialNumber: req.serialNumber,
                                status: req.status,
                                priority: req.priority,
                                createdAt: req.createdAt,
                                cost: req.cost,
                                matchedTerm: searchTerm,
                                isToday: isRequestToday
                            });
                        }
                    }
                });

                // Search in bulk requests - enhanced with device-level search
                this.bulkRequests.forEach(req => {
                    const isRequestToday = isToday(req.createdAt);
                    if (!todayOnly || isRequestToday) {
                        const devices = req.devices || [];
                        const hasMatchingDevice = devices.some(d =>
                            (d.serialNumber && d.serialNumber.toLowerCase().includes(searchTerm)) ||
                            (d.laptopBrand && d.laptopBrand.toLowerCase().includes(searchTerm)) ||
                            (d.laptopModel && d.laptopModel.toLowerCase().includes(searchTerm))
                        );

                        if (
                            (req.requestNumber && req.requestNumber.toLowerCase().includes(searchTerm)) ||
                            (req.customerName && req.customerName.toLowerCase().includes(searchTerm)) ||
                            (req.customerPhone && req.customerPhone.includes(searchTerm)) ||
                            (req.customerEmail && req.customerEmail.toLowerCase().includes(searchTerm)) ||
                            hasMatchingDevice ||
                            (req.status && req.status.toLowerCase().includes(searchTerm)) ||
                            (req.priority && req.priority.toLowerCase().includes(searchTerm))
                        ) {
                            results.push({
                                type: 'bulk',
                                requestNumber: req.requestNumber,
                                fullName: req.customerName,
                                phone: req.customerPhone,
                                email: req.customerEmail || '',
                                laptopBrand: `طلب جملة (${req.devices?.length || 0} لابتوب)`,
                                laptopModel: devices.find(d => 
                                    d.serialNumber?.toLowerCase().includes(searchTerm) ||
                                    d.laptopBrand?.toLowerCase().includes(searchTerm) ||
                                    d.laptopModel?.toLowerCase().includes(searchTerm)
                                )?.laptopModel || '',
                                serialNumber: devices.find(d => d.serialNumber?.toLowerCase().includes(searchTerm))?.serialNumber || '',
                                status: req.status,
                                priority: req.priority,
                                createdAt: req.createdAt,
                                cost: req.totalCost || 0,
                                matchedTerm: searchTerm,
                                isToday: isRequestToday
                            });
                        }
                    }
                });

                // Search in company requests - enhanced with more fields
                this.companyRequests.forEach(req => {
                    const isRequestToday = isToday(req.createdAt);
                    if (!todayOnly || isRequestToday) {
                        if (
                            (req.requestNumber && req.requestNumber.toLowerCase().includes(searchTerm)) ||
                            (req.fullName && req.fullName.toLowerCase().includes(searchTerm)) ||
                            (req.phone && req.phone.includes(searchTerm)) ||
                            (req.serialNumber && req.serialNumber.toLowerCase().includes(searchTerm)) ||
                            (req.laptopBrand && req.laptopBrand.toLowerCase().includes(searchTerm)) ||
                            (req.laptopModel && req.laptopModel.toLowerCase().includes(searchTerm)) ||
                            (req.status && req.status.toLowerCase().includes(searchTerm)) ||
                            (req.priority && req.priority.toLowerCase().includes(searchTerm))
                        ) {
                            results.push({
                                type: 'company',
                                requestNumber: req.requestNumber,
                                fullName: req.fullName,
                                phone: req.phone,
                                email: '',
                                laptopBrand: req.laptopBrand,
                                laptopModel: req.laptopModel,
                                serialNumber: req.serialNumber,
                                status: req.status,
                                priority: req.priority,
                                createdAt: req.createdAt,
                                cost: req.cost,
                                matchedTerm: searchTerm,
                                isToday: isRequestToday
                            });
                        }
                    }
                });

                allResults.push(...results);
                searchTermInfo.push({
                    term: searchTerm,
                    count: results.length
                });
            }

            // Remove duplicates
            const uniqueResults = [];
            const seen = new Set();
            
            allResults.forEach(result => {
                const key = `${result.type}-${result.requestNumber}`;
                if (!seen.has(key)) {
                    seen.add(key);
                    uniqueResults.push(result);
                }
            });

            this.currentSearchResults = uniqueResults;
            this.currentSearchTermInfo = searchTermInfo;
            this.displayGlobalSearchResults(uniqueResults, searchTermInfo, todayOnly);
        }
    }

    /**
     * Display global search results in modal with enhanced UI
     * Supports displaying results from multiple search terms
     */
    displayGlobalSearchResults(results, searchTermInfo = null, todayOnly = false) {
        const resultsContainer = document.getElementById('globalSearchResults');
        const downloadBtn = document.getElementById('downloadExcelBtn');

        if (results.length === 0) {
            resultsContainer.innerHTML = `
                <div style="text-align: center; padding: 2rem;">
                    <i class="fas fa-search" style="font-size: 3rem; color: var(--text-muted, #94a3b8); margin-bottom: 1rem;"></i>
                    <p style="color: var(--text-muted, #94a3b8);">لا توجد نتائج للبحث</p>
                    ${todayOnly ? '<p style="color: var(--text-muted, #94a3b8); font-size: 0.875rem;">(تم تطبيق فلتر "طلبات اليوم فقط")</p>' : ''}
                </div>
            `;
            downloadBtn.style.display = 'none';
        } else {
            // Count results by type
            const counts = {
                normal: results.filter(r => r.type === 'normal').length,
                bulk: results.filter(r => r.type === 'bulk').length,
                company: results.filter(r => r.type === 'company').length
            };

            // Build search terms summary if multiple terms were used
            let searchTermsSummary = '';
            if (searchTermInfo && searchTermInfo.length > 1) {
                searchTermsSummary = `
                    <div style="margin-bottom: 1rem; padding: 0.75rem; background: rgba(59, 130, 246, 0.1); border-radius: 8px; border: 1px solid rgba(59, 130, 246, 0.3);">
                        <p style="color: var(--accent-blue, #3b82f6); margin: 0; font-size: 0.875rem;">
                            <i class="fas fa-layer-group"></i> البحث بأكثر من كلمة:
                            ${searchTermInfo.map(info => `<span style="margin-right: 0.5rem; background: rgba(59, 130, 246, 0.2); padding: 0.25rem 0.5rem; border-radius: 4px; color: var(--text-primary, #e2e8f0);">"${info.term}" (${info.count} نتيجة)</span>`).join('')}
                        </p>
                    </div>
                `;
            }

            // Add today filter indicator
            let todayFilterIndicator = '';
            if (todayOnly) {
                todayFilterIndicator = `
                    <div style="margin-bottom: 1rem; padding: 0.75rem; background: rgba(16, 185, 129, 0.1); border-radius: 8px; border: 1px solid rgba(16, 185, 129, 0.3);">
                        <p style="color: var(--accent-green, #10b981); margin: 0; font-size: 0.875rem;">
                            <i class="fas fa-calendar-day"></i> يتم عرض طلبات اليوم فقط
                        </p>
                    </div>
                `;
            }

            const hasMatchedTerm = results.some(r => r.matchedTerm);
            
            const tableHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
                    <p style="color: var(--text-muted, #94a3b8); margin: 0;">
                        <i class="fas fa-search"></i> تم العثور على ${results.length} نتيجة
                        <span style="margin-right: 0.5rem; color: var(--text-muted, #94a3b8);">(عادي: ${counts.normal} | جملة: ${counts.bulk} | شركة: ${counts.company})</span>
                        ${todayOnly ? '<span style="margin-right: 0.5rem; color: #10b981;">| اليوم فقط</span>' : ''}
                    </p>
                </div>
                ${searchTermsSummary}
                ${todayFilterIndicator}
                <table style="width: 100%; border-collapse: collapse; margin-top: 1rem; background: var(--card-bg, rgba(255, 255, 255, 0.05)); color: var(--text-primary, #e2e8f0);">
                    <thead>
                        <tr style="background: var(--table-header-bg, rgba(59, 130, 246, 0.1));">
                            <th style="padding: 0.75rem; text-align: center; border-bottom: 2px solid rgba(255, 255, 255, 0.1); color: var(--text-primary, #e2e8f0); width: 50px;">
                                <input type="checkbox" id="selectAllResults" onchange="window.adminManager.toggleSelectAllResults()" style="cursor: pointer;">
                            </th>
                            <th style="padding: 0.75rem; text-align: right; border-bottom: 2px solid rgba(255, 255, 255, 0.1); color: var(--text-primary, #e2e8f0);">نوع الطلب</th>
                            <th style="padding: 0.75rem; text-align: right; border-bottom: 2px solid rgba(255, 255, 255, 0.1); color: var(--text-primary, #e2e8f0);">رقم الطلب</th>
                            <th style="padding: 0.75rem; text-align: right; border-bottom: 2px solid rgba(255, 255, 255, 0.1); color: var(--text-primary, #e2e8f0);">الاسم</th>
                            <th style="padding: 0.75rem; text-align: right; border-bottom: 2px solid rgba(255, 255, 255, 0.1); color: var(--text-primary, #e2e8f0);">الهاتف</th>
                            <th style="padding: 0.75rem; text-align: right; border-bottom: 2px solid rgba(255, 255, 255, 0.1); color: var(--text-primary, #e2e8f0);">الماركة</th>
                            <th style="padding: 0.75rem; text-align: right; border-bottom: 2px solid rgba(255, 255, 255, 0.1); color: var(--text-primary, #e2e8f0);">الرقم التسلسلي</th>
                            <th style="padding: 0.75rem; text-align: right; border-bottom: 2px solid rgba(255, 255, 255, 0.1); color: var(--text-primary, #e2e8f0);">الحالة</th>
                            <th style="padding: 0.75rem; text-align: right; border-bottom: 2px solid rgba(255, 255, 255, 0.1); color: var(--text-primary, #e2e8f0);">التاريخ</th>
                            ${hasMatchedTerm ? `<th style="padding: 0.75rem; text-align: right; border-bottom: 2px solid rgba(255, 255, 255, 0.1); color: var(--text-primary, #e2e8f0);">كلمة البحث</th>` : ''}
                        </tr>
                    </thead>
                    <tbody>
                        ${results.map(result => {
                            const matchedTermHtml = hasMatchedTerm ? 
                                `<td style="padding: 0.75rem;"><span style="background: rgba(59, 130, 246, 0.2); color: #3b82f6; padding: 0.25rem 0.5rem; border-radius: 4px; font-size: 0.75rem;">${result.matchedTerm || '-'}</span></td>` : '';
                            
                            const todayIndicator = result.isToday ? 
                                '<span style="margin-right: 0.5rem; background: rgba(16, 185, 129, 0.2); color: #10b981; padding: 0.25rem 0.5rem; border-radius: 4px; font-size: 0.75rem;">📅 اليوم</span>' : '';
                            
                            return `
                            <tr style="border-bottom: 1px solid rgba(255, 255, 255, 0.05); color: var(--text-primary, #e2e8f0); cursor: pointer;" onclick="window.adminManager.openSearchResultEdit('${result.type}', ${result.id})">
                                <td style="padding: 0.75rem; text-align: center;" onclick="event.stopPropagation()">
                                    <input type="checkbox" class="result-checkbox" data-type="${result.type}" data-id="${result.id}" onchange="window.adminManager.handleResultCheckboxChange(this)" style="cursor: pointer;">
                                </td>
                                <td style="padding: 0.75rem;">
                                    <span style="padding: 0.25rem 0.5rem; border-radius: 4px; font-size: 0.75rem; background: ${
                                        result.type === 'normal' ? 'rgba(16, 185, 129, 0.2); color: #10b981;' :
                                        result.type === 'bulk' ? 'rgba(245, 158, 11, 0.2); color: #f59e0b;' :
                                        'rgba(139, 92, 246, 0.2); color: #8b5cf6;'
                                    };">
                                        ${result.type === 'normal' ? 'عادي' : result.type === 'bulk' ? 'جملة' : 'شركة'}
                                    </span>
                                </td>
                                <td style="padding: 0.75rem; color: var(--text-primary, #e2e8f0);">${result.requestNumber}</td>
                                <td style="padding: 0.75rem; color: var(--text-primary, #e2e8f0);">${result.fullName}</td>
                                <td style="padding: 0.75rem; color: var(--text-primary, #e2e8f0);">${result.phone}</td>
                                <td style="padding: 0.75rem; color: var(--text-primary, #e2e8f0);">${result.laptopBrand}</td>
                                <td style="padding: 0.75rem; color: var(--text-primary, #e2e8f0);">${result.serialNumber || '-'}</td>
                                <td style="padding: 0.75rem; color: var(--text-primary, #e2e8f0);">${this.translateStatus(result.status)}</td>
                                <td style="padding: 0.75rem; color: var(--text-primary, #e2e8f0);">${new Date(result.createdAt).toLocaleDateString('ar-EG')}${todayIndicator}</td>
                                ${matchedTermHtml}
                            </tr>
                        `}).join('')}
                    </tbody>
                </table>
            `;
            resultsContainer.innerHTML = tableHTML;
            downloadBtn.style.display = 'block';
            this.updateEditButtonState();
        }

        document.getElementById('globalSearchResultsModal').style.display = 'block';
    }

    /**
     * Toggle select all search results
     */
    toggleSelectAllResults() {
        const selectAllCheckbox = document.getElementById('selectAllResults');
        const checkboxes = document.querySelectorAll('.result-checkbox');
        this.selectedSearchResults.clear();

        checkboxes.forEach(checkbox => {
            checkbox.checked = selectAllCheckbox.checked;
            if (selectAllCheckbox.checked) {
                this.selectedSearchResults.add(`${checkbox.dataset.type}-${checkbox.dataset.id}`);
            }
        });
        this.updateEditButtonState();
    }

    /**
     * Handle individual checkbox change
     */
    handleResultCheckboxChange(checkbox) {
        const key = `${checkbox.dataset.type}-${checkbox.dataset.id}`;
        if (checkbox.checked) {
            this.selectedSearchResults.add(key);
        } else {
            this.selectedSearchResults.delete(key);
        }
        this.updateEditButtonState();
    }

    /**
     * Update edit button state based on selected results
     */
    updateEditButtonState() {
        const editBtn = document.getElementById('editSelectedResultBtn');
        const selectedCheckboxes = document.querySelectorAll('.result-checkbox:checked');

        if (selectedCheckboxes.length === 1) {
            editBtn.style.display = 'block';
            editBtn.disabled = false;
            editBtn.style.opacity = '1';
            editBtn.style.cursor = 'pointer';
            editBtn.title = 'تعديل النتيجة المحددة';
        } else if (selectedCheckboxes.length > 1) {
            editBtn.style.display = 'block';
            editBtn.disabled = true;
            editBtn.style.opacity = '0.5';
            editBtn.style.cursor = 'not-allowed';
            editBtn.title = 'يمكنك تعديل نتيجة واحدة فقط في كل مرة';
        } else {
            editBtn.style.display = 'none';
        }
    }

    /**
     * Open edit modal for a specific search result
     */
    async openSearchResultEdit(type, id) {
        // Close the search modal first
        document.getElementById('globalSearchResultsModal').style.display = 'none';

        try {
            // Navigate to the appropriate section and wait for data to load
            await this.switchSection(type === 'normal' ? 'requests' : type === 'bulk' ? 'bulk-requests' : 'company-requests');

            // Wait for data to load completely
            await new Promise(resolve => setTimeout(resolve, 500));

            // Reload data to ensure we have the latest information
            await this.loadData();

            // Wait a bit for rendering to complete
            await new Promise(resolve => setTimeout(resolve, 300));

            // Open the edit modal based on type
            switch(type) {
                case 'normal':
                    this.viewRequest(id);
                    break;
                case 'bulk':
                    this.viewBulkRequest(id);
                    break;
                case 'company':
                    this.viewCompanyRequest(id);
                    break;
            }
        } catch (error) {
            console.error('Error opening search result edit:', error);
            toast.error('فشل فتح نافذة التعديل');
        }
    }

    /**
     * Edit the selected search result
     */
    editSelectedSearchResult() {
        const selectedCheckbox = document.querySelector('.result-checkbox:checked');
        if (!selectedCheckbox) {
            toast.warning('يرجى اختيار نتيجة للتعديل');
            return;
        }

        const type = selectedCheckbox.dataset.type;
        const id = parseInt(selectedCheckbox.dataset.id);
        
        this.openSearchResultEdit(type, id);
    }

    /**
     * Download search results to Excel with enhanced formatting
     * Supports multiple search terms results
     */
    downloadSearchResultsToExcel() {
        if (this.currentSearchResults.length === 0) {
            toast.warning('لا توجد نتائج للتحميل');
            return;
        }

        try {
            // Check if we have matched terms (multi-term search)
            const hasMatchedTerms = this.currentSearchResults.some(r => r.matchedTerm);
            
            // Prepare enhanced data for Excel
            const excelData = this.currentSearchResults.map(result => {
                const baseData = {
                    'نوع الطلب': result.type === 'normal' ? 'عادي' : result.type === 'bulk' ? 'جملة' : 'شركة',
                    'رقم الطلب': result.requestNumber,
                    'الاسم': result.fullName,
                    'الهاتف': result.phone,
                    'البريد الإلكتروني': result.email || '',
                    'الماركة': result.laptopBrand,
                    'الموديل': result.laptopModel,
                    'الرقم التسلسلي': result.serialNumber || '',
                    'الحالة': this.translateStatus(result.status),
                    'تاريخ استلام اللابتوب': result.receivedDate ? Utils.formatDate(result.receivedDate) : '',
                    'الأولوية': result.priority || 'متوسط',
                    'تاريخ الاستلام المتوقع': result.estimatedCompletionDate ? new Date(result.estimatedCompletionDate).toLocaleDateString('ar-EG') : '',
                    'التاريخ': new Date(result.createdAt).toLocaleDateString('ar-EG'),
                    'التكلفة': result.cost || 0
                };
                
                // Add matched term column if this is a multi-term search
                if (hasMatchedTerms) {
                    baseData['كلمة البحث'] = result.matchedTerm || '-';
                }
                
                return baseData;
            });

            // Create worksheet
            const ws = XLSX.utils.json_to_sheet(excelData);

            // Set column widths from the actual header keys so they always line up
            const widthByKey = {
                'نوع الطلب': 12,
                'رقم الطلب': 18,
                'الاسم': 25,
                'الهاتف': 15,
                'البريد الإلكتروني': 25,
                'الماركة': 20,
                'الموديل': 20,
                'الرقم التسلسلي': 25,
                'الحالة': 15,
                'تاريخ استلام اللابتوب': 18,
                'الأولوية': 12,
                'تاريخ الاستلام المتوقع': 18,
                'التاريخ': 15,
                'التكلفة': 12,
                'كلمة البحث': 15
            };
            ws['!cols'] = Object.keys(excelData[0]).map(k => ({ wch: widthByKey[k] || 15 }));

            // Create workbook
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'نتائج البحث الشامل');

            // Generate filename with timestamp
            const timestamp = new Date().toISOString().slice(0, 10);
            const filename = `بحث_شامل_${timestamp}.xlsx`;

            // Download file
            XLSX.writeFile(wb, filename);

            toast.success(`تم تحميل ${excelData.length} نتيجة في ملف Excel بنجاح`);
        } catch (error) {
            console.error('Error downloading Excel:', error);
            toast.error('فشل تحميل ملف Excel');
        }
    }

    /**
     * Download devices of a specific bulk request to Excel
     */
    downloadBulkRequestDevicesToExcel(bulkRequestId) {
        const bulkRequest = this.bulkRequests.find(r => r.id === bulkRequestId);
        if (!bulkRequest || !bulkRequest.devices || bulkRequest.devices.length === 0) {
            toast.warning('لا توجد أجهزة في هذا الطلب');
            return;
        }

        try {
            // Prepare data for Excel
            const excelData = bulkRequest.devices.map((device, index) => ({
                'رقم الطلب': bulkRequest.requestNumber,
                'اسم العميل': bulkRequest.customerName,
                'رقم الهاتف': bulkRequest.customerPhone,
                'رقم الجهاز': index + 1,
                'الماركة': device.laptopBrand,
                'الموديل': device.laptopModel,
                'الرقم التسلسلي': device.serialNumber,
                'وصف المشكلة': device.problemDescription,
                'الحالة': this.translateStatus(device.status),
                'التكلفة': device.cost || 0,
                'تاريخ استلام اللابتوب': device.receivedDate ? Utils.formatDate(device.receivedDate) : '',
                'تاريخ الاستلام المتوقع': device.estimatedCompletionDate ? Utils.formatDate(device.estimatedCompletionDate) : '',
                'الملاحظات': device.notes || ''
            }));

            // Create worksheet
            const ws = XLSX.utils.json_to_sheet(excelData);

            // Create workbook
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'أجهزة الطلب');

            // Generate filename with request number and timestamp
            const timestamp = new Date().toISOString().slice(0, 10);
            const filename = `طلب_${bulkRequest.requestNumber}_${timestamp}.xlsx`;

            // Download file
            XLSX.writeFile(wb, filename);

            toast.success('تم تحميل ملف Excel بنجاح');
        } catch (error) {
            console.error('Error downloading bulk request Excel:', error);
            toast.error('فشل تحميل ملف Excel');
        }
    }

    viewRequest(requestId) {
        const request = this.requests.find(r => r.id === requestId);
        if (!request) return;

        const content = `
            <div style="max-height: 70vh; overflow-y: auto;">
                <div class="request-card-header">
                    <div>
                        <h3 style="font-size: 1.5rem; margin-bottom: 0.5rem;">${request.requestNumber}</h3>
                        <span class="status-badge ${this.getStatusClass(request.status)}">${this.translateStatus(request.status)}</span>
                    </div>
                </div>
                <div class="request-details">
                    <div class="request-detail-item"><span class="request-detail-label">اسم العميل</span><span class="request-detail-value">${request.fullName}</span></div>
                    <div class="request-detail-item">
                        <span class="request-detail-label">رقم الهاتف</span>
                        <div style="display: flex; gap: 0.5rem; align-items: center;">
                            <span class="request-detail-value" id="requestPhone_${request.id}">${request.phone}</span>
                            <button type="button" onclick="adminManager.enableRequestPhoneEdit(${request.id})" class="btn" style="padding: 0.25rem 0.5rem; font-size: 0.75rem; white-space: nowrap; background: rgba(59, 130, 246, 0.2); border: 1px solid rgba(59, 130, 246, 0.5);">
                                <i class="fas fa-edit"></i> تعديل
                            </button>
                        </div>
                    </div>
                    <div class="request-detail-item"><span class="request-detail-label">من سجل البيانات</span><span class="request-detail-value" style="font-weight: 600; color: #10b981;">${request.recordedBy || request.recorded_by || '—'}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">الجهاز</span><span class="request-detail-value">${request.laptopBrand} ${request.laptopModel || ''}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">الرقم التسلسلي</span><span class="request-detail-value" dir="ltr">${request.serialNumber || '—'}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">تاريخ الاستلام</span><span class="request-detail-value">${request.receivedDate || '—'}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">تاريخ الاستلام المتوقع</span><span class="request-detail-value">${request.estimatedCompletionDate ? Utils.formatDate(request.estimatedCompletionDate) : '—'}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">تاريخ الطلب</span><span class="request-detail-value">${Utils.formatDate(request.createdAt)}</span></div>
                    <div class="request-detail-item"><span class="request-detail-label">المشكلة</span><span class="request-detail-value">${request.problemDescription}</span></div>
                    ${request.deviceImage ? `
                    <div class="request-detail-item" style="grid-column: 1 / -1;">
                        <span class="request-detail-label">صورة الجهاز</span>
                        <div style="margin-top: 0.5rem;">
                            <img src="${request.deviceImage}" alt="صورة الجهاز" style="max-width: 100%; max-height: 300px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1);">
                        </div>
                    </div>
                    ` : ''}
                </div>
                <form id="editRequestForm" style="margin-top: 1.5rem;">
                    <div class="form-group">
                        <label class="form-label">رقم الهاتف</label>
                        <input type="tel" class="form-input" name="phone" value="${request.phone || ''}" placeholder="أدخل رقم الهاتف">
                    </div>
                    <div class="form-group">
                        <label class="form-label">وصف المشكلة</label>
                        <textarea class="form-textarea" name="problemDescription" rows="3">${request.problemDescription || ''}</textarea>
                    </div>
                    <div class="form-group">
                        <label class="form-label">رد الإدارة</label>
                        <textarea class="form-textarea" name="adminReply" rows="3">${request.adminReply || ''}</textarea>
                    </div>
                    <div class="form-group">
                        <label class="form-label">تكلفة الصيانة (ج.م)</label>
                        <input type="number" class="form-input" name="cost" value="${request.cost || ''}" placeholder="أدخل تكلفة الصيانة" min="0" step="0.01">
                    </div>
                    <div class="form-group">
                        <label class="form-label">الفني المسؤول (يمكن اختيار أكثر من فني)</label>
                        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 0.5rem; max-height: 200px; overflow-y: auto; border: 1px solid #374151; border-radius: 0.375rem; padding: 0.5rem;">
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذ ابراهيم" ${request.technician && request.technician.includes('استاذ ابراهيم') ? 'checked' : ''}> استاذ ابراهيم
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذ محمد شاهين" ${request.technician && request.technician.includes('استاذ محمد شاهين') ? 'checked' : ''}> استاذ محمد شاهين
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="علياء" ${request.technician && request.technician.includes('علياء') ? 'checked' : ''}> علياء
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="سلمي" ${request.technician && request.technician.includes('سلمي') ? 'checked' : ''}> سلمي
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذة سهير رمزي" ${request.technician && request.technician.includes('استاذة سهير رمزي') ? 'checked' : ''}> استاذة سهير رمزي
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذة ناديه" ${request.technician && request.technician.includes('استاذة ناديه') ? 'checked' : ''}> استاذة ناديه
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذة ام كلثوم" ${request.technician && request.technician.includes('استاذة ام كلثوم') ? 'checked' : ''}> استاذة ام كلثوم
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذة اسماء" ${request.technician && request.technician.includes('استاذة اسماء') ? 'checked' : ''}> استاذة اسماء
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذ خالد و عبدالله رضا" ${request.technician && request.technician.includes('استاذ خالد و عبدالله رضا') ? 'checked' : ''}> استاذ خالد و عبدالله رضا
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذ محمد علي و عم وليد" ${request.technician && request.technician.includes('استاذ محمد علي و عم وليد') ? 'checked' : ''}> استاذ محمد علي و عم وليد
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="الاستاذ عبد الدالي" ${request.technician && request.technician.includes('الاستاذ عبد الدالي') ? 'checked' : ''}> الاستاذ عبد الدالي
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="الاستاذ نادر" ${request.technician && request.technician.includes('الاستاذ نادر') ? 'checked' : ''}> الاستاذ نادر
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="الاستاذ عبدالله موسي" ${request.technician && request.technician.includes('الاستاذ عبدالله موسي') ? 'checked' : ''}> الاستاذ عبدالله موسي
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="استاذ احمد اسلام و احمد طه" ${request.technician && request.technician.includes('استاذ احمد اسلام و احمد طه') ? 'checked' : ''}> استاذ احمد اسلام و احمد طه
                            </label>
                            <label style="display: flex; align-items: center; gap: 0.5rem; cursor: pointer;">
                                <input type="checkbox" name="technician" value="المهندس عبد الفتاح وادم" ${request.technician && request.technician.includes('المهندس عبد الفتاح وادم') ? 'checked' : ''}> المهندس عبد الفتاح وادم
                            </label>
                        </div>
                    </div>
                    <div class="form-group">
                        <label class="form-label">تاريخ استلام اللابتوب</label>
                        <input type="date" class="form-input" name="receivedDate" value="${request.receivedDate ? new Date(request.receivedDate).toLocaleDateString('en-CA') : ''}">
                    </div>
                    <div class="form-group">
                        <label class="form-label">تاريخ ووقت الاستلام المتوقع</label>
                        <input type="datetime-local" class="form-input" name="estimatedCompletionDate" value="${request.estimatedCompletionDate ? new Date(request.estimatedCompletionDate).toISOString().slice(0, 16) : ''}">
                    </div>
                    <div class="form-group">
                        <label class="form-label">تحديث الحالة</label>
                        <select class="form-select" name="status">
                            <option value="Received" ${request.status === 'Received' ? 'selected' : ''}>تم الاستلام</option>
                            <option value="Waiting Inspection" ${request.status === 'Waiting Inspection' ? 'selected' : ''}>بانتظار الفحص</option>
                            <option value="Under Maintenance" ${request.status === 'Under Maintenance' ? 'selected' : ''}>قيد الصيانة</option>
                            <option value="Waiting Parts" ${request.status === 'Waiting Parts' ? 'selected' : ''}>بانتظار قطع الغيار</option>
                            <option value="Ready" ${request.status === 'Ready' ? 'selected' : ''}>جاهز للتسليم</option>
                            <option value="Delivered" ${request.status === 'Delivered' ? 'selected' : ''}>تم التسليم للعميل</option>
                        </select>
                    </div>
                    <button type="submit" class="btn btn-primary"><i class="fas fa-save"></i> حفظ التغييرات</button>
                </form>
            </div>
        `;
        // Destroy existing modal if it exists to prevent duplicates
        modalManager.safeDestroy('view-request');
        modalManager.create('view-request', 'تفاصيل الطلب', content);

        const form = document.getElementById('editRequestForm');
        if (form) {
            form.addEventListener('submit', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const estimatedCompletionDateValue = form.estimatedCompletionDate.value;
                // Convert datetime-local to ISO string
                let estimatedCompletionDate = null;
                if (estimatedCompletionDateValue) {
                    const dateObj = new Date(estimatedCompletionDateValue);
                    if (!isNaN(dateObj.getTime())) {
                        estimatedCompletionDate = dateObj.toISOString();
                    }
                }

                const updateData = {
                    phone: form.phone.value,
                    problemDescription: form.problemDescription.value,
                    adminReply: form.adminReply.value,
                    cost: parseFloat(form.cost.value) || 0,
                    technician: Array.from(form.querySelectorAll('input[name="technician"]:checked')).map(cb => cb.value).join(' و '),
                    estimatedCompletionDate: estimatedCompletionDate,
                    receivedDate: (form.receivedDate && form.receivedDate.value) ? new Date(form.receivedDate.value + 'T09:00:00').toISOString() : null,
                    status: form.status.value
                };

                console.log('📝 Updating request with data:', updateData);

                this.updateRequest(requestId, updateData);
            });
        }

        modalManager.open('view-request');
    }

    /**
     * Enable phone number editing in request details
     */
    enableRequestPhoneEdit(requestId) {
        const phoneSpan = document.getElementById(`requestPhone_${requestId}`);
        if (phoneSpan) {
            const currentPhone = phoneSpan.textContent;
            const input = document.createElement('input');
            input.type = 'tel';
            input.value = currentPhone;
            input.className = 'form-input';
            input.style.padding = '0.25rem 0.5rem';
            input.style.fontSize = '0.875rem';
            input.style.minWidth = '150px';
            
            phoneSpan.replaceWith(input);
            input.focus();
            
            input.addEventListener('blur', async () => {
                const newPhone = input.value.trim();
                if (newPhone && newPhone !== currentPhone) {
                    try {
                        const response = await fetch(`/api/requests/${requestId}`, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ phone: newPhone })
                        });
                        
                        if (response.ok) {
                            const newSpan = document.createElement('span');
                            newSpan.className = 'request-detail-value';
                            newSpan.id = `requestPhone_${requestId}`;
                            newSpan.textContent = newPhone;
                            input.replaceWith(newSpan);
                            
                            // Refresh data
                            await this.loadData();
                            this.renderRequests();
                        }
                    } catch (error) {
                        console.error('Error updating phone:', error);
                        input.value = currentPhone;
                    }
                } else {
                    const newSpan = document.createElement('span');
                    newSpan.className = 'request-detail-value';
                    newSpan.id = `requestPhone_${requestId}`;
                    newSpan.textContent = currentPhone;
                    input.replaceWith(newSpan);
                }
            });
            
            input.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    input.blur();
                }
            });
        }
    }

    /**
     * Enable phone number editing in bulk request details
     */
    enableBulkRequestPhoneEdit(bulkRequestId) {
        console.log('📞 enableBulkRequestPhoneEdit called for ID:', bulkRequestId);
        // Try both possible IDs
        let phoneSpan = document.getElementById(`bulkRequestPhone_${bulkRequestId}`);
        let spanId = `bulkRequestPhone_${bulkRequestId}`;

        if (!phoneSpan) {
            phoneSpan = document.getElementById(`bulkRequestDevicesPhone_${bulkRequestId}`);
            spanId = `bulkRequestDevicesPhone_${bulkRequestId}`;
        }

        console.log('📞 phoneSpan found:', phoneSpan);
        if (phoneSpan) {
            const currentPhone = phoneSpan.textContent;
            console.log('📞 currentPhone:', currentPhone);
            const input = document.createElement('input');
            input.type = 'tel';
            input.value = currentPhone;
            input.className = 'form-input';
            input.style.padding = '0.25rem 0.5rem';
            input.style.fontSize = '0.875rem';
            input.style.minWidth = '150px';

            phoneSpan.replaceWith(input);
            input.focus();

            input.addEventListener('blur', async () => {
                const newPhone = input.value.trim();
                console.log('📞 newPhone:', newPhone);
                if (newPhone && newPhone !== currentPhone) {
                    try {
                        console.log('📞 Sending update to server:', { customerPhone: newPhone });
                        const response = await fetch(`/api/bulk-requests/${bulkRequestId}`, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ customerPhone: newPhone })
                        });
                        console.log('📞 Response status:', response.status);

                        if (response.ok) {
                            const newSpan = document.createElement('span');
                            newSpan.className = 'request-detail-value';
                            newSpan.id = spanId;
                            newSpan.textContent = newPhone;
                            input.replaceWith(newSpan);

                            // Refresh data
                            await this.loadData();
                            this.renderBulkRequests();
                        } else {
                            console.error('📞 Server returned error:', response.status);
                            input.value = currentPhone;
                        }
                    } catch (error) {
                        console.error('📞 Error updating phone:', error);
                        input.value = currentPhone;
                    }
                } else {
                    const newSpan = document.createElement('span');
                    newSpan.className = 'request-detail-value';
                    newSpan.id = spanId;
                    newSpan.textContent = currentPhone;
                    input.replaceWith(newSpan);
                }
            });

            input.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    input.blur();
                }
            });
        } else {
            console.error('📞 phoneSpan not found for IDs:', `bulkRequestPhone_${bulkRequestId}`, `bulkRequestDevicesPhone_${bulkRequestId}`);
        }
    }

    /**
     * Enable phone number editing in company request details
     */
    enableCompanyRequestPhoneEdit(companyRequestId) {
        const phoneSpan = document.getElementById(`companyRequestPhone_${companyRequestId}`);
        if (phoneSpan) {
            const currentPhone = phoneSpan.textContent;
            const input = document.createElement('input');
            input.type = 'tel';
            input.value = currentPhone;
            input.className = 'form-input';
            input.style.padding = '0.25rem 0.5rem';
            input.style.fontSize = '0.875rem';
            input.style.minWidth = '150px';
            
            phoneSpan.replaceWith(input);
            input.focus();
            
            input.addEventListener('blur', async () => {
                const newPhone = input.value.trim();
                if (newPhone && newPhone !== currentPhone) {
                    try {
                        const response = await fetch(`/api/company-requests/${companyRequestId}`, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ phone: newPhone })
                        });
                        
                        if (response.ok) {
                            const newSpan = document.createElement('span');
                            newSpan.className = 'request-detail-value';
                            newSpan.id = `companyRequestPhone_${companyRequestId}`;
                            newSpan.textContent = newPhone;
                            input.replaceWith(newSpan);
                            
                            // Refresh data
                            await this.loadData();
                            this.renderCompanyRequests();
                        }
                    } catch (error) {
                        console.error('Error updating phone:', error);
                        input.value = currentPhone;
                    }
                } else {
                    const newSpan = document.createElement('span');
                    newSpan.className = 'request-detail-value';
                    newSpan.id = `companyRequestPhone_${companyRequestId}`;
                    newSpan.textContent = currentPhone;
                    input.replaceWith(newSpan);
                }
            });
            
            input.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    input.blur();
                }
            });
        }
    }

    async updateRequest(requestId, data) {
        // Use same-origin API (Vercel handles both frontend and backend)
        const apiUrl = '/api/requests';
        console.log('📡 Sending PUT request to:', `${apiUrl}/${requestId}`);
        console.log('📡 Request data:', data);

        const response = await fetch(`${apiUrl}/${requestId}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(data)
        });

        console.log('📡 Response status:', response.status);

        if (response.ok) {
            const updatedData = await response.json();

            // Update local data instead of reloading everything
            const index = this.requests.findIndex(r => r.id === requestId);
            if (index !== -1) {
                this.requests[index] = { ...this.requests[index], ...updatedData };
                this.renderRequests();
                this.renderStats();
                this.renderCharts();
            }

            modalManager.close('view-request');
            toast.success('تم تحديث الطلب بنجاح');

            // Update Critical Orders if currently viewing that section
            if (this.currentSection === 'critical-orders') {
                this.renderCriticalOrders();
            }
            // Always update badge
            this.updateCriticalBadge();
        } else {
            const errorText = await response.text();
            console.error('❌ Update request failed:', errorText);
            toast.error('فشل تحديث الطلب: ' + errorText);
        }
    }

    /**
     * Quick edit request from dashboard
     */
    async quickEditRequest(requestId) {
        const request = this.requests.find(r => r.id === requestId);
        if (!request) return;

        const content = `
            <form id="quickEditForm" method="POST" style="padding: 1rem;">
                <div class="form-group">
                    <label class="form-label">رقم الهاتف</label>
                    <input type="tel" class="form-input" name="phone" value="${request.phone || ''}" placeholder="أدخل رقم الهاتف">
                </div>
                <div class="form-group">
                    <label class="form-label">وصف المشكلة</label>
                    <textarea class="form-textarea" name="problemDescription" rows="4">${request.problemDescription || ''}</textarea>
                </div>
                <div style="display: flex; gap: 1rem; justify-content: flex-end; margin-top: 1rem;">
                    <button type="button" class="btn btn-secondary" onclick="modalManager.close('quick-edit')">إلغاء</button>
                    <button type="submit" class="btn btn-primary">حفظ</button>
                </div>
            </form>
        `;

        modalManager.safeDestroy('quick-edit');
        modalManager.create('quick-edit', 'تعديل سريع', content);

        const form = document.getElementById('quickEditForm');
        if (form) {
            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                e.stopPropagation();

                const updateData = {
                    phone: form.phone.value,
                    problem_description: form.problemDescription.value
                };

                try {
                    const response = await fetch(`/api/requests/${requestId}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(updateData)
                    });

                    if (response.ok) {
                        toast.success('تم تحديث الطلب بنجاح');
                        modalManager.close('quick-edit');
                        await this.loadData();
                        this.renderRequests();

                        // Update Critical Orders if currently viewing that section
                        if (this.currentSection === 'critical-orders') {
                            this.renderCriticalOrders();
                        }
                        // Always update badge
                        this.updateCriticalBadge();
                    } else {
                        throw new Error('Failed to update');
                    }
                } catch (error) {
                    console.error('Error updating request:', error);
                    toast.error('فشل تحديث الطلب');
                }
            });
        }

        modalManager.open('quick-edit');
    }

    /**
     * Quick edit bulk request from dashboard
     */
    async quickEditBulkRequest(bulkRequestId) {
        const bulkRequest = this.bulkRequests.find(br => br.id === bulkRequestId);
        if (!bulkRequest) return;

        const content = `
            <form id="quickEditBulkForm" method="POST" style="padding: 1rem;">
                <div class="form-group">
                    <label class="form-label">رقم الهاتف</label>
                    <input type="tel" class="form-input" name="phone" value="${bulkRequest.customerPhone || ''}" placeholder="أدخل رقم الهاتف">
                </div>
                <div style="display: flex; gap: 1rem; justify-content: flex-end; margin-top: 1rem;">
                    <button type="button" class="btn btn-secondary" onclick="modalManager.close('quick-edit-bulk')">إلغاء</button>
                    <button type="submit" class="btn btn-primary">حفظ</button>
                </div>
            </form>
        `;

        modalManager.safeDestroy('quick-edit-bulk');
        modalManager.create('quick-edit-bulk', 'تعديل سريع', content);

        const form = document.getElementById('quickEditBulkForm');
        if (form) {
            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                e.stopPropagation();

                const updateData = {
                    customer_phone: form.phone.value
                };

                try {
                    const response = await fetch(`/api/bulk-requests/${bulkRequestId}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(updateData)
                    });

                    if (response.ok) {
                        toast.success('تم تحديث الطلب بنجاح');
                        modalManager.close('quick-edit-bulk');
                        await this.loadData();
                        this.renderBulkRequests();

                        // Update Critical Orders if currently viewing that section
                        if (this.currentSection === 'critical-orders') {
                            this.renderCriticalOrders();
                        }
                        // Always update badge
                        this.updateCriticalBadge();
                    } else {
                        throw new Error('Failed to update');
                    }
                } catch (error) {
                    console.error('Error updating bulk request:', error);
                    toast.error('فشل تحديث الطلب');
                }
            });
        }

        modalManager.open('quick-edit-bulk');
    }

    /**
     * Quick edit company request from dashboard
     */
    async quickEditCompanyRequest(companyRequestId) {
        const companyRequest = this.companyRequests.find(cr => cr.id === companyRequestId);
        if (!companyRequest) return;

        const content = `
            <form id="quickEditCompanyForm" method="POST" style="padding: 1rem;">
                <div class="form-group">
                    <label class="form-label">رقم الهاتف</label>
                    <input type="tel" class="form-input" name="phone" value="${companyRequest.phone || ''}" placeholder="أدخل رقم الهاتف">
                </div>
                <div class="form-group">
                    <label class="form-label">وصف المشكلة</label>
                    <textarea class="form-textarea" name="problemDescription" rows="4">${companyRequest.problem_description || companyRequest.problemDescription || ''}</textarea>
                </div>
                <div style="display: flex; gap: 1rem; justify-content: flex-end; margin-top: 1rem;">
                    <button type="button" class="btn btn-secondary" onclick="modalManager.close('quick-edit-company')">إلغاء</button>
                    <button type="submit" class="btn btn-primary">حفظ</button>
                </div>
            </form>
        `;

        modalManager.safeDestroy('quick-edit-company');
        modalManager.create('quick-edit-company', 'تعديل سريع', content);

        const form = document.getElementById('quickEditCompanyForm');
        if (form) {
            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                e.stopPropagation();

                const updateData = {
                    phone: form.phone.value,
                    problem_description: form.problemDescription.value
                };

                try {
                    const response = await fetch(`/api/company-requests/${companyRequestId}`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(updateData)
                    });

                    if (response.ok) {
                        toast.success('تم تحديث الطلب بنجاح');
                        modalManager.close('quick-edit-company');
                        await this.loadData();
                        this.renderCompanyRequests();

                        // Update Critical Orders if currently viewing that section
                        if (this.currentSection === 'critical-orders') {
                            this.renderCriticalOrders();
                        }
                        // Always update badge
                        this.updateCriticalBadge();
                    } else {
                        throw new Error('Failed to update');
                    }
                } catch (error) {
                    console.error('Error updating company request:', error);
                    toast.error('فشل تحديث الطلب');
                }
            });
        }

        modalManager.open('quick-edit-company');
    }

    /**
     * Render trash section
     */
    async renderTrash() {
        const container = document.getElementById('trashContainer');
        if (!container) return;

        container.innerHTML = '<div style="text-align: center; padding: 2rem;"><i class="fas fa-spinner fa-spin" style="font-size: 2rem; color: #3b82f6;"></i><p style="margin-top: 1rem; color: #94a3b8;">جاري تحميل سلة المحذوفات...</p></div>';

        try {
            // Fetch deleted items from all request types
            const [deletedRequestsRes, deletedBulkRequestsRes, deletedCompanyRequestsRes] = await Promise.all([
                fetch('/api/requests/trash').then(async r => {
                    if (!r.ok) {
                        console.error('Error fetching trash requests:', r.status);
                        return [];
                    }
                    const data = await r.json();
                    const filtered = (Array.isArray(data) ? data : []).filter(r => 
                        (r.requestType !== 'hikvision' && r.request_type !== 'hikvision')
                    );
                    return filtered;
                }).catch(() => []),
                fetch('/api/bulk-requests/trash').then(async r => {
                    if (!r.ok) {
                        console.error('Error fetching trash bulk requests:', r.status);
                        return [];
                    }
                    const data = await r.json();
                    return Array.isArray(data) ? data : [];
                }).catch(() => []),
                fetch('/api/company-requests/trash').then(async r => {
                    if (!r.ok) {
                        console.error('Error fetching trash company requests:', r.status);
                        return [];
                    }
                    const data = await r.json();
                    return Array.isArray(data) ? data : [];
                }).catch(() => [])
            ]);

            const allDeleted = [
                ...deletedRequestsRes.map(r => ({ ...r, type: 'request', displayName: `طلب #${r.requestNumber}` })),
                ...deletedBulkRequestsRes.map(r => ({ ...r, type: 'bulk', displayName: `طلب جملة #${r.requestNumber}` })),
                ...deletedCompanyRequestsRes.map(r => ({ ...r, type: 'company', displayName: `طلب شركة #${r.requestNumber}` }))
            ];

            // Sort by deleted date (newest first)
            allDeleted.sort((a, b) => new Date(b.deletedAt) - new Date(a.deletedAt));

            if (allDeleted.length === 0) {
                container.innerHTML = `
                    <div class="empty-state">
                        <i class="fas fa-trash"></i>
                        <h3>سلة المحذوفات فارغة</h3>
                        <p>لا توجد عناصر محذوفة حالياً.</p>
                    </div>
                `;
                return;
            }

            container.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;">
                    <h3 style="margin: 0;">سلة المحذوفات (${allDeleted.length} عنصر)</h3>
                    <button class="btn btn-danger" onclick="adminManager.deleteAllTrash()" style="padding: 0.5rem 1rem;">
                        <i class="fas fa-trash"></i> حذف الكل نهائياً
                    </button>
                </div>
                <div class="table-container">
                    <table class="table">
                        <thead>
                            <tr>
                                <th>النوع</th>
                                <th>رقم الطلب</th>
                                <th>الاسم/العميل</th>
                                <th>تاريخ الحذف</th>
                                <th>الإجراءات</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${allDeleted.map(item => `
                                <tr>
                                    <td>
                                        <span style="font-weight: 600; color: ${item.type === 'request' ? '#3b82f6' : item.type === 'bulk' ? '#10b981' : '#f59e0b'};">
                                            ${item.type === 'request' ? 'طلب عادي' : item.type === 'bulk' ? 'طلب جملة' : 'طلب شركة'}
                                        </span>
                                    </td>
                                    <td style="font-weight: 600;">${item.requestNumber || item.request_number}</td>
                                    <td>${item.type === 'request' ? item.fullName : item.customerName || item.full_name}</td>
                                    <td>${Utils.formatDate(item.deletedAt)}</td>
                                    <td>
                                        <button class="btn btn-success" style="padding: 0.375rem 0.75rem; font-size: 0.875rem;"
                                                onclick="adminManager.restoreItem('${item.type}', ${item.id})">
                                            <i class="fas fa-undo"></i> استعادة
                                        </button>
                                        <button class="btn btn-danger" style="padding: 0.375rem 0.75rem; font-size: 0.875rem; margin-right: 0.5rem;"
                                                onclick="adminManager.permanentDeleteItem('${item.type}', ${item.id})">
                                            <i class="fas fa-trash-alt"></i> حذف نهائي
                                        </button>
                                    </td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            `;
        } catch (error) {
            console.error('Error loading trash:', error);
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-exclamation-triangle"></i>
                    <h3>خطأ في التحميل</h3>
                    <p>فشل تحميل سلة المحذوفات. يرجى المحاولة مرة أخرى.</p>
                </div>
            `;
        }
    }

    /**
     * Restore deleted item
     */
    async restoreItem(type, id) {
        if (!confirm('هل أنت متأكد من استعادة هذا العنصر؟')) {
            return;
        }

        try {
            let endpoint;
            switch (type) {
                case 'request':
                    endpoint = `/api/requests/${id}/restore`;
                    break;
                case 'bulk':
                    endpoint = `/api/bulk-requests/${id}/restore`;
                    break;
                case 'company':
                    endpoint = `/api/company-requests/${id}/restore`;
                    break;
            }

            const response = await fetch(endpoint, {
                method: 'PUT'
            });

            if (response.ok) {
                toast.success('تم استعادة العنصر بنجاح');
                await this.loadData();
                this.renderTrash();
            } else {
                throw new Error('Failed to restore item');
            }
        } catch (error) {
            console.error('Error restoring item:', error);
            toast.error('فشل استعادة العنصر');
        }
    }

    /**
     * Delete all trash items permanently
     */
    async deleteAllTrash() {
        if (!confirm('هل أنت متأكد من حذف جميع العناصر في سلة المحذوفات نهائياً؟ هذا الإجراء لا يمكن التراجع عنه.')) {
            return;
        }

        try {
            // Fetch all trash items
            const [deletedRequestsRes, deletedBulkRequestsRes, deletedCompanyRequestsRes] = await Promise.all([
                fetch('/api/requests/trash').then(async r => {
                    if (!r.ok) return [];
                    const data = await r.json();
                    return Array.isArray(data) ? data : [];
                }).catch(() => []),
                fetch('/api/bulk-requests/trash').then(async r => {
                    if (!r.ok) return [];
                    const data = await r.json();
                    return Array.isArray(data) ? data : [];
                }).catch(() => []),
                fetch('/api/company-requests/trash').then(async r => {
                    if (!r.ok) return [];
                    const data = await r.json();
                    return Array.isArray(data) ? data : [];
                }).catch(() => [])
            ]);

            const allDeleted = [
                ...deletedRequestsRes.map(r => ({ ...r, type: 'request' })),
                ...deletedBulkRequestsRes.map(r => ({ ...r, type: 'bulk' })),
                ...deletedCompanyRequestsRes.map(r => ({ ...r, type: 'company' }))
            ];

            if (allDeleted.length === 0) {
                toast.warning('سلة المحذوفات فارغة');
                return;
            }

            // Delete all items
            const deletePromises = allDeleted.map(item => {
                let endpoint;
                switch (item.type) {
                    case 'request':
                        endpoint = `/api/requests/${item.id}`;
                        break;
                    case 'bulk':
                        endpoint = `/api/bulk-requests/${item.id}`;
                        break;
                    case 'company':
                        endpoint = `/api/company-requests/${item.id}`;
                        break;
                }

                return fetch(endpoint, { method: 'DELETE' });
            });

            await Promise.all(deletePromises);

            toast.success(`تم حذف ${allDeleted.length} عنصر نهائياً`);
            await this.loadData();
            this.renderTrash();
        } catch (error) {
            console.error('Error deleting all trash:', error);
            toast.error('فشل حذف جميع العناصر');
        }
    }

    /**
     * Permanently delete item
     */
    async permanentDeleteItem(type, id) {
        if (!confirm('هل أنت متأكد من الحذف النهائي؟ هذا الإجراء لا يمكن التراجع عنه.')) {
            return;
        }

        try {
            let endpoint;
            switch (type) {
                case 'request':
                    endpoint = `/api/requests/${id}`;
                    break;
                case 'bulk':
                    endpoint = `/api/bulk-requests/${id}`;
                    break;
                case 'company':
                    endpoint = `/api/company-requests/${id}`;
                    break;
            }

            const response = await fetch(endpoint, {
                method: 'DELETE'
            });

            if (response.ok) {
                toast.success('تم الحذف النهائي بنجاح');
                await this.loadData();
                this.renderTrash();
            } else {
                throw new Error('Failed to permanently delete item');
            }
        } catch (error) {
            console.error('Error permanently deleting item:', error);
            toast.error('فشل الحذف النهائي');
        }
    }

    async deleteRequest(requestId) {
        const request = this.requests.find(r => r.id === requestId);
        if (!request) return;

        const content = `
            <div style="text-align: center; padding: 1rem;">
                <i class="fas fa-exclamation-triangle" style="font-size: 3rem; color: #f59e0b; margin-bottom: 1rem;"></i>
                <h3 style="margin-bottom: 0.5rem;">تأكيد الحذف</h3>
                <p style="color: #94a3b8; margin-bottom: 1rem;">هل أنت متأكد من حذف الطلب رقم <strong>${request.requestNumber}</strong>؟</p>
                <p style="color: #94a3b8; font-size: 0.875rem;">سيتم نقله إلى سلة المحذوفات ويمكن استعادته.</p>
            </div>
        `;

        modalManager.create('confirm-delete-request', 'تأكيد الحذف', content, async () => {
            try {
                console.log('🗑️ Soft deleting request ID:', requestId);
                const response = await fetch(`/api/requests/${requestId}/soft-delete`, {
                    method: 'PUT'
                });

                console.log('📡 Soft delete response status:', response.status);

                if (response.ok) {
                    this.loadData();
                    this.renderRequests();
                    this.renderStats();
                    this.renderCharts();
                    toast.success('تم نقل الطلب إلى سلة المحذوفات');
                } else {
                    const errorText = await response.text();
                    console.error('❌ Delete failed:', errorText);
                    toast.error('فشل حذف الطلب');
                }
            } catch (error) {
                console.error('❌ Delete error:', error);
                toast.error('فشل حذف الطلب');
            }
        });

        modalManager.open('confirm-delete-request');
    }

    async deleteAllRequests() {
        const content = `
            <div>
                <p style="margin-bottom: 1rem; color: #ef4444; font-weight: 600;">⚠️ تحذير: هذا الإجراء سيحذف جميع الطلبات!</p>
                <p style="margin-bottom: 1rem;">هل أنت متأكد من حذف جميع الطلبات؟ هذا الإجراء لا يمكن التراجع عنه.</p>
                <div style="display: flex; gap: 1rem; justify-content: flex-end;">
                    <button class="btn btn-secondary" onclick="modalManager.close('delete-all-requests')">إلغاء</button>
                    <button class="btn btn-danger" onclick="adminManager.confirmDeleteAllRequests()">حذف الكل</button>
                </div>
            </div>
        `;

        modalManager.create('delete-all-requests', 'حذف جميع الطلبات', content);
        modalManager.open('delete-all-requests');
    }

    async confirmDeleteAllRequests() {
        try {
            console.log('🗑️ Deleting all requests');
            const apiUrl = '/api/requests';
            const response = await fetch(apiUrl, {
                method: 'DELETE'
            });

            console.log('📡 Delete all response status:', response.status);

            if (response.ok) {
                this.loadData();
                this.renderRequests();
                modalManager.close('delete-all-requests');
                toast.success('تم حذف جميع الطلبات بنجاح');
            } else {
                const errorText = await response.text();
                console.error('❌ Delete all failed:', errorText);
                toast.error('فشل حذف جميع الطلبات');
            }
        } catch (error) {
            console.error('❌ Delete all error:', error);
            toast.error('فشل حذف جميع الطلبات');
        }
    }

    getStatusClass(status) {
        const classes = {
            'Received': 'status-received',
            'Waiting Inspection': 'status-waiting-inspection',
            'Under Maintenance': 'status-under-maintenance',
            'Waiting Parts': 'status-waiting-parts',
            'Ready': 'status-ready',
            'Delivered': 'status-delivered'
        };
        return classes[status] || 'status-received';
    }

    getStatusBackgroundColor(status) {
        const colors = {
            'Received': 'rgba(30, 64, 175, 0.2)',
            'Waiting Inspection': 'rgba(180, 83, 9, 0.2)',
            'Under Maintenance': 'rgba(88, 28, 135, 0.2)',
            'Waiting Parts': 'rgba(127, 29, 29, 0.2)',
            'Ready': 'rgba(5, 150, 105, 0.2)',
            'Delivered': 'rgba(22, 101, 52, 0.2)'
        };
        return colors[status] || 'rgba(30, 64, 175, 0.2)';
    }

    translateStatus(status) {
        const statusMap = {
            'Received': 'تم الاستلام',
            'Waiting Inspection': 'بانتظار الفحص',
            'Under Maintenance': 'تحت الصيانة',
            'Waiting Parts': 'بانتظار قطع الغيار',
            'Ready': 'جاهز للتسليم',
            'Delivered': 'تم التسليم للعميل'
        };
        return statusMap[status] || status;
    }

    translatePriority(priority) {
        const priorityMap = {
            'Low': 'منخفضة',
            'Medium': 'متوسطة',
            'High': 'عالية',
            'Urgent': 'عاجلة'
        };
        return priorityMap[priority] || priority;
    }

    getPriorityClass(priority) {
        const classes = {
            'Low': 'priority-low',
            'Medium': 'priority-medium',
            'High': 'priority-high',
            'Urgent': 'priority-urgent'
        };
        return classes[priority] || 'priority-medium';
    }

    /**
     * Generate report based on selected period and multiple request types
     */
    async generateReport() {
        const reportTypeSingle = document.getElementById('reportTypeSingle');
        const reportTypeBulk = document.getElementById('reportTypeBulk');
        const reportTypeCompany = document.getElementById('reportTypeCompany');
        const reportStartDate = document.getElementById('reportStartDate');
        const reportEndDate = document.getElementById('reportEndDate');

        // Get selected report types
        const selectedTypes = [];
        if (reportTypeSingle && reportTypeSingle.checked) selectedTypes.push('single');
        if (reportTypeBulk && reportTypeBulk.checked) selectedTypes.push('bulk');
        if (reportTypeCompany && reportTypeCompany.checked) selectedTypes.push('company');

        if (selectedTypes.length === 0) {
            toast.warning('الرجاء اختيار نوع واحد على الأقل للتقرير');
            return;
        }

        console.log('📊 Generating report for types:', selectedTypes);

        let allFilteredRequests = [];

        // Filter by date range
        const startDate = reportStartDate ? reportStartDate.value : null;
        const endDate = reportEndDate ? reportEndDate.value : null;

        // Fetch fresh data from API to ensure we get ALL records
        try {
            const apiUrl = '/api';
            const [requestsRes, bulkRequestsRes, companyRequestsRes] = await Promise.all([
                fetch(`${apiUrl}/requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/bulk-requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/company-requests`).then(r => r.json()).catch(() => [])
            ]);

            console.log('📊 Fresh data fetched:');
            console.log('📊 Requests:', requestsRes.length);
            console.log('📊 Bulk requests:', bulkRequestsRes.length);
            console.log('📊 Company requests:', companyRequestsRes.length);

            // Process each selected type
            selectedTypes.forEach(type => {
                let requestsByType;
                if (type === 'bulk') {
                    requestsByType = bulkRequestsRes || [];
                } else if (type === 'company') {
                    requestsByType = companyRequestsRes || [];
                } else {
                    requestsByType = requestsRes || [];
                    // Exclude Hikvision requests from reports
                    requestsByType = requestsByType.filter(r => 
                        (r.requestType !== 'hikvision' && r.request_type !== 'hikvision')
                    );
                }

                // Filter by date range
                let filteredRequests;
                if (startDate && endDate) {
                    filteredRequests = requestsByType.filter(r => {
                        const d = new Date(r.created_at || r.createdAt);
                        const requestDate = d.toISOString().slice(0, 10);
                        return requestDate >= startDate && requestDate <= endDate;
                    });
                } else if (startDate) {
                    filteredRequests = requestsByType.filter(r => {
                        const d = new Date(r.created_at || r.createdAt);
                        return d.toISOString().slice(0, 10) === startDate;
                    });
                } else {
                    // If no date selected, show all
                    filteredRequests = requestsByType;
                }

                // Add type to each request for identification
                filteredRequests = filteredRequests.map(r => ({
                    ...r,
                    reportType: type
                }));

                allFilteredRequests.push(...filteredRequests);
            });
        } catch (error) {
            console.error('Error fetching fresh data:', error);
            toast.error('فشل في جلب البيانات');
            return;
        }

        this.renderReportTable(allFilteredRequests, selectedTypes);
    }

    /**
     * Render report table with support for multiple request types
     */
    renderReportTable(requests, types = ['single']) {
        const container = document.getElementById('reportContainer');
        if (!container) return;

        if (requests.length === 0) {
            container.innerHTML = `
                <div class="glass-card" style="text-align: center; padding: 3rem;">
                    <i class="fas fa-file-excel" style="font-size: 3rem; color: #94a3b8; margin-bottom: 1rem;"></i>
                    <p style="color: #94a3b8;">لا توجد طلبات للفترة المحددة</p>
                </div>
            `;
            return;
        }

        // Build type summary
        const typeSummary = types.map(type => {
            const count = requests.filter(r => r.reportType === type).length;
            const typeName = type === 'single' ? 'عادي' : type === 'bulk' ? 'جملة' : 'شركة';
            return `${typeName}: ${count}`;
        }).join(' | ');

        // For bulk requests, show all device details like single requests
        if (types.includes('bulk')) {
            const deviceRows = [];
            requests.forEach(request => {
                if (request.reportType === 'bulk' && request.devices && request.devices.length > 0) {
                    request.devices.forEach(device => {
                        deviceRows.push({
                            requestNumber: request.requestNumber,
                            customerName: request.customerName,
                            customerPhone: request.customerPhone,
                            laptopBrand: device.laptopBrand,
                            laptopModel: device.laptopModel,
                            serialNumber: device.serialNumber,
                            problemDescription: device.problemDescription,
                            status: device.status,
                            cost: request.cost || 0,
                            technician: request.technician || '—',
                            createdAt: request.createdAt,
                            reportType: 'bulk'
                        });
                    });
                } else if (request.reportType !== 'bulk') {
                    // For non-bulk requests, add as is
                    deviceRows.push({
                        requestNumber: request.requestNumber,
                        customerName: request.fullName || request.customerName,
                        customerPhone: request.phone || request.customerPhone,
                        laptopBrand: request.laptopBrand,
                        laptopModel: request.laptopModel,
                        serialNumber: request.serialNumber,
                        problemDescription: request.problemDescription,
                        status: request.status,
                        cost: request.cost || 0,
                        technician: request.technician || '—',
                        createdAt: request.createdAt,
                        reportType: request.reportType
                    });
                }
            });

            container.innerHTML = `
                <div class="glass-card">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; padding: 1rem; background: rgba(59, 130, 246, 0.1); border-radius: 8px;">
                        <p style="color: var(--text-primary, #1e293b); margin: 0;">
                            <i class="fas fa-info-circle"></i> إجمالي الطلبات: ${deviceRows.length} (${typeSummary})
                        </p>
                    </div>
                    <div style="overflow-x: auto;">
                        <table class="table" style="background: var(--card-bg, rgba(255, 255, 255, 0.05)); color: var(--text-primary, #e2e8f0);">
                            <thead>
                                <tr style="background: var(--table-header-bg, rgba(30, 60, 255, 0.15));">
                                    <th style="color: var(--text-primary, #e2e8f0);">نوع الطلب</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">رقم الطلب</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">اسم العميل</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">الهاتف</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">الجهاز</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">المشكلة</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">الحالة</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">التكلفة</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">الفني</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">التاريخ</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${deviceRows.map(r => `
                                    <tr style="color: var(--text-primary, #e2e8f0);">
                                        <td>
                                            <span style="padding: 0.25rem 0.5rem; border-radius: 4px; font-size: 0.75rem; background: ${
                                                r.reportType === 'single' ? 'rgba(16, 185, 129, 0.2); color: #10b981;' :
                                                r.reportType === 'bulk' ? 'rgba(245, 158, 11, 0.2); color: #f59e0b;' :
                                                'rgba(139, 92, 246, 0.2); color: #8b5cf6;'
                                            };">
                                                ${r.reportType === 'single' ? 'عادي' : r.reportType === 'bulk' ? 'جملة' : 'شركة'}
                                            </span>
                                        </td>
                                        <td style="font-weight: 600; color: var(--text-primary, #e2e8f0);">${r.requestNumber}</td>
                                        <td style="color: var(--text-primary, #e2e8f0);">${r.customerName}</td>
                                        <td dir="ltr" style="color: var(--text-primary, #e2e8f0);">${r.customerPhone}</td>
                                        <td style="color: var(--text-primary, #e2e8f0);">${r.laptopBrand} ${r.laptopModel || ''}</td>
                                        <td style="max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary, #e2e8f0);">${r.problemDescription}</td>
                                        <td><span class="status-badge ${this.getStatusClass(r.status)}">${this.translateStatus(r.status)}</span></td>
                                        <td style="color: var(--text-primary, #e2e8f0);">${r.cost > 0 ? Utils.formatCurrency(r.cost) : '—'}</td>
                                        <td style="color: var(--text-primary, #e2e8f0);">${r.technician}</td>
                                        <td style="color: var(--text-primary, #e2e8f0);">${Utils.formatDate(r.createdAt)}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                    <div style="margin-top: 1rem; padding: 1rem; background: rgba(59, 130, 246, 0.1); border-radius: 8px;">
                        <strong style="color: var(--text-primary, #1e293b);">إجمالي الطلبات:</strong> ${deviceRows.length}
                    </div>
                </div>
            `;
        } else {
            // Single requests and mixed types - apply dashboard style
            container.innerHTML = `
                <div class="glass-card">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; padding: 1rem; background: rgba(59, 130, 246, 0.1); border-radius: 8px;">
                        <p style="color: var(--text-primary, #1e293b); margin: 0;">
                            <i class="fas fa-info-circle"></i> إجمالي الطلبات: ${requests.length} (${typeSummary})
                        </p>
                    </div>
                    <div class="table-container" style="overflow-x: auto;">
                        <table class="table" style="min-width: 1000px; background: var(--card-bg, rgba(255, 255, 255, 0.05)); color: var(--text-primary, #e2e8f0);">
                            <thead>
                                <tr style="background: var(--table-header-bg, rgba(30, 60, 255, 0.15));">
                                    <th style="color: var(--text-primary, #e2e8f0);">نوع الطلب</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">رقم الطلب</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">اسم العميل</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">الهاتف</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">الجهاز</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">المشكلة</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">الحالة</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">التكلفة</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">الفني</th>
                                    <th style="color: var(--text-primary, #e2e8f0);">التاريخ</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${requests.map(r => `
                                    <tr style="transition: background-color 0.2s; color: var(--text-primary, #e2e8f0);">
                                        <td>
                                            <span style="padding: 0.25rem 0.5rem; border-radius: 4px; font-size: 0.75rem; background: ${
                                                r.reportType === 'single' ? 'rgba(16, 185, 129, 0.2); color: #10b981;' :
                                                r.reportType === 'bulk' ? 'rgba(245, 158, 11, 0.2); color: #f59e0b;' :
                                                'rgba(139, 92, 246, 0.2); color: #8b5cf6;'
                                            };">
                                                ${r.reportType === 'single' ? 'عادي' : r.reportType === 'bulk' ? 'جملة' : 'شركة'}
                                            </span>
                                        </td>
                                        <td style="font-weight: 600; color: var(--accent-blue, #3b82f6);">${r.requestNumber}</td>
                                        <td style="color: var(--text-primary, #e2e8f0);">${r.fullName || r.customerName}</td>
                                        <td dir="ltr" style="color: var(--text-primary, #e2e8f0);">${r.phone || r.customerPhone}</td>
                                        <td style="color: var(--text-primary, #e2e8f0);">${r.laptopBrand} ${r.laptopModel || ''}</td>
                                        <td style="max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary, #e2e8f0);">${r.problemDescription}</td>
                                        <td><span class="status-badge ${this.getStatusClass(r.status)}">${this.translateStatus(r.status)}</span></td>
                                        <td style="color: var(--text-primary, #e2e8f0);">${r.cost > 0 ? Utils.formatCurrency(r.cost) : '—'}</td>
                                        <td style="color: var(--text-primary, #e2e8f0);">${r.technician || '—'}</td>
                                        <td style="color: var(--text-primary, #e2e8f0);">${Utils.formatDate(r.createdAt)}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                    <div style="margin-top: 1rem; padding: 1rem; background: rgba(59, 130, 246, 0.1); border-radius: 8px;">
                        <strong style="color: var(--text-primary, #1e293b);">إجمالي الطلبات:</strong> ${requests.length}
                    </div>
                </div>
            `;
        }
    }

    /**
     * Generate weekly report - separate sections for each request type
     */
    async generateWeeklyReport() {
        const reportTypeSingle = document.getElementById('reportTypeSingle');
        const reportTypeBulk = document.getElementById('reportTypeBulk');
        const reportTypeCompany = document.getElementById('reportTypeCompany');
        const reportStartDate = document.getElementById('reportStartDate');
        const reportEndDate = document.getElementById('reportEndDate');

        // Get selected report types
        const selectedTypes = [];
        if (reportTypeSingle && reportTypeSingle.checked) selectedTypes.push('single');
        if (reportTypeBulk && reportTypeBulk.checked) selectedTypes.push('bulk');
        if (reportTypeCompany && reportTypeCompany.checked) selectedTypes.push('company');

        if (selectedTypes.length === 0) {
            toast.warning('الرجاء اختيار نوع واحد على الأقل للتقرير');
            return;
        }

        console.log('📊 Generating weekly report for types:', selectedTypes);

        // Automatically calculate last 7 days
        const today = new Date();
        const lastWeek = new Date(today);
        lastWeek.setDate(today.getDate() - 6); // Last 7 days (including today)

        const startDate = lastWeek.toISOString().slice(0, 10);
        const endDate = today.toISOString().slice(0, 10);

        console.log('📊 Weekly report date range:', startDate, 'to', endDate);

        // Fetch fresh data from API
        try {
            const apiUrl = '/api';
            const [requestsRes, bulkRequestsRes, companyRequestsRes] = await Promise.all([
                fetch(`${apiUrl}/requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/bulk-requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/company-requests`).then(r => r.json()).catch(() => [])
            ]);

            console.log('📊 Fresh data fetched for weekly report:');
            console.log('📊 Requests:', requestsRes.length);
            console.log('📊 Bulk requests:', bulkRequestsRes.length);
            console.log('📊 Company requests:', companyRequestsRes.length);

            // Generate separate report for each type
            let reportHTML = '';

            for (const type of selectedTypes) {
                let requestsByType;
                let typeName;
                let tableHeaders;

                if (type === 'bulk') {
                    requestsByType = bulkRequestsRes || [];
                    typeName = 'طلبات الجملة';
                    tableHeaders = `
                        <th>رقم الطلب</th>
                        <th>اسم العميل</th>
                        <th>رقم الهاتف</th>
                        <th>عدد الأجهزة</th>
                        <th>الحالة</th>
                        <th>المسجل</th>
                        <th>التاريخ</th>
                    `;
                } else if (type === 'company') {
                    requestsByType = companyRequestsRes || [];
                    typeName = 'طلبات موظفي الشركات';
                    tableHeaders = `
                        <th>رقم الطلب</th>
                        <th>اسم الشركة</th>
                        <th>اسم الموظف</th>
                        <th>رقم الهاتف</th>
                        <th>الماركة</th>
                        <th>الحالة</th>
                        <th>المسجل</th>
                        <th>التاريخ</th>
                    `;
                } else {
                    requestsByType = requestsRes || [];
                    // Exclude Hikvision requests
                    requestsByType = requestsByType.filter(r => 
                        (r.requestType !== 'hikvision' && r.request_type !== 'hikvision')
                    );
                    typeName = 'الطلبات العادية';
                    tableHeaders = `
                        <th>رقم الطلب</th>
                        <th>اسم العميل</th>
                        <th>رقم الهاتف</th>
                        <th>الماركة</th>
                        <th>الموديل</th>
                        <th>المشكلة</th>
                        <th>الحالة</th>
                        <th>المسجل</th>
                        <th>التاريخ</th>
                    `;
                }

                // Filter by date range (always use last 7 days for weekly report)
                let filteredRequests = requestsByType.filter(r => {
                    const d = new Date(r.created_at || r.createdAt);
                    const requestDate = d.toISOString().slice(0, 10);
                    return requestDate >= startDate && requestDate <= endDate;
                });

                // Sort by date descending
                filteredRequests.sort((a, b) => {
                    const dateA = new Date(a.created_at || a.createdAt);
                    const dateB = new Date(b.created_at || b.createdAt);
                    return dateB - dateA;
                });

                // Generate table rows
                let tableRows = '';
                if (filteredRequests.length === 0) {
                    tableRows = `<tr><td colspan="${tableHeaders.split('</th>').length}" style="text-align:center; padding:2rem;">لا توجد بيانات</td></tr>`;
                } else {
                    if (type === 'bulk') {
                        tableRows = filteredRequests.map(r => `
                            <tr>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.requestNumber || r.request_number || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.customerName || r.customer_name || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.phone || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.devices ? r.devices.length : 0}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${this.translateStatus(r.status)}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.recordedBy || r.recorded_by || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${Utils.formatDate(r.created_at || r.createdAt)}</td>
                            </tr>
                        `).join('');
                    } else if (type === 'company') {
                        tableRows = filteredRequests.map(r => `
                            <tr>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.requestNumber || r.request_number || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.companyName || r.company_name || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.employeeName || r.employee_name || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.phone || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.laptopBrand || r.laptop_brand || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${this.translateStatus(r.status)}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.recordedBy || r.recorded_by || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${Utils.formatDate(r.created_at || r.createdAt)}</td>
                            </tr>
                        `).join('');
                    } else {
                        tableRows = filteredRequests.map(r => `
                            <tr>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.requestNumber || r.request_number || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.customerName || r.customer_name || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.phone || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.laptopBrand || r.laptop_brand || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.laptopModel || r.laptop_model || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${(r.problemDescription || r.problem_description || '—').substring(0, 50)}${(r.problemDescription || r.problem_description || '').length > 50 ? '...' : ''}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${this.translateStatus(r.status)}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${r.recordedBy || r.recorded_by || '—'}</td>
                                <td style="color: var(--text-primary, #e2e8f0);">${Utils.formatDate(r.created_at || r.createdAt)}</td>
                            </tr>
                        `).join('');
                    }
                }

                // Add section for this type
                reportHTML += `
                    <div class="glass-card" style="margin-bottom: 2rem;">
                        <div style="padding: 1.5rem; background: linear-gradient(135deg, rgba(59, 130, 246, 0.2), rgba(37, 99, 235, 0.1)); border-bottom: 2px solid #3b82f6; border-radius: 8px 8px 0 0;">
                            <h3 style="color: #3b82f6; margin: 0; font-size: 1.25rem;">
                                <i class="fas fa-file-alt"></i> ${typeName}
                            </h3>
                            <div style="margin-top: 0.5rem; display: flex; gap: 1rem; flex-wrap: wrap;">
                                <span style="color: var(--text-primary, #1e293b); font-size: 0.875rem;">
                                    <strong>إجمالي الطلبات:</strong> ${filteredRequests.length}
                                </span>
                                <span style="color: var(--text-primary, #1e293b); font-size: 0.875rem;">
                                    <strong>المدة:</strong> آخر 7 أيام (${startDate} إلى ${endDate})
                                </span>
                            </div>
                        </div>
                        <div style="overflow-x: auto;">
                            <table style="width: 100%; border-collapse: collapse;">
                                <thead>
                                    <tr style="background: rgba(59, 130, 246, 0.1);">
                                        ${tableHeaders}
                                    </tr>
                                </thead>
                                <tbody>
                                    ${tableRows}
                                </tbody>
                            </table>
                        </div>
                    </div>
                `;
            }

            const container = document.getElementById('reportContainer');
            if (container) {
                container.innerHTML = reportHTML;
            }

            toast.success('تم إنشاء التقارير الأسبوعية بنجاح');
        } catch (error) {
            console.error('Error generating weekly report:', error);
            toast.error('فشل في إنشاء التقارير الأسبوعية');
        }
    }

    /**
     * Export weekly report as Excel (last 7 days only)
     */
    async exportWeeklyReport() {
        const reportTypeSingle = document.getElementById('reportTypeSingle');
        const reportTypeBulk = document.getElementById('reportTypeBulk');
        const reportTypeCompany = document.getElementById('reportTypeCompany');

        // Get selected report types
        const selectedTypes = [];
        if (reportTypeSingle && reportTypeSingle.checked) selectedTypes.push('single');
        if (reportTypeBulk && reportTypeBulk.checked) selectedTypes.push('bulk');
        if (reportTypeCompany && reportTypeCompany.checked) selectedTypes.push('company');

        if (selectedTypes.length === 0) {
            toast.warning('الرجاء اختيار نوع واحد على الأقل للتقرير');
            return;
        }

        console.log('📊 Exporting weekly report for types:', selectedTypes);

        // Automatically calculate last 7 days
        const today = new Date();
        const lastWeek = new Date(today);
        lastWeek.setDate(today.getDate() - 6); // Last 7 days (including today)

        const startDate = lastWeek.toISOString().slice(0, 10);
        const endDate = today.toISOString().slice(0, 10);

        console.log('📊 Weekly Excel report date range:', startDate, 'to', endDate);

        let allFilteredRequests = [];

        // Fetch fresh data from API
        try {
            const apiUrl = '/api';
            const [requestsRes, bulkRequestsRes, companyRequestsRes] = await Promise.all([
                fetch(`${apiUrl}/requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/bulk-requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/company-requests`).then(r => r.json()).catch(() => [])
            ]);

            // Process each selected type
            selectedTypes.forEach(type => {
                let requestsByType;
                if (type === 'bulk') {
                    requestsByType = bulkRequestsRes || [];
                } else if (type === 'company') {
                    requestsByType = companyRequestsRes || [];
                } else {
                    requestsByType = requestsRes || [];
                    // Exclude Hikvision requests
                    requestsByType = requestsByType.filter(r =>
                        (r.requestType !== 'hikvision' && r.request_type !== 'hikvision')
                    );
                }

                // Filter by last 7 days only
                let filteredRequests = requestsByType.filter(r => {
                    const d = new Date(r.created_at || r.createdAt);
                    const requestDate = d.toISOString().slice(0, 10);
                    return requestDate >= startDate && requestDate <= endDate;
                });

                // Add type to each request for identification
                filteredRequests = filteredRequests.map(r => ({
                    ...r,
                    reportType: type
                }));

                allFilteredRequests.push(...filteredRequests);
            });

            // Export to Excel using the reusable function
            this.exportToExcel(allFilteredRequests, selectedTypes, startDate, endDate, true);
        } catch (error) {
            console.error('Error exporting weekly report:', error);
            toast.error('فشل في تصدير التقرير الأسبوعي');
        }
    }

    /**
     * Render daily report table (legacy - for backward compatibility)
     */
    renderDailyReport() {
        this.generateReport();
    }

    /**
     * Export daily report as Excel with support for multiple request types
     */
    async exportDailyReport() {
        const reportTypeSingle = document.getElementById('reportTypeSingle');
        const reportTypeBulk = document.getElementById('reportTypeBulk');
        const reportTypeCompany = document.getElementById('reportTypeCompany');
        const reportStartDate = document.getElementById('reportStartDate');
        const reportEndDate = document.getElementById('reportEndDate');

        // Get selected report types
        const selectedTypes = [];
        if (reportTypeSingle && reportTypeSingle.checked) selectedTypes.push('single');
        if (reportTypeBulk && reportTypeBulk.checked) selectedTypes.push('bulk');
        if (reportTypeCompany && reportTypeCompany.checked) selectedTypes.push('company');

        if (selectedTypes.length === 0) {
            toast.warning('الرجاء اختيار نوع واحد على الأقل للتقرير');
            return;
        }

        console.log('📊 Exporting report for types:', selectedTypes);

        let allFilteredRequests = [];

        // Filter by date range
        const startDate = reportStartDate ? reportStartDate.value : null;
        const endDate = reportEndDate ? reportEndDate.value : null;

        // Fetch fresh data from API to ensure we get ALL records
        try {
            const apiUrl = '/api';
            const [requestsRes, bulkRequestsRes, companyRequestsRes] = await Promise.all([
                fetch(`${apiUrl}/requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/bulk-requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/company-requests`).then(r => r.json()).catch(() => [])
            ]);

            console.log('📊 Fresh data fetched for Excel:');
            console.log('📊 Requests:', requestsRes.length);
            console.log('📊 Bulk requests:', bulkRequestsRes.length);
            console.log('📊 Company requests:', companyRequestsRes.length);

            // Process each selected type
            selectedTypes.forEach(type => {
                let requestsByType;
                if (type === 'bulk') {
                    requestsByType = bulkRequestsRes || [];
                } else if (type === 'company') {
                    requestsByType = companyRequestsRes || [];
                } else {
                    requestsByType = requestsRes || [];
                    // Exclude Hikvision requests from reports
                    requestsByType = requestsByType.filter(r => 
                        (r.requestType !== 'hikvision' && r.request_type !== 'hikvision')
                    );
                }

                // Filter by date range
                let filteredRequests;
                if (startDate && endDate) {
                    filteredRequests = requestsByType.filter(r => {
                        const d = new Date(r.created_at || r.createdAt);
                        const requestDate = d.toISOString().slice(0, 10);
                        return requestDate >= startDate && requestDate <= endDate;
                    });
                } else if (startDate) {
                    filteredRequests = requestsByType.filter(r => {
                        const d = new Date(r.created_at || r.createdAt);
                        return d.toISOString().slice(0, 10) === startDate;
                    });
                } else {
                    // If no date selected, show all
                    filteredRequests = requestsByType;
                }

                // Add type to each request for identification
                filteredRequests = filteredRequests.map(r => ({
                    ...r,
                    reportType: type
                }));

                allFilteredRequests.push(...filteredRequests);
            });
        } catch (error) {
            console.error('Error fetching fresh data:', error);
            toast.error('فشل في جلب البيانات');
            return;
        }

        // Export to Excel using the reusable function
        this.exportToExcel(allFilteredRequests, selectedTypes, startDate, endDate, false);
    }

    /**
     * Export data to Excel (reusable function)
     * @param {Array} requests - Array of requests to export
     * @param {Array} types - Array of selected types
     * @param {String} startDate - Start date
     * @param {String} endDate - End date
     * @param {Boolean} isWeekly - Whether this is a weekly report
     */
    exportToExcel(requests, types, startDate, endDate, isWeekly = false) {
        if (requests.length === 0) {
            toast.error('لا توجد طلبات في الفترة المحددة');
            return;
        }

        // Build type summary
        const typeSummary = types.map(type => {
            const count = requests.filter(r => r.reportType === type).length;
            const typeName = type === 'single' ? 'عادي' : type === 'bulk' ? 'جملة' : 'شركة';
            return `${typeName}: ${count}`;
        }).join(' | ');

        console.log('📊 Total requests for export:', requests.length);
        console.log('📊 Type summary:', typeSummary);

        let fileName = isWeekly ? `تقرير_أسبوعي_${startDate}_${endDate}` : 'تقرير_شامل';

        // Build filename based on date range
        if (!isWeekly && startDate && endDate) {
            fileName = `تقرير_شامل_${startDate}_${endDate}`;
        } else if (!isWeekly && startDate) {
            fileName = `تقرير_شامل_${startDate}`;
        }

        // Process data for Excel
        let excelData = [];
        let rowIndex = 1;

        requests.forEach(r => {
            const typeName = r.reportType === 'single' ? 'عادي' : r.reportType === 'bulk' ? 'جملة' : 'شركة';

            if (r.reportType === 'bulk' && r.devices && r.devices.length > 0) {
                // For bulk requests, export each device separately
                r.devices.forEach(device => {
                    excelData.push({
                        '#': rowIndex++,
                        'نوع الطلب': typeName,
                        'رقم الطلب': r.requestNumber,
                        'اسم العميل': r.customerName,
                        'الهاتف': r.customerPhone,
                        'الجهاز': `${device.laptopBrand}${device.laptopModel ? ' ' + device.laptopModel : ''}`,
                        'الرقم التسلسلي': device.serialNumber || '—',
                        'المشكلة': device.problemDescription,
                        'الحالة': this.translateStatus(device.status),
                        'التكلفة': r.cost > 0 ? r.cost : 0,
                        'الفني': r.technician || '—',
                        'تاريخ الطلب': Utils.formatDate(r.createdAt)
                    });
                });
            } else {
                // For single and company requests
                excelData.push({
                    '#': rowIndex++,
                    'نوع الطلب': typeName,
                    'رقم الطلب': r.requestNumber,
                    'اسم العميل': r.fullName || r.customerName,
                    'الهاتف': r.phone || r.customerPhone,
                    'الجهاز': `${r.laptopBrand || r.laptop_brand}${r.laptopModel || r.laptop_model ? ' ' + (r.laptopModel || r.laptop_model) : ''}`,
                    'الرقم التسلسلي': r.serialNumber || r.serial_number || '—',
                    'المشكلة': r.problemDescription || r.problem_description,
                    'الحالة': this.translateStatus(r.status),
                    'التكلفة': r.cost > 0 ? r.cost : 0,
                    'الفني': r.technician || '—',
                    'تاريخ الطلب': Utils.formatDate(r.createdAt)
                });
            }
        });

        // Create worksheet
        const ws = XLSX.utils.json_to_sheet(excelData);

        // Set column widths
        ws['!cols'] = [
            { wch: 8 },   // #
            { wch: 12 },  // نوع الطلب
            { wch: 18 },  // رقم الطلب
            { wch: 25 },  // اسم العميل
            { wch: 15 },  // الهاتف
            { wch: 25 },  // الجهاز
            { wch: 25 },  // الرقم التسلسلي
            { wch: 30 },  // المشكلة
            { wch: 15 },  // الحالة
            { wch: 12 },  // التكلفة
            { wch: 15 },  // الفني
            { wch: 15 }   // تاريخ الطلب
        ];

        // Create workbook
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, isWeekly ? 'التقرير الأسبوعي' : 'التقرير الشامل');

        // Download file
        XLSX.writeFile(wb, `${fileName}.xlsx`);

        toast.success(`تم تحميل ${excelData.length} سجل في ملف Excel بنجاح (${typeSummary})`);
    }

    /**
     * Check for duplicate serial numbers across all request types
     */
    /**
     * Render the duplicate serials section using the existing check
     */
    renderDuplicateSerials() {
        const container = document.getElementById('duplicateSerialsContainer');
        if (container) {
            container.innerHTML = '<div style="text-align:center; padding:2rem;"><i class="fas fa-spinner fa-spin" style="font-size:2rem; color:#3b82f6;"></i><p style="margin-top:1rem;">جاري فحص الأرقام التسلسلية...</p></div>';
        }
        this.checkDuplicateSerials();
    }

    async checkDuplicateSerials() {
        try {
            const container = document.getElementById('duplicateSerialsContainer');
            if (!container) return;

            container.innerHTML = '<div style="text-align:center; padding:2rem;"><i class="fas fa-spinner fa-spin" style="font-size:2rem; color:#3b82f6;"></i><p style="margin-top:1rem;">جاري فحص الأرقام التسلسلية...</p></div>';

            // Fetch all requests
            const apiUrl = '/api';
            const [requestsRes, bulkRequestsRes, companyRequestsRes] = await Promise.all([
                fetch(`${apiUrl}/requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/bulk-requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/company-requests`).then(r => r.json()).catch(() => [])
            ]);

            // Collect all serial numbers with their info
            const serialMap = new Map();

            // Process normal requests
            requestsRes.forEach(req => {
                const serial = req.serialNumber || req.serial_number;
                if (serial && serial.trim()) {
                    const key = serial.trim().toLowerCase();
                    if (!serialMap.has(key)) {
                        serialMap.set(key, []);
                    }
                    serialMap.get(key).push({
                        type: 'عادي',
                        requestId: req.id,
                        requestNumber: req.requestNumber || req.request_number,
                        customerName: req.fullName || req.customerName,
                        phone: req.phone,
                        laptopBrand: req.laptopBrand || req.laptop_brand,
                        laptopModel: req.laptopModel || req.laptop_model,
                        serial: serial.trim(),
                        status: req.status,
                        createdAt: req.created_at || req.createdAt
                    });
                }
            });

            // Process bulk requests (each device)
            bulkRequestsRes.forEach(req => {
                if (req.devices && req.devices.length > 0) {
                    req.devices.forEach((device, index) => {
                        const serial = device.serialNumber || device.serial_number;
                        if (serial && serial.trim()) {
                            const key = serial.trim().toLowerCase();
                            if (!serialMap.has(key)) {
                                serialMap.set(key, []);
                            }
                            serialMap.get(key).push({
                                type: 'جملة',
                                requestId: req.id,
                                requestNumber: req.requestNumber,
                                customerName: req.customerName,
                                phone: req.customerPhone,
                                laptopBrand: device.laptopBrand,
                                laptopModel: device.laptopModel,
                                serial: serial.trim(),
                                status: device.status,
                                deviceIndex: index,
                                createdAt: req.created_at || req.createdAt
                            });
                        }
                    });
                }
            });

            // Process company requests
            companyRequestsRes.forEach(req => {
                const serial = req.serialNumber || req.serial_number;
                if (serial && serial.trim()) {
                    const key = serial.trim().toLowerCase();
                    if (!serialMap.has(key)) {
                        serialMap.set(key, []);
                    }
                    serialMap.get(key).push({
                        type: 'شركة',
                        requestId: req.id,
                        requestNumber: req.requestNumber || req.request_number,
                        customerName: req.companyName || req.company_name,
                        phone: req.phone,
                        laptopBrand: req.laptopBrand || req.laptop_brand,
                        laptopModel: req.laptopModel || req.laptop_model,
                        serial: serial.trim(),
                        status: req.status,
                        createdAt: req.created_at || req.createdAt
                    });
                }
            });

            // Find duplicates
            const duplicates = [];
            serialMap.forEach((items, serial) => {
                if (items.length > 1) {
                    duplicates.push({ serial, items });
                }
            });

            // Sort by serial
            duplicates.sort((a, b) => a.serial.localeCompare(b.serial));

            // Display results
            if (duplicates.length === 0) {
                container.innerHTML = `
                    <div class="glass-card" style="text-align:center; padding:3rem;">
                        <i class="fas fa-check-circle" style="font-size:3rem; color:#10b981; margin-bottom:1rem;"></i>
                        <h3 style="color:#10b981; margin-bottom:0.5rem;">لا توجد أرقام متكررة</h3>
                        <p style="color:#94a3b8;">جميع الأرقام التسلسلية فريدة</p>
                    </div>
                `;
                toast.success('لا توجد أرقام متكررة');
                return;
            }

            // Render duplicates table
            let html = `
                <div class="glass-card" style="background:rgba(255,255,255,0.95);">
                    <div style="padding:1.5rem; background: linear-gradient(135deg, rgba(239, 68, 68, 0.2), rgba(220, 38, 38, 0.1)); border-bottom: 2px solid #ef4444; border-radius: 8px 8px 0 0;">
                        <h3 style="color:#000000; margin:0;">
                            <i class="fas fa-exclamation-triangle"></i> تم العثور على ${duplicates.length} رقم متكرر
                        </h3>
                    </div>
                    <div style="overflow-x:auto;">
                        <table style="width:100%; border-collapse:collapse;">
                            <thead>
                                <tr style="background:rgba(239, 68, 68, 0.1);">
                                    <th style="padding:1rem; text-align:right; color:#000000;">الرقم التسلسلي</th>
                                    <th style="padding:1rem; text-align:right; color:#000000;">عدد التكرارات</th>
                                    <th style="padding:1rem; text-align:right; color:#000000;">التفاصيل</th>
                                    <th style="padding:1rem; text-align:right; color:#000000;">الإجراءات</th>
                                </tr>
                            </thead>
                            <tbody>
            `;

            duplicates.forEach(dup => {
                html += `
                    <tr style="border-bottom:1px solid rgba(239, 68, 68, 0.2);">
                        <td style="padding:1rem; color:#ef4444; font-weight:600; font-family:monospace; font-size:1.1rem;">${dup.serial}</td>
                        <td style="padding:1rem; color:#000000; font-weight:600;">${dup.items.length}</td>
                        <td style="padding:1rem;">
                            <div style="max-height:200px; overflow-y:auto;">
                                ${dup.items.map(item => `
                                    <div style="padding:0.5rem; background:rgba(255,255,255,0.9); border:1px solid rgba(0,0,0,0.1); border-radius:4px; margin-bottom:0.5rem; font-size:0.875rem;">
                                        <div style="color:#000000;"><strong>النوع:</strong> ${item.type}</div>
                                        <div style="color:#000000;"><strong>رقم الطلب:</strong> ${item.requestNumber}</div>
                                        <div style="color:#000000;"><strong>العميل:</strong> ${item.customerName || '—'}</div>
                                        <div style="color:#000000;"><strong>الماركة:</strong> ${item.laptopBrand} ${item.laptopModel}</div>
                                        <div style="color:#000000;"><strong>الرقم التسلسلي:</strong> <span style="color:#ef4444; font-weight:600; font-family:monospace;">${item.serial}</span></div>
                                        <div style="color:#000000;"><strong>الحالة:</strong> ${this.translateStatus(item.status)}</div>
                                    </div>
                                `).join('')}
                            </div>
                        </td>
                        <td style="padding:1rem;">
                            <button class="btn btn-danger" onclick="adminManager.showDuplicateDetails('${dup.serial}')" style="padding:0.5rem 1rem; font-size:0.875rem;">
                                <i class="fas fa-edit"></i> تعديل/حذف
                            </button>
                        </td>
                    </tr>
                `;
            });

            html += `
                            </tbody>
                        </table>
                    </div>
                </div>
            `;

            container.innerHTML = html;
            toast.warning(`تم العثور على ${duplicates.length} رقم متكرر`);
        } catch (error) {
            console.error('Error checking duplicate serials:', error);
            toast.error('فشل في فحص الأرقام المتكررة');
        }
    }

    /**
     * Show details for a duplicate serial and allow editing/deleting
     */
    async showDuplicateDetails(serial) {
        try {
            // Fetch all requests again to get fresh data
            const apiUrl = '/api';
            const [requestsRes, bulkRequestsRes, companyRequestsRes] = await Promise.all([
                fetch(`${apiUrl}/requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/bulk-requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/company-requests`).then(r => r.json()).catch(() => [])
            ]);

            // Find all items with this serial
            const items = [];

            // Process normal requests
            requestsRes.forEach(req => {
                const reqSerial = req.serialNumber || req.serial_number;
                if (reqSerial && reqSerial.trim().toLowerCase() === serial.toLowerCase()) {
                    items.push({
                        type: 'عادي',
                        requestId: req.id,
                        requestNumber: req.requestNumber || req.request_number,
                        customerName: req.fullName || req.customerName,
                        phone: req.phone,
                        laptopBrand: req.laptopBrand || req.laptop_brand,
                        laptopModel: req.laptopModel || req.laptop_model,
                        serial: reqSerial.trim(),
                        status: req.status,
                        createdAt: req.created_at || req.createdAt,
                        endpoint: 'requests'
                    });
                }
            });

            // Process bulk requests
            bulkRequestsRes.forEach(req => {
                if (req.devices && req.devices.length > 0) {
                    req.devices.forEach((device, index) => {
                        const devSerial = device.serialNumber || device.serial_number;
                        if (devSerial && devSerial.trim().toLowerCase() === serial.toLowerCase()) {
                            items.push({
                                type: 'جملة',
                                requestId: req.id,
                                requestNumber: req.requestNumber,
                                customerName: req.customerName,
                                phone: req.customerPhone,
                                laptopBrand: device.laptopBrand,
                                laptopModel: device.laptopModel,
                                serial: devSerial.trim(),
                                status: device.status,
                                deviceIndex: index,
                                createdAt: req.created_at || req.createdAt,
                                endpoint: 'bulk-requests'
                            });
                        }
                    });
                }
            });

            // Process company requests
            companyRequestsRes.forEach(req => {
                const reqSerial = req.serialNumber || req.serial_number;
                if (reqSerial && reqSerial.trim().toLowerCase() === serial.toLowerCase()) {
                    items.push({
                        type: 'شركة',
                        requestId: req.id,
                        requestNumber: req.requestNumber || req.request_number,
                        customerName: req.companyName || req.company_name,
                        phone: req.phone,
                        laptopBrand: req.laptopBrand || req.laptop_brand,
                        laptopModel: req.laptopModel || req.laptop_model,
                        serial: reqSerial.trim(),
                        status: req.status,
                        createdAt: req.created_at || req.createdAt,
                        endpoint: 'company-requests'
                    });
                }
            });

            // Create modal content
            const modal = document.createElement('div');
            modal.style.cssText = `
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: rgba(0, 0, 0, 0.8);
                display: flex;
                justify-content: center;
                align-items: center;
                z-index: 10000;
            `;

            const modalContent = document.createElement('div');
            modalContent.style.cssText = `
                background: rgba(255, 255, 255, 0.98);
                backdrop-filter: blur(20px);
                border: 2px solid #ef4444;
                border-radius: 12px;
                padding: 2rem;
                max-width: 800px;
                max-height: 80vh;
                overflow-y: auto;
                width: 90%;
            `;

            let itemsHTML = items.map((item, index) => `
                <div class="glass-card" style="margin-bottom:1rem; border:1px solid rgba(239, 68, 68, 0.3); background:rgba(255,255,255,0.9);">
                    <div style="padding:1rem;">
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
                            <h4 style="margin:0; color:#000000;">${item.type} - ${item.requestNumber}</h4>
                            <span style="font-size:0.875rem; color:#000000;">${Utils.formatDate(item.createdAt)}</span>
                        </div>
                        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:0.5rem; margin-bottom:1rem;">
                            <div style="color:#000000;"><strong>العميل:</strong> ${item.customerName || '—'}</div>
                            <div style="color:#000000;"><strong>الهاتف:</strong> ${item.phone}</div>
                            <div style="color:#000000;"><strong>الماركة:</strong> ${item.laptopBrand}</div>
                            <div style="color:#000000;"><strong>الموديل:</strong> ${item.laptopModel}</div>
                            <div style="color:#000000;"><strong>الحالة:</strong> ${this.translateStatus(item.status)}</div>
                        </div>
                        <div style="display:flex; gap:0.5rem; align-items:center; margin-bottom:1rem;">
                            <label style="color:#000000; font-weight:600;"><strong>الرقم التسلسلي:</strong></label>
                            <input type="text" id="edit-serial-${index}" value="${item.serial}" style="flex:1; padding:0.5rem; border:1px solid #ef4444; border-radius:4px; background:rgba(255,255,255,0.95); color:#ef4444; font-weight:600; font-family:monospace; font-size:1.1rem;">
                        </div>
                        <div style="display:flex; gap:0.5rem;">
                            <button class="btn btn-success" onclick="adminManager.updateSerialNumber('${item.endpoint}', ${item.requestId}, ${item.deviceIndex || 'null'}, document.getElementById('edit-serial-${index}').value, '${serial}')" style="padding:0.5rem 1rem; font-size:0.875rem;">
                                <i class="fas fa-save"></i> حفظ التغيير
                            </button>
                            <button class="btn btn-danger" onclick="adminManager.clearSerialNumber('${item.endpoint}', ${item.requestId}, ${item.deviceIndex || 'null'}, '${serial}')" style="padding:0.5rem 1rem; font-size:0.875rem;">
                                <i class="fas fa-eraser"></i> مسح الرقم
                            </button>
                        </div>
                    </div>
                </div>
            `).join('');

            modalContent.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1.5rem;">
                    <h3 style="margin:0; color:#000000;">
                        <i class="fas fa-exclamation-triangle"></i> تعديل الرقم التسلسلي: <span style="color:#ef4444; font-weight:600; font-family:monospace;">${serial}</span>
                    </h3>
                    <button onclick="this.closest('div[style*=fixed]').remove()" style="background:none; border:none; color:#000000; font-size:1.5rem; cursor:pointer;">&times;</button>
                </div>
                <p style="color:#000000; margin-bottom:1rem;">عدد التكرارات: <span style="color:#ef4444; font-weight:600;">${items.length}</span></p>
                ${itemsHTML}
            `;

            modal.appendChild(modalContent);
            document.body.appendChild(modal);

            // Close on click outside
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    modal.remove();
                }
            });
        } catch (error) {
            console.error('Error showing duplicate details:', error);
            toast.error('فشل في عرض التفاصيل');
        }
    }

    /**
     * Update serial number for a specific request/device
     */
    async updateSerialNumber(endpoint, requestId, deviceIndex, newSerial, oldSerial) {
        try {
            if (!newSerial || !newSerial.trim()) {
                toast.warning('الرجاء إدخال رقم تسلسلي صحيح');
                return;
            }

            let url = `/api/${endpoint}/${requestId}`;
            let payload = {};

            if (endpoint === 'bulk-requests' && deviceIndex !== null) {
                // For bulk requests, update specific device
                const response = await fetch(url);
                const bulkRequest = await response.json();
                bulkRequest.devices[deviceIndex].serialNumber = newSerial.trim();
                payload = { devices: bulkRequest.devices };
            } else {
                // For normal and company requests
                payload = { serialNumber: newSerial.trim() };
            }

            const updateResponse = await fetch(url, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!updateResponse.ok) throw new Error('Failed to update serial');

            toast.success('تم تحديث الرقم التسلسلي بنجاح');

            // Close modal and refresh
            document.querySelector('div[style*="fixed"]')?.remove();
            this.checkDuplicateSerials();
        } catch (error) {
            console.error('Error updating serial:', error);
            toast.error('فشل في تحديث الرقم التسلسلي');
        }
    }

    /**
     * Clear serial number for a specific request/device
     */
    async clearSerialNumber(endpoint, requestId, deviceIndex, oldSerial) {
        if (!confirm('هل أنت متأكد من مسح هذا الرقم التسلسلي؟')) return;

        try {
            let url = `/api/${endpoint}/${requestId}`;
            let payload = {};

            if (endpoint === 'bulk-requests' && deviceIndex !== null) {
                // For bulk requests, clear specific device serial
                const response = await fetch(url);
                const bulkRequest = await response.json();
                bulkRequest.devices[deviceIndex].serialNumber = '';
                payload = { devices: bulkRequest.devices };
            } else {
                // For normal and company requests
                payload = { serialNumber: '' };
            }

            const updateResponse = await fetch(url, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!updateResponse.ok) throw new Error('Failed to clear serial');

            toast.success('تم مسح الرقم التسلسلي بنجاح');

            // Close modal and refresh
            document.querySelector('div[style*="fixed"]')?.remove();
            this.checkDuplicateSerials();
        } catch (error) {
            console.error('Error clearing serial:', error);
            toast.error('فشل في مسح الرقم التسلسلي');
        }
    }

    /**
     * Export daily report as PDF with support for multiple request types
     */
    async exportDailyReportPDF() {
        const reportTypeSingle = document.getElementById('reportTypeSingle');
        const reportTypeBulk = document.getElementById('reportTypeBulk');
        const reportTypeCompany = document.getElementById('reportTypeCompany');
        const reportStartDate = document.getElementById('reportStartDate');
        const reportEndDate = document.getElementById('reportEndDate');

        // Get selected report types
        const selectedTypes = [];
        if (reportTypeSingle && reportTypeSingle.checked) selectedTypes.push('single');
        if (reportTypeBulk && reportTypeBulk.checked) selectedTypes.push('bulk');
        if (reportTypeCompany && reportTypeCompany.checked) selectedTypes.push('company');

        if (selectedTypes.length === 0) {
            toast.warning('الرجاء اختيار نوع واحد على الأقل للتقرير');
            return;
        }

        console.log('📊 Exporting PDF report for types:', selectedTypes);

        let allFilteredRequests = [];

        // Filter by date range
        const startDate = reportStartDate ? reportStartDate.value : null;
        const endDate = reportEndDate ? reportEndDate.value : null;

        // Fetch fresh data from API to ensure we get ALL records
        try {
            const apiUrl = '/api';
            const [requestsRes, bulkRequestsRes, companyRequestsRes] = await Promise.all([
                fetch(`${apiUrl}/requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/bulk-requests`).then(r => r.json()).catch(() => []),
                fetch(`${apiUrl}/company-requests`).then(r => r.json()).catch(() => [])
            ]);

            console.log('📊 Fresh data fetched:');
            console.log('📊 Requests:', requestsRes.length);
            console.log('📊 Bulk requests:', bulkRequestsRes.length);
            console.log('📊 Company requests:', companyRequestsRes.length);

            // Process each selected type
            selectedTypes.forEach(type => {
                let requestsByType;
                if (type === 'bulk') {
                    requestsByType = bulkRequestsRes || [];
                } else if (type === 'company') {
                    requestsByType = companyRequestsRes || [];
                } else {
                    requestsByType = requestsRes || [];
                    // Exclude Hikvision requests from reports
                    requestsByType = requestsByType.filter(r => 
                        (r.requestType !== 'hikvision' && r.request_type !== 'hikvision')
                    );
                }

                // Filter by date range
                let filteredRequests;
                if (startDate && endDate) {
                    filteredRequests = requestsByType.filter(r => {
                        const d = new Date(r.created_at || r.createdAt);
                        const requestDate = d.toISOString().slice(0, 10);
                        return requestDate >= startDate && requestDate <= endDate;
                    });
                } else if (startDate) {
                    filteredRequests = requestsByType.filter(r => {
                        const d = new Date(r.created_at || r.createdAt);
                        return d.toISOString().slice(0, 10) === startDate;
                    });
                } else {
                    // If no date selected, show all
                    filteredRequests = requestsByType;
                }

                // Add type to each request for identification
                filteredRequests = filteredRequests.map(r => ({
                    ...r,
                    reportType: type
                }));

                allFilteredRequests.push(...filteredRequests);
            });
        } catch (error) {
            console.error('Error fetching fresh data:', error);
            toast.error('فشل في جلب البيانات');
            return;
        }

        if (allFilteredRequests.length === 0) {
            toast.error('لا توجد طلبات في الفترة المحددة');
            return;
        }

        // Build unified data for PDF export
        const typeSummary = selectedTypes.map(type => {
            const count = allFilteredRequests.filter(r => r.reportType === type).length;
            const typeName = type === 'single' ? 'عادي' : type === 'bulk' ? 'جملة' : 'شركة';
            return `${typeName}: ${count}`;
        }).join(' | ');

        console.log('📊 Total requests for PDF export:', allFilteredRequests.length);
        console.log('📊 Type summary:', typeSummary);

        let fileName = 'تقرير_شامل';

        // Build filename based on date range
        if (startDate && endDate) {
            fileName = `تقرير_شامل_${startDate}_${endDate}`;
        } else if (startDate) {
            fileName = `تقرير_شامل_${startDate}`;
        }

        // Process data for PDF
        let pdfData = [];

        allFilteredRequests.forEach(r => {
            const typeName = r.reportType === 'single' ? 'عادي' : r.reportType === 'bulk' ? 'جملة' : 'شركة';

            if (r.reportType === 'bulk' && r.devices && r.devices.length > 0) {
                // For bulk requests, export each device separately
                r.devices.forEach(device => {
                    pdfData.push({
                        'النوع': typeName,
                        'رقم الطلب': r.requestNumber,
                        'اسم العميل': r.customerName,
                        'رقم الهاتف': r.customerPhone,
                        'رقم الجهاز': device.deviceNumber,
                        'ماركة اللابتوب': device.laptopBrand || '',
                        'موديل اللابتوب': device.laptopModel || '',
                        'الرقم التسلسلي': device.serialNumber || '',
                        'وصف المشكلة': device.problemDescription || '',
                        'حالة الجهاز': device.status || '',
                        'حالة الطلب': r.status,
                        'الأولوية': r.priority,
                        'تاريخ استلام اللابتوب': device.receivedDate ? Utils.formatDate(device.receivedDate) : '',
                            'تاريخ الاستلام المتوقع': device.estimatedCompletionDate ? Utils.formatDate(device.estimatedCompletionDate) : (device.estimated_completion_date ? Utils.formatDate(device.estimated_completion_date) : ''),
                        'التاريخ': Utils.formatDate(r.createdAt),
                        'ملاحظات': r.notes || ''
                    });
                });
            } else {
                // For single and company requests
                pdfData.push({
                    'النوع': typeName,
                    'رقم الطلب': r.requestNumber,
                    'الاسم': r.fullName || r.customerName || '',
                    'رقم الهاتف': r.phone || r.customerPhone || '',
                    'ماركة اللابتوب': r.laptopBrand || '',
                    'موديل اللابتوب': r.laptopModel || '',
                    'الرقم التسلسلي': r.serialNumber || '',
                    'وصف المشكلة': r.problemDescription || '',
                    'الحالة': r.status,
                    'الأولوية': r.priority,
                    'التكلفة': r.cost || 0,
                    'الفني': r.technician || '',
                    'تاريخ الاستلام': r.receivedDate || '',
                    'تاريخ الاستلام المتوقع': r.estimatedCompletionDate ? Utils.formatDate(r.estimatedCompletionDate) : (r.estimated_completion_date ? Utils.formatDate(r.estimated_completion_date) : ''),
                    'تاريخ الإنشاء': Utils.formatDate(r.createdAt),
                    'ملاحظات': r.notes || ''
                });
            }
        });

        // Generate HTML for print view
        const printHTML = `
            <!DOCTYPE html>
            <html lang="ar" dir="rtl">
            <head>
                <meta charset="UTF-8">
                <title>تقرير شامل - مركز خدمة لابتوب YAS</title>
                <style>
                    body {
                        font-family: Arial, sans-serif;
                        margin: 20px;
                        direction: rtl;
                    }
                    h1 {
                        text-align: center;
                        color: #1e3a8a;
                        margin-bottom: 10px;
                    }
                    .info {
                        text-align: center;
                        font-size: 14px;
                        margin: 5px 0;
                        color: #666;
                    }
                    table {
                        width: 100%;
                        border-collapse: collapse;
                        margin-top: 15px;
                        font-size: 10px;
                    }
                    th {
                        background-color: #3b82f6;
                        color: white;
                        border: 1px solid #ddd;
                        padding: 8px;
                        text-align: right;
                        font-weight: bold;
                    }
                    td {
                        border: 1px solid #ddd;
                        padding: 6px;
                        text-align: right;
                    }
                    tr:nth-child(even) {
                        background-color: #f9f9f9;
                    }
                    @media print {
                        body {
                            margin: 0;
                        }
                        table {
                            page-break-inside: auto;
                        }
                        tr {
                            page-break-inside: avoid;
                            page-break-after: auto;
                        }
                    }
                </style>
            </head>
            <body>
                <h1>تقرير شامل - مركز خدمة لابتوب YAS</h1>
                <p class="info">${startDate && endDate ? `من ${startDate} إلى ${endDate}` : startDate ? `التاريخ: ${startDate}` : 'جميع التواريخ'}</p>
                <p class="info">${typeSummary}</p>
                <p class="info">إجمالي السجلات: ${pdfData.length}</p>
                <table>
                    <thead>
                        <tr>
                            ${Object.keys(pdfData[0]).map(key => `<th>${key}</th>`).join('')}
                        </tr>
                    </thead>
                    <tbody>
                        ${pdfData.map(row => `
                            <tr>
                                ${Object.values(row).map(value => `<td>${value || ''}</td>`).join('')}
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </body>
            </html>
        `;

        // Create print window
        const printWindow = window.open('', '_blank');
        printWindow.document.write(printHTML);
        printWindow.document.close();
        
        // Wait for content to load then print
        printWindow.onload = function() {
            setTimeout(() => {
                printWindow.print();
                toast.success(`تم فتح نافذة الطباعة لـ ${pdfData.length} سجل (${typeSummary})`);
            }, 500);
        };
    }

    /**
     * Render today's requests section
     */
    renderTodayRequests() {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Filter today's requests from all types
        const todayNormal = this.requests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today && (r.requestType !== 'hikvision' && r.request_type !== 'hikvision');
        });

        const todayBulk = this.bulkRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        });

        const todayCompany = this.companyRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        });

        // Update counters
        document.getElementById('todayNormalCount').textContent = todayNormal.length;
        document.getElementById('todayBulkCount').textContent = todayBulk.length;
        document.getElementById('todayCompanyCount').textContent = todayCompany.length;
        document.getElementById('todayTotalCount').textContent = todayNormal.length + todayBulk.length + todayCompany.length;

        // Default to showing all
        this.showTodayTab('all');
    }

    /**
     * Show today's requests tab
     */
    showTodayTab(tab) {
        this.currentTodayTab = tab;

        // Update tab buttons
        document.querySelectorAll('[id^="todayTab"]').forEach(btn => {
            btn.style.background = 'rgba(255,255,255,0.08)';
            btn.style.border = '1px solid rgba(255,255,255,0.1)';
        });

        const activeBtn = document.getElementById(`todayTab${tab.charAt(0).toUpperCase() + tab.slice(1)}`);
        if (activeBtn) {
            activeBtn.style.background = 'linear-gradient(135deg, #3b82f6, #2563eb)';
            activeBtn.style.border = 'none';
        }

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        let filteredRequests = [];
        let requestType = '';

        switch (tab) {
            case 'all':
                // Combine all today's requests (excluding Hikvision)
                const todayNormal = this.requests.filter(r => {
                    const requestDate = new Date(r.createdAt);
                    return requestDate >= today && (r.requestType !== 'hikvision' && r.request_type !== 'hikvision');
                }).map(r => ({ ...r, requestType: 'normal' }));

                const todayBulk = this.bulkRequests.filter(r => {
                    const requestDate = new Date(r.createdAt);
                    return requestDate >= today;
                }).map(r => ({ ...r, requestType: 'bulk' }));

                const todayCompany = this.companyRequests.filter(r => {
                    const requestDate = new Date(r.createdAt);
                    return requestDate >= today;
                }).map(r => ({ ...r, requestType: 'company' }));

                filteredRequests = [...todayNormal, ...todayBulk, ...todayCompany];
                requestType = 'جميع الطلبات';
                break;
            case 'normal':
                filteredRequests = this.requests.filter(r => {
                    const requestDate = new Date(r.createdAt);
                    return requestDate >= today && (r.requestType !== 'hikvision' && r.request_type !== 'hikvision');
                }).map(r => ({ ...r, requestType: 'normal' }));
                requestType = 'الطلبات العادية';
                break;
            case 'bulk':
                filteredRequests = this.bulkRequests.filter(r => {
                    const requestDate = new Date(r.createdAt);
                    return requestDate >= today;
                }).map(r => ({ ...r, requestType: 'bulk' }));
                requestType = 'طلبات الجملة';
                break;
            case 'company':
                filteredRequests = this.companyRequests.filter(r => {
                    const requestDate = new Date(r.createdAt);
                    return requestDate >= today;
                }).map(r => ({ ...r, requestType: 'company' }));
                requestType = 'موظفي الشركة';
                break;
        }

        // Apply search filter
        const searchTerm = document.getElementById('todaySearchInput')?.value?.toLowerCase() || '';
        if (searchTerm) {
            filteredRequests = filteredRequests.filter(r => {
                if (r.requestType === 'normal' || r.requestType === 'company') {
                    return (r.requestNumber && r.requestNumber.toLowerCase().includes(searchTerm)) ||
                           (r.fullName && r.fullName.toLowerCase().includes(searchTerm)) ||
                           (r.phone && r.phone.includes(searchTerm)) ||
                           (r.laptopBrand && r.laptopBrand.toLowerCase().includes(searchTerm)) ||
                           (r.laptopModel && r.laptopModel.toLowerCase().includes(searchTerm));
                } else if (r.requestType === 'bulk') {
                    return (r.requestNumber && r.requestNumber.toLowerCase().includes(searchTerm)) ||
                           (r.customerName && r.customerName.toLowerCase().includes(searchTerm)) ||
                           (r.customerPhone && r.customerPhone.includes(searchTerm));
                }
                return false;
            });
        }

        // Sort by date (newest first)
        filteredRequests.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        // Render the filtered requests
        this.renderTodayRequestsList(filteredRequests, requestType);
    }

    /**
     * Render today's requests list
     */
    renderTodayRequestsList(requests, requestType) {
        const container = document.getElementById('todayRequestsContainer');
        if (!container) return;

        if (requests.length === 0) {
            container.innerHTML = `
                <div class="glass-card" style="text-align: center; padding: 3rem;">
                    <i class="fas fa-calendar-day" style="font-size: 3rem; color: #94a3b8; margin-bottom: 1rem;"></i>
                    <h3 style="color: #64748b;">لا توجد طلبات ${requestType} اليوم</h3>
                    <p style="color: #94a3b8;">لم يتم استلام أي طلبات ${requestType} في تاريخ اليوم</p>
                </div>
            `;
            return;
        }

        let html = `
            <div class="requests-grid">
        `;

        requests.forEach(request => {
            if (request.requestType === 'normal') {
                html += this.renderNormalRequestCard(request);
            } else if (request.requestType === 'bulk') {
                html += this.renderBulkRequestCard(request);
            } else if (request.requestType === 'company') {
                html += this.renderCompanyRequestCard(request);
            }
        });

        html += `
            </div>
        `;

        container.innerHTML = html;
    }

    /**
     * Render normal request card for today's view
     */
    renderNormalRequestCard(request) {
        const statusColors = {
            'Received': '#10b981',
            'Waiting Inspection': '#f59e0b',
            'Under Maintenance': '#3b82f6',
            'Waiting Parts': '#8b5cf6',
            'Ready': '#06b6d4',
            'Delivered': '#22c55e'
        };

        const statusColor = statusColors[request.status] || '#64748b';

        return `
            <div class="glass-card request-card" style="border-right: 4px solid ${statusColor};">
                <div style="display: flex; justify-content: space-between; align-items: start; margin-bottom: 1rem;">
                    <div>
                        <span style="background: rgba(59, 130, 246, 0.2); color: #3b82f6; padding: 0.25rem 0.5rem; border-radius: 4px; font-size: 0.75rem; font-weight: 600;">
                            <i class="fas fa-laptop"></i> عادي
                        </span>
                        <h3 style="margin: 0.5rem 0; color: #1e293b;">${request.requestNumber}</h3>
                    </div>
                    <span style="background: ${statusColor}20; color: ${statusColor}; padding: 0.25rem 0.75rem; border-radius: 20px; font-size: 0.875rem; font-weight: 600;">
                        ${this.translateStatus(request.status)}
                    </span>
                </div>
                <div style="color: #64748b; font-size: 0.875rem; margin-bottom: 0.5rem;">
                    <i class="fas fa-user"></i> ${request.fullName}
                </div>
                <div style="color: #64748b; font-size: 0.875rem; margin-bottom: 0.5rem;">
                    <i class="fas fa-phone"></i> ${request.phone}
                </div>
                <div style="color: #64748b; font-size: 0.875rem; margin-bottom: 0.5rem;">
                    <i class="fas fa-laptop"></i> ${request.laptopBrand} ${request.laptopModel}
                </div>
                <div style="color: #94a3b8; font-size: 0.75rem; margin-top: 0.5rem;">
                    <i class="fas fa-clock"></i> ${Utils.formatDate(request.createdAt)}
                </div>
                <div style="margin-top: 1rem; display: flex; gap: 0.5rem;">
                    <button onclick="adminManager.viewRequest(${request.id})" class="btn btn-primary" style="padding: 0.5rem 1rem; background: linear-gradient(135deg, #3b82f6, #2563eb); border: none; border-radius: 8px; font-weight: 600; font-size: 0.875rem;">
                        <i class="fas fa-eye"></i> عرض
                    </button>
                </div>
            </div>
        `;
    }

    /**
     * Render bulk request card for today's view
     */
    renderBulkRequestCard(request) {
        const statusColors = {
            'Received': '#10b981',
            'Waiting Inspection': '#f59e0b',
            'Under Maintenance': '#3b82f6',
            'Waiting Parts': '#8b5cf6',
            'Ready': '#06b6d4',
            'Delivered': '#22c55e'
        };

        const statusColor = statusColors[request.status] || '#64748b';

        return `
            <div class="glass-card request-card" style="border-right: 4px solid ${statusColor};">
                <div style="display: flex; justify-content: space-between; align-items: start; margin-bottom: 1rem;">
                    <div>
                        <span style="background: rgba(245, 158, 11, 0.2); color: #f59e0b; padding: 0.25rem 0.5rem; border-radius: 4px; font-size: 0.75rem; font-weight: 600;">
                            <i class="fas fa-boxes"></i> جملة
                        </span>
                        <h3 style="margin: 0.5rem 0; color: #1e293b;">${request.requestNumber}</h3>
                    </div>
                    <span style="background: ${statusColor}20; color: ${statusColor}; padding: 0.25rem 0.75rem; border-radius: 20px; font-size: 0.875rem; font-weight: 600;">
                        ${this.translateStatus(request.status)}
                    </span>
                </div>
                <div style="color: #64748b; font-size: 0.875rem; margin-bottom: 0.5rem;">
                    <i class="fas fa-user"></i> ${request.customerName}
                </div>
                <div style="color: #64748b; font-size: 0.875rem; margin-bottom: 0.5rem;">
                    <i class="fas fa-phone"></i> ${request.customerPhone}
                </div>
                <div style="color: #64748b; font-size: 0.875rem; margin-bottom: 0.5rem;">
                    <i class="fas fa-boxes"></i> ${request.deviceCount} لابتوب
                </div>
                <div style="color: #94a3b8; font-size: 0.75rem; margin-top: 0.5rem;">
                    <i class="fas fa-clock"></i> ${Utils.formatDate(request.createdAt)}
                </div>
                <div style="margin-top: 1rem; display: flex; gap: 0.5rem;">
                    <button onclick="adminManager.viewBulkRequest(${request.id})" class="btn btn-primary" style="padding: 0.5rem 1rem; background: linear-gradient(135deg, #f59e0b, #d97706); border: none; border-radius: 8px; font-weight: 600; font-size: 0.875rem;">
                        <i class="fas fa-eye"></i> عرض
                    </button>
                </div>
            </div>
        `;
    }

    /**
     * Render company request card for today's view
     */
    renderCompanyRequestCard(request) {
        const statusColors = {
            'Received': '#10b981',
            'Waiting Inspection': '#f59e0b',
            'Under Maintenance': '#3b82f6',
            'Waiting Parts': '#8b5cf6',
            'Ready': '#06b6d4',
            'Delivered': '#22c55e'
        };

        const statusColor = statusColors[request.status] || '#64748b';

        return `
            <div class="glass-card request-card" style="border-right: 4px solid ${statusColor};">
                <div style="display: flex; justify-content: space-between; align-items: start; margin-bottom: 1rem;">
                    <div>
                        <span style="background: rgba(139, 92, 246, 0.2); color: #8b5cf6; padding: 0.25rem 0.5rem; border-radius: 4px; font-size: 0.75rem; font-weight: 600;">
                            <i class="fas fa-building"></i> شركة
                        </span>
                        <h3 style="margin: 0.5rem 0; color: #1e293b;">${request.requestNumber}</h3>
                    </div>
                    <span style="background: ${statusColor}20; color: ${statusColor}; padding: 0.25rem 0.75rem; border-radius: 20px; font-size: 0.875rem; font-weight: 600;">
                        ${this.translateStatus(request.status)}
                    </span>
                </div>
                <div style="color: #64748b; font-size: 0.875rem; margin-bottom: 0.5rem;">
                    <i class="fas fa-user"></i> ${request.fullName}
                </div>
                <div style="color: #64748b; font-size: 0.875rem; margin-bottom: 0.5rem;">
                    <i class="fas fa-phone"></i> ${request.phone}
                </div>
                <div style="color: #64748b; font-size: 0.875rem; margin-bottom: 0.5rem;">
                    <i class="fas fa-laptop"></i> ${request.laptopBrand} ${request.laptopModel}
                </div>
                <div style="color: #94a3b8; font-size: 0.75rem; margin-top: 0.5rem;">
                    <i class="fas fa-clock"></i> ${Utils.formatDate(request.createdAt)}
                </div>
                <div style="margin-top: 1rem; display: flex; gap: 0.5rem;">
                    <button onclick="adminManager.viewCompanyRequest(${request.id})" class="btn btn-primary" style="padding: 0.5rem 1rem; background: linear-gradient(135deg, #8b5cf6, #7c3aed); border: none; border-radius: 8px; font-weight: 600; font-size: 0.875rem;">
                        <i class="fas fa-eye"></i> عرض
                    </button>
                </div>
            </div>
        `;
    }

    /**
     * Export today's requests to Excel
     */
    exportTodayRequests() {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const todayNormal = this.requests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        }).map(r => ({ ...r, requestType: 'normal' }));

        const todayBulk = this.bulkRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        }).map(r => ({ ...r, requestType: 'bulk' }));

        const todayCompany = this.companyRequests.filter(r => {
            const requestDate = new Date(r.createdAt);
            return requestDate >= today;
        }).map(r => ({ ...r, requestType: 'company' }));

        const allTodayRequests = [...todayNormal, ...todayBulk, ...todayCompany];

        if (allTodayRequests.length === 0) {
            toast.warning('لا توجد طلبات اليوم للتصدير');
            return;
        }

        const excelData = allTodayRequests.map((r, index) => {
            if (r.requestType === 'normal' || r.requestType === 'company') {
                return {
                    '#': index + 1,
                    'نوع الطلب': r.requestType === 'normal' ? 'عادي' : 'شركة',
                    'رقم الطلب': r.requestNumber,
                    'اسم العميل': r.fullName,
                    'الهاتف': r.phone,
                    'الجهاز': `${r.laptopBrand}${r.laptopModel ? ' ' + r.laptopModel : ''}`,
                    'المشكلة': r.problemDescription,
                    'الحالة': this.translateStatus(r.status),
                    'التكلفة': r.cost > 0 ? r.cost : 0,
                    'تاريخ الطلب': Utils.formatDate(r.createdAt)
                };
            } else if (r.requestType === 'bulk') {
                return {
                    '#': index + 1,
                    'نوع الطلب': 'جملة',
                    'رقم الطلب': r.requestNumber,
                    'اسم العميل': r.customerName,
                    'الهاتف': r.customerPhone,
                    'عدد الأجهزة': r.deviceCount,
                    'الحالة': this.translateStatus(r.status),
                    'التكلفة': r.cost > 0 ? r.cost : 0,
                    'تاريخ الطلب': Utils.formatDate(r.createdAt)
                };
            }
        });

        const ws = XLSX.utils.json_to_sheet(excelData);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'طلبات اليوم');

        const fileName = `طلبات_اليوم_${new Date().toISOString().slice(0, 10)}`;
        XLSX.writeFile(wb, `${fileName}.xlsx`);

        toast.success(`تم تحميل ${excelData.length} طلب من اليوم في ملف Excel بنجاح`);
    }

    /**
     * Render advanced statistics page
     */
    renderStatistics() {
        const container = document.getElementById('mainContent');
        if (!container) {
            console.error('mainContent container not found');
            return;
        }

        // Calculate total laptops
        const totalNormalRequests = this.requests.length;
        const totalBulkDevices = this.bulkRequests.reduce((sum, req) => sum + (req.devices?.length || 0), 0);
        const totalCompanyRequests = this.companyRequests.length;
        const totalLaptops = totalNormalRequests + totalBulkDevices + totalCompanyRequests;

        // Count most repeated names in normal requests (sum total)
        const normalNameCounts = {};
        this.requests.forEach(req => {
            const name = req.fullName || '';
            if (name) {
                normalNameCounts[name] = (normalNameCounts[name] || 0) + 1;
            }
        });
        const sortedNormalNames = Object.entries(normalNameCounts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10);

        // Count most repeated names in company requests (normalize similar names)
        const companyNameCounts = {};
        this.companyRequests.forEach(req => {
            const name = req.fullName || req.full_name || '';
            if (name) {
                // Normalize name (lowercase, remove extra spaces)
                const normalizedName = name.toLowerCase().trim();
                // Use the original name from the first occurrence, but count for normalized versions
                if (!companyNameCounts[normalizedName]) {
                    companyNameCounts[normalizedName] = { name: name, count: 0 };
                }
                companyNameCounts[normalizedName].count++;
            }
        });
        
        const sortedCompanyNames = Object.values(companyNameCounts)
            .sort((a, b) => b.count - a.count)
            .slice(0, 10);

        // Count most repeated names in bulk requests (normalize similar names)
        const bulkNameCounts = {};
        this.bulkRequests.forEach(req => {
            const name = req.customerName || '';
            const deviceCount = req.devices?.length || 1;
            if (name) {
                // Normalize name (lowercase, remove extra spaces, special chars)
                let normalizedName = name.toLowerCase();
                normalizedName = normalizedName.replace(/\s+/g, ' ').trim(); // Remove extra spaces
                normalizedName = normalizedName.replace(/[^\w\s\u0600-\u06FF]/g, ''); // Remove special chars except Arabic letters and spaces
                
                if (!bulkNameCounts[normalizedName]) {
                    bulkNameCounts[normalizedName] = { name: name, count: 0 };
                }
                bulkNameCounts[normalizedName].count += deviceCount;
            }
        });
        
        console.log('📊 Bulk requests:', this.bulkRequests);
        console.log('📊 Bulk name counts:', bulkNameCounts);
        console.log('📊 Bulk name counts keys:', Object.keys(bulkNameCounts));
        console.log('📊 Bulk name counts values:', Object.values(bulkNameCounts));
        
        // Convert to array, sort, and take top 10
        const sortedBulkNames = Object.values(bulkNameCounts)
            .sort((a, b) => b.count - a.count)
            .slice(0, 10);
        
        console.log('📊 Sorted bulk names:', sortedBulkNames);

        // Count most repeated employee names in company requests
        const employeeNameCounts = {};
        this.companyRequests.forEach(req => {
            const empName = req.employeeName || req.employee_name || '';
            if (empName) {
                employeeNameCounts[empName] = (employeeNameCounts[empName] || 0) + 1;
            }
        });
        const sortedEmployeeNames = Object.entries(employeeNameCounts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10);

        // Count recorded by (user vs شروق)
        const recordedByCounts = { 'user': 0, 'شروق': 0 };
        this.requests.forEach(req => {
            const rec = req.recordedBy || req.recorded_by || '';
            if (rec === 'user' || rec === 'محمود') recordedByCounts['user']++;
            else if (rec === 'شروق') recordedByCounts['شروق']++;
        });
        this.bulkRequests.forEach(req => {
            const rec = req.recordedBy || req.recorded_by || '';
            if (rec === 'user' || rec === 'محمود') recordedByCounts['user']++;
            else if (rec === 'شروق') recordedByCounts['شروق']++;
        });
        this.companyRequests.forEach(req => {
            const rec = req.recordedBy || req.recorded_by || '';
            if (rec === 'user' || rec === 'محمود') recordedByCounts['user']++;
            else if (rec === 'شروق') recordedByCounts['شروق']++;
        });

        container.innerHTML = `
            <div style="padding: 2rem;">
                <h2 style="margin-bottom: 2rem; color: #3b82f6; display: flex; align-items: center; gap: 1rem;">
                    <i class="fas fa-chart-pie"></i>
                    الإحصائيات المتقدمة
                </h2>

                <!-- Total Laptops Counter -->
                <div class="glass-card" style="padding: 2rem; margin-bottom: 2rem; background: linear-gradient(135deg, rgba(59, 130, 246, 0.2), rgba(37, 99, 235, 0.1)); border: 2px solid #3b82f6; text-align: center;">
                    <h3 style="color: #94a3b8; margin-bottom: 0.5rem;">إجمالي عدد اللابتوبات</h3>
                    <div style="font-size: 4rem; font-weight: 700; color: #3b82f6; text-shadow: 0 0 20px rgba(59, 130, 246, 0.5);">
                        ${totalLaptops}
                    </div>
                    <div style="display: flex; justify-content: center; gap: 2rem; margin-top: 1rem; flex-wrap: wrap;">
                        <div style="background: rgba(59, 130, 246, 0.2); padding: 0.5rem 1rem; border-radius: 8px;">
                            <span style="color: #94a3b8;">عادي:</span>
                            <span style="color: #3b82f6; font-weight: 700;">${totalNormalRequests}</span>
                        </div>
                        <div style="background: rgba(16, 185, 129, 0.2); padding: 0.5rem 1rem; border-radius: 8px;">
                            <span style="color: #94a3b8;">جملة:</span>
                            <span style="color: #10b981; font-weight: 700;">${totalBulkDevices}</span>
                        </div>
                        <div style="background: rgba(139, 92, 246, 0.2); padding: 0.5rem 1rem; border-radius: 8px;">
                            <span style="color: #94a3b8;">شركات:</span>
                            <span style="color: #8b5cf6; font-weight: 700;">${totalCompanyRequests}</span>
                        </div>
                    </div>
                </div>

                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(350px, 1fr)); gap: 1.5rem; margin-bottom: 2rem;">
                    <!-- Most Repeated Names in Normal Requests -->
                    <div class="glass-card" style="padding: 1.5rem;">
                        <h3 style="color: #3b82f6; margin-bottom: 1rem; display: flex; align-items: center; gap: 0.5rem;">
                            <i class="fas fa-users"></i>
                            أكثر الأسماء تكراراً (الطلبات العادية)
                        </h3>
                        ${sortedNormalNames.length > 0 ? `
                            <table style="width: 100%;">
                                <thead>
                                    <tr style="border-bottom: 1px solid rgba(255,255,255,0.1);">
                                        <th style="padding: 0.5rem; text-align: right;">الاسم</th>
                                        <th style="padding: 0.5rem; text-align: center;">العدد</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${sortedNormalNames.map(([name, count], index) => `
                                        <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                                            <td style="padding: 0.5rem;">
                                                <span style="color: #3b82f6; font-weight: 600;">#${index + 1}</span>
                                                ${name}
                                            </td>
                                            <td style="padding: 0.5rem; text-align: center;">
                                                <span style="background: rgba(59, 130, 246, 0.2); padding: 0.25rem 0.75rem; border-radius: 20px; font-weight: 700; color: #3b82f6;">${count}</span>
                                            </td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        ` : '<p style="color: #94a3b8; text-align: center;">لا توجد بيانات</p>'}
                    </div>

                    <!-- Most Repeated Names in Company Requests -->
                    <div class="glass-card" style="padding: 1.5rem;">
                        <h3 style="color: #8b5cf6; margin-bottom: 1rem; display: flex; align-items: center; gap: 0.5rem;">
                            <i class="fas fa-building"></i>
                            أكثر الأسماء تكراراً (موظفي الشركات)
                        </h3>
                        ${sortedCompanyNames.length > 0 ? `
                            <table style="width: 100%;">
                                <thead>
                                    <tr style="border-bottom: 1px solid rgba(255,255,255,0.1);">
                                        <th style="padding: 0.5rem; text-align: right;">الاسم</th>
                                        <th style="padding: 0.5rem; text-align: center;">العدد</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${sortedCompanyNames.map((item, index) => `
                                        <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                                            <td style="padding: 0.5rem;">
                                                <span style="color: #8b5cf6; font-weight: 600;">#${index + 1}</span>
                                                ${item.name}
                                            </td>
                                            <td style="padding: 0.5rem; text-align: center;">
                                                <span style="background: rgba(139, 92, 246, 0.2); padding: 0.25rem 0.75rem; border-radius: 20px; font-weight: 700; color: #8b5cf6;">${item.count}</span>
                                            </td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        ` : '<p style="color: #94a3b8; text-align: center;">لا توجد بيانات</p>'}
                    </div>

                    <!-- Most Repeated Names in Bulk Requests -->
                    <div class="glass-card" style="padding: 1.5rem;">
                        <h3 style="color: #10b981; margin-bottom: 1rem; display: flex; align-items: center; gap: 0.5rem;">
                            <i class="fas fa-boxes"></i>
                            أكثر الأسماء تكراراً (طلبات الجملة)
                        </h3>
                        ${sortedBulkNames.length > 0 ? `
                            <table style="width: 100%;">
                                <thead>
                                    <tr style="border-bottom: 1px solid rgba(255,255,255,0.1);">
                                        <th style="padding: 0.5rem; text-align: right;">الاسم</th>
                                        <th style="padding: 0.5rem; text-align: center;">إجمالي اللابتوبات</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${sortedBulkNames.map((item, index) => `
                                        <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                                            <td style="padding: 0.5rem;">
                                                <span style="color: #10b981; font-weight: 600;">#${index + 1}</span>
                                                ${item.name}
                                            </td>
                                            <td style="padding: 0.5rem; text-align: center;">
                                                <span style="background: rgba(16, 185, 129, 0.2); padding: 0.25rem 0.75rem; border-radius: 20px; font-weight: 700; color: #10b981;">${item.count}</span>
                                            </td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        ` : '<p style="color: #94a3b8; text-align: center;">لا توجد بيانات</p>'}
                    </div>
                </div>

                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(350px, 1fr)); gap: 1.5rem;">
                    <!-- Most Repeated Employee Names -->
                    <div class="glass-card" style="padding: 1.5rem;">
                        <h3 style="color: #f59e0b; margin-bottom: 1rem; display: flex; align-items: center; gap: 0.5rem;">
                            <i class="fas fa-user-tie"></i>
                            أكثر موظفي الشركات تكراراً
                        </h3>
                        ${sortedEmployeeNames.length > 0 ? `
                            <table style="width: 100%;">
                                <thead>
                                    <tr style="border-bottom: 1px solid rgba(255,255,255,0.1);">
                                        <th style="padding: 0.5rem; text-align: right;">اسم الموظف</th>
                                        <th style="padding: 0.5rem; text-align: center;">العدد</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${sortedEmployeeNames.map(([name, count], index) => `
                                        <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                                            <td style="padding: 0.5rem;">
                                                <span style="color: #f59e0b; font-weight: 600;">#${index + 1}</span>
                                                ${name}
                                            </td>
                                            <td style="padding: 0.5rem; text-align: center;">
                                                <span style="background: rgba(245, 158, 11, 0.2); padding: 0.25rem 0.75rem; border-radius: 20px; font-weight: 700; color: #f59e0b;">${count}</span>
                                            </td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        ` : '<p style="color: #94a3b8; text-align: center;">لا توجد بيانات</p>'}
                    </div>

                    <!-- Recorded By Statistics (user vs شروق) -->
                    <div class="glass-card" style="padding: 1.5rem;">
                        <h3 style="color: #ec4899; margin-bottom: 1rem; display: flex; align-items: center; gap: 0.5rem;">
                            <i class="fas fa-edit"></i>
                            من سجل البيانات
                        </h3>
                        <div style="display: flex; justify-content: space-around; align-items: center; margin-top: 2rem;">
                            <div style="text-align: center;">
                                <div style="font-size: 3rem; font-weight: 700; color: #3b82f6;">${recordedByCounts['user']}</div>
                                <div style="color: #94a3b8; margin-top: 0.5rem;">user</div>
                            </div>
                            <div style="font-size: 2rem; color: #94a3b8;">vs</div>
                            <div style="text-align: center;">
                                <div style="font-size: 3rem; font-weight: 700; color: #10b981;">${recordedByCounts['شروق']}</div>
                                <div style="color: #94a3b8; margin-top: 0.5rem;">شروق</div>
                            </div>
                        </div>
                        <div style="margin-top: 1.5rem; text-align: center;">
                            <span style="color: #94a3b8;">الإجمالي:</span>
                            <span style="background: rgba(236, 72, 153, 0.2); padding: 0.5rem 1rem; border-radius: 20px; font-weight: 700; color: #ec4899; margin-right: 0.5rem;">
                                ${recordedByCounts['user'] + recordedByCounts['شروق']}
                            </span>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }

    /**
     * Render Hikvision requests (with authentication)
     */
    renderHikvisionRequests() {
        const authContainer = document.getElementById('hikvisionAuthContainer');
        const requestsContainer = document.getElementById('hikvisionRequestsContainer');
        const authForm = document.getElementById('hikvisionAuthForm');

        if (!authContainer || !requestsContainer) return;

        // Admin and hikvision users can access directly without additional auth
        if (this.userRole === 'admin' || this.userRole === 'hikvision') {
            authContainer.style.display = 'none';
            requestsContainer.style.display = 'block';
            this.renderHikvisionRequestsTable();
            return;
        }

        // Check if already authenticated for other users
        const hikvisionAuth = sessionStorage.getItem('hikvisionAuthenticated');
        if (hikvisionAuth === 'true') {
            authContainer.style.display = 'none';
            requestsContainer.style.display = 'block';
            this.renderHikvisionRequestsTable();
            return;
        }

        // Show auth form for other users (should not reach here due to canAccessSection)
        authContainer.style.display = 'block';
        requestsContainer.style.display = 'none';

        // Setup form
        if (authForm) {
            authForm.onsubmit = (e) => {
                e.preventDefault();
                const username = authForm.querySelector('[name="hikvisionUsername"]').value.trim();
                const password = authForm.querySelector('[name="hikvisionPassword"]').value.trim();
                const errorDiv = document.getElementById('hikvisionAuthError');
                const errorMessage = document.getElementById('hikvisionAuthErrorMessage');

                console.log('🔐 Hikvision Login Attempt:');
                console.log('Username:', `"${username}"`);
                console.log('Password:', `"${password}"`);
                console.log('Username Length:', username.length);
                console.log('Password Length:', password.length);
                console.log('Expected Username: "hikvision"');
                console.log('Expected Password: "hikvision123"');

                // Simple authentication
                if (username === 'hikvision' && password === 'hikvision123') {
                    console.log('✅ Authentication successful');
                    sessionStorage.setItem('hikvisionAuthenticated', 'true');
                    authContainer.style.display = 'none';
                    requestsContainer.style.display = 'block';
                    this.renderHikvisionRequestsTable();
                } else {
                    console.log('❌ Authentication failed');
                    console.log('Username match:', username === 'hikvision');
                    console.log('Password match:', password === 'hikvision123');
                    errorDiv.style.display = 'block';
                    errorMessage.textContent = 'اسم المستخدم أو كلمة المرور غير صحيحة';
                }
            };
        }
    }

    renderHikvisionRequestsTable() {
        const container = document.getElementById('hikvisionRequestsContainer');
        if (!container) return;

        // Filter requests where requestType is hikvision
        const hikvisionRequests = this.requests.filter(r => 
            (r.requestType === 'hikvision' || r.request_type === 'hikvision')
        );

        // Calculate statistics
        const stats = this.calculateHikvisionStatistics(hikvisionRequests);

        if (hikvisionRequests.length === 0) {
            container.innerHTML = `
                <div class="glass-card" style="text-align: center; padding: 3rem;">
                    <i class="fas fa-video" style="font-size: 3rem; color: #94a3b8; margin-bottom: 1rem;"></i>
                    <p style="color: #94a3b8;">لا توجد طلبات Hikvision حالياً</p>
                </div>
            `;
            return;
        }

        container.innerHTML = `
            <!-- Dashboard Header -->
            <div class="dashboard-header" style="margin-bottom: 2rem; padding: 1.5rem; background: linear-gradient(135deg, rgba(245, 158, 11, 0.1) 0%, rgba(217, 119, 6, 0.1) 100%); border-radius: 12px; border: 2px solid rgba(245, 158, 11, 0.3);">
                <h2 style="color: #f59e0b; font-size: 2rem; margin: 0;">📹 طلبات Hikvision (${hikvisionRequests.length})</h2>
                <div style="display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 1rem;">
                    <button class="btn btn-success" onclick="adminManager.exportHikvisionRequestsToExcel()" style="padding: 0.5rem 1rem;">
                        <i class="fas fa-file-excel"></i> تصدير Excel
                    </button>
                    <button class="btn btn-primary" onclick="adminManager.exportHikvisionMonthlyReport()" style="padding: 0.5rem 1rem;">
                        <i class="fas fa-file-pdf"></i> تقرير شهري
                    </button>
                    <button class="btn btn-danger" onclick="adminManager.deleteAllHikvisionRequests()" style="padding: 0.5rem 1rem;">
                        <i class="fas fa-trash-alt"></i> حذف الكل
                    </button>
                    <button class="btn btn-secondary" onclick="adminManager.logoutHikvision()" style="padding: 0.5rem 1rem;">
                        <i class="fas fa-sign-out-alt"></i> تسجيل الخروج
                    </button>
                </div>
            </div>

            <!-- Search and Filters -->
            <div class="glass-card" style="padding: 1.5rem; margin-bottom: 2rem;">
                <div style="display: flex; gap: 1rem; flex-wrap: wrap; align-items: center;">
                    <div style="flex: 1; min-width: 200px;">
                        <input type="text" class="form-input" placeholder="🔍 بحث في طلبات Hikvision..." id="hikvisionSearchInput" style="width: 100%;">
                    </div>
                    <div style="min-width: 150px;">
                        <select class="form-input" id="hikvisionModelFilter">
                            <option value="">كل الموديلات</option>
                            ${stats.uniqueModels.map(model => `<option value="${model}">${model}</option>`).join('')}
                        </select>
                    </div>
                    <div style="min-width: 150px;">
                        <select class="form-input" id="hikvisionStatusFilter">
                            <option value="">كل الحالات</option>
                            <option value="Received">تم الاستلام</option>
                            <option value="Waiting Inspection">بانتظار الفحص</option>
                            <option value="Under Maintenance">قيد الصيانة</option>
                            <option value="Waiting Parts">بانتظار قطع الغيار</option>
                            <option value="Ready">جاهز للتسليم</option>
                            <option value="Delivered">تم التسليم</option>
                        </select>
                    </div>
                    <div style="min-width: 150px;">
                        <input type="date" class="form-input" id="hikvisionDateFilter">
                    </div>
                </div>
            </div>

            <!-- Requests Table -->
            <div class="table-container" style="overflow-x: auto; margin-bottom: 2rem;">
                <table class="table" style="min-width: 1300px;">
                    <thead>
                        <tr>
                            <th class="table-hide-mobile">Request #</th>
                            <th>Customer</th>
                            <th class="table-hide-mobile">Phone</th>
                            <th>Device</th>
                            <th>Problem</th>
                            <th>Status</th>
                            <th class="table-hide-mobile">Expected Date</th>
                            <th>Severity</th>
                            <th>Image</th>
                            <th>Actions</th>
                        </tr>
                    </thead>
                    <tbody id="hikvisionRequestsTableBody">
                        ${this.renderHikvisionTableRows(hikvisionRequests)}
                    </tbody>
                </table>
            </div>

            <!-- Statistics Section -->
            <div class="hikvision-stats-grid" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 1rem; margin-bottom: 2rem;">
                <div class="stat-card" style="background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); padding: 1.5rem; border-radius: 12px; color: white;">
                    <div style="font-size: 2.5rem; font-weight: bold;">${stats.total}</div>
                    <div style="font-size: 0.875rem; opacity: 0.9;">إجمالي طلبات Hikvision</div>
                </div>
                <div class="stat-card" style="background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%); padding: 1.5rem; border-radius: 12px; color: white;">
                    <div style="font-size: 2.5rem; font-weight: bold;">${stats.pending}</div>
                    <div style="font-size: 0.875rem; opacity: 0.9;">قيد الانتظار</div>
                </div>
                <div class="stat-card" style="background: linear-gradient(135deg, #10b981 0%, #059669 100%); padding: 1.5rem; border-radius: 12px; color: white;">
                    <div style="font-size: 2.5rem; font-weight: bold;">${stats.completed}</div>
                    <div style="font-size: 0.875rem; opacity: 0.9;">مكتملة</div>
                </div>
                <div class="stat-card" style="background: linear-gradient(135deg, #8b5cf6 0%, #7c3aed 100%); padding: 1.5rem; border-radius: 12px; color: white;">
                    <div style="font-size: 2.5rem; font-weight: bold;">${stats.completionRate}%</div>
                    <div style="font-size: 0.875rem; opacity: 0.9;">نسبة الإنجاز</div>
                </div>
            </div>

            <!-- Charts Section -->
            <div class="hikvision-charts-grid" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(400px, 1fr)); gap: 1.5rem; margin-bottom: 2rem;">
                <div class="glass-card" style="padding: 1.5rem;">
                    <h3 style="margin-bottom: 1rem; color: #f59e0b;">📊 توزيع الموديلات</h3>
                    <canvas id="hikvisionModelChart" height="200"></canvas>
                </div>
                <div class="glass-card" style="padding: 1.5rem;">
                    <h3 style="margin-bottom: 1rem; color: #f59e0b;">📈 الحالات</h3>
                    <canvas id="hikvisionStatusChart" height="200"></canvas>
                </div>
            </div>

            <!-- Most Requested Models -->
            <div class="glass-card" style="padding: 1.5rem; margin-bottom: 2rem;">
                <h3 style="margin-bottom: 1rem; color: #f59e0b;">🔥 أكثر الموديلات طلباً</h3>
                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem;">
                    ${stats.topModels.map((model, index) => `
                        <div style="background: rgba(245, 158, 11, 0.1); padding: 1rem; border-radius: 8px; border: 1px solid rgba(245, 158, 11, 0.3);">
                            <div style="font-size: 0.875rem; color: #94a3b8;">#${index + 1}</div>
                            <div style="font-weight: 600; color: #f59e0b;">${model.name}</div>
                            <div style="font-size: 1.5rem; font-weight: bold; color: white;">${model.count}</div>
                        </div>
                    `).join('')}
                </div>
            </div>
        `;

        // Initialize charts
        this.initializeHikvisionCharts(hikvisionRequests, stats);

        // Setup search and filters
        this.setupHikvisionFilters(hikvisionRequests);
    }

    calculateHikvisionStatistics(requests) {
        const total = requests.length;
        const pending = requests.filter(r => r.status === 'Received' || r.status === 'Waiting Inspection' || r.status === 'Under Maintenance').length;
        const completed = requests.filter(r => r.status === 'Delivered').length;
        const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;

        // Model statistics
        const modelCounts = {};
        requests.forEach(r => {
            const model = r.laptopModel || 'غير محدد';
            modelCounts[model] = (modelCounts[model] || 0) + 1;
        });

        const topModels = Object.entries(modelCounts)
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 5);

        const uniqueModels = Object.keys(modelCounts);

        return {
            total,
            pending,
            completed,
            completionRate,
            topModels,
            uniqueModels
        };
    }

    initializeHikvisionCharts(requests, stats) {
        // Model Distribution Chart
        const modelCtx = document.getElementById('hikvisionModelChart');
        if (modelCtx && typeof Chart !== 'undefined') {
            new Chart(modelCtx, {
                type: 'doughnut',
                data: {
                    labels: stats.topModels.map(m => m.name),
                    datasets: [{
                        data: stats.topModels.map(m => m.count),
                        backgroundColor: [
                            '#f59e0b',
                            '#3b82f6',
                            '#10b981',
                            '#8b5cf6',
                            '#ef4444'
                        ]
                    }]
                },
                options: {
                    responsive: true,
                    plugins: {
                        legend: {
                            position: 'bottom',
                            labels: {
                                color: '#94a3b8'
                            }
                        }
                    }
                }
            });
        }

        // Status Chart
        const statusCtx = document.getElementById('hikvisionStatusChart');
        if (statusCtx && typeof Chart !== 'undefined') {
            const statusCounts = {
                'Received': requests.filter(r => r.status === 'Received').length,
                'Waiting Inspection': requests.filter(r => r.status === 'Waiting Inspection').length,
                'Under Maintenance': requests.filter(r => r.status === 'Under Maintenance').length,
                'Waiting Parts': requests.filter(r => r.status === 'Waiting Parts').length,
                'Ready': requests.filter(r => r.status === 'Ready').length,
                'Delivered': requests.filter(r => r.status === 'Delivered').length
            };

            new Chart(statusCtx, {
                type: 'bar',
                data: {
                    labels: Object.keys(statusCounts),
                    datasets: [{
                        label: 'عدد الطلبات',
                        data: Object.values(statusCounts),
                        backgroundColor: '#f59e0b'
                    }]
                },
                options: {
                    responsive: true,
                    plugins: {
                        legend: {
                            display: false
                        }
                    },
                    scales: {
                        y: {
                            beginAtZero: true,
                            ticks: {
                                color: '#94a3b8'
                            }
                        },
                        x: {
                            ticks: {
                                color: '#94a3b8'
                            }
                        }
                    }
                }
            });
        }
    }

    setupHikvisionFilters(requests) {
        const searchInput = document.getElementById('hikvisionSearchInput');
        const modelFilter = document.getElementById('hikvisionModelFilter');
        const statusFilter = document.getElementById('hikvisionStatusFilter');
        const dateFilter = document.getElementById('hikvisionDateFilter');

        const filterRequests = () => {
            const searchTerm = searchInput?.value.toLowerCase() || '';
            const selectedModel = modelFilter?.value || '';
            const selectedStatus = statusFilter?.value || '';
            const selectedDate = dateFilter?.value || '';

            const filtered = requests.filter(r => {
                const matchesSearch = 
                    r.fullName?.toLowerCase().includes(searchTerm) ||
                    r.phone?.includes(searchTerm) ||
                    r.laptopModel?.toLowerCase().includes(searchTerm) ||
                    r.requestNumber?.toLowerCase().includes(searchTerm);

                const matchesModel = !selectedModel || r.laptopModel === selectedModel;
                const matchesStatus = !selectedStatus || r.status === selectedStatus;
                const matchesDate = !selectedDate || r.receivedDate === selectedDate;

                return matchesSearch && matchesModel && matchesStatus && matchesDate;
            });

            const tbody = document.getElementById('hikvisionRequestsTableBody');
            if (tbody) {
                tbody.innerHTML = this.renderHikvisionTableRows(filtered);
            }
        };

        if (searchInput) searchInput.addEventListener('input', filterRequests);
        if (modelFilter) modelFilter.addEventListener('change', filterRequests);
        if (statusFilter) statusFilter.addEventListener('change', filterRequests);
        if (dateFilter) dateFilter.addEventListener('change', filterRequests);
    }

    renderHikvisionTableRows(requests) {
        if (requests.length === 0) {
            return '<tr><td colspan="10" style="text-align: center; padding: 2rem;">لا توجد طلبات مطابقة</td></tr>';
        }

        return requests.map(request => `
            <tr>
                <td class="table-hide-mobile"><strong>${request.requestNumber}</strong></td>
                <td>${request.fullName}</td>
                <td class="table-hide-mobile" dir="ltr">${request.phone}</td>
                <td>
                    <div style="font-weight: 600;">${request.laptopBrand || ''}</div>
                    <div style="font-size: 0.875rem; color: #94a3b8;">${request.laptopModel || ''}</div>
                    ${request.serialNumber ? `<div style="font-size: 0.75rem; color: #f59e0b;" dir="ltr">SN: ${request.serialNumber}</div>` : ''}
                </td>
                <td>
                    <div style="max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${request.problemDescription}">
                        ${request.problemDescription || '-'}
                    </div>
                </td>
                <td>
                    <select class="form-select" style="padding: 0.25rem; font-size: 0.8rem; background: rgba(255, 255, 255, 0.9); backdrop-filter: blur(10px); border: 1px solid rgba(0, 0, 0, 0.1);" onchange="adminManager.updateRequestStatus(${request.id}, this.value)">
                        <option value="Received" ${request.status === 'Received' ? 'selected' : ''} style="background-color: rgba(59, 130, 246, 0.9); color: white;">تم الاستلام</option>
                        <option value="Waiting Inspection" ${request.status === 'Waiting Inspection' ? 'selected' : ''} style="background-color: rgba(245, 158, 11, 0.9); color: white;">بانتظار الفحص</option>
                        <option value="Under Maintenance" ${request.status === 'Under Maintenance' ? 'selected' : ''} style="background-color: rgba(139, 92, 246, 0.9); color: white;">قيد الصيانة</option>
                        <option value="Waiting Parts" ${request.status === 'Waiting Parts' ? 'selected' : ''} style="background-color: rgba(239, 68, 68, 0.9); color: white;">بانتظار قطع الغيار</option>
                        <option value="Ready" ${request.status === 'Ready' ? 'selected' : ''} style="background-color: rgba(16, 185, 129, 0.9); color: white;">جاهز للتسليم</option>
                        <option value="Delivered" ${request.status === 'Delivered' ? 'selected' : ''} style="background-color: rgba(107, 114, 128, 0.9); color: white;">تم التسليم للعميل</option>
                    </select>
                </td>
                <td class="table-hide-mobile">
                    <input type="date" class="form-input" style="padding: 0.25rem; font-size: 0.8rem;" value="${request.estimatedCompletionDate || request.estimated_completion_date || ''}" onchange="adminManager.updateEstimatedDate(${request.id}, this.value)">
                </td>
                <td>
                    <select class="form-select" style="padding: 0.25rem; font-size: 0.8rem; background: rgba(255, 255, 255, 0.9); backdrop-filter: blur(10px); border: 1px solid rgba(0, 0, 0, 0.1);" onchange="adminManager.updateSeverity(${request.id}, this.value)">
                        <option value="Low" ${request.severity === 'Low' ? 'selected' : ''}>منخفضة</option>
                        <option value="Medium" ${request.severity === 'Medium' ? 'selected' : ''}>متوسطة</option>
                        <option value="High" ${request.severity === 'High' ? 'selected' : ''}>عالية</option>
                        <option value="Critical" ${request.severity === 'Critical' ? 'selected' : ''}>حرجة</option>
                    </select>
                </td>
                <td>
                    ${request.deviceImage ? `<img src="${request.deviceImage}" style="width: 50px; height: 50px; object-fit: cover; border-radius: 4px; cursor: pointer;" onclick="adminManager.viewHikvisionImage('${request.deviceImage}')" title="عرض الصورة">` : '<span style="color: #94a3b8;">-</span>'}
                </td>
                <td>
                    <button class="btn btn-primary" style="padding: 0.375rem 0.75rem; font-size: 0.875rem;" onclick="adminManager.viewHikvisionRequest(${request.id})" title="عرض التفاصيل">
                        <i class="fas fa-eye"></i>
                    </button>
                    <button class="btn btn-secondary" style="padding: 0.375rem 0.75rem; font-size: 0.875rem; margin-right: 0.5rem;" onclick="adminManager.addHikvisionNote(${request.id})" title="إضافة ملاحظة">
                        <i class="fas fa-sticky-note"></i>
                    </button>
                    <button class="btn btn-success" style="padding: 0.375rem 0.75rem; font-size: 0.875rem; margin-right: 0.5rem;" onclick="adminManager.sendWhatsAppNotification(${request.id})" title="إرسال واتساب">
                        <i class="fab fa-whatsapp"></i>
                    </button>
                    <button class="btn btn-danger" style="padding: 0.375rem 0.75rem; font-size: 0.875rem; margin-right: 0.5rem;" onclick="adminManager.deleteRequest(${request.id})" title="حذف">
                        <i class="fas fa-trash"></i>
                    </button>
                </td>
            </tr>
        `).join('');
    }

    viewHikvisionRequest(id) {
        const request = this.requests.find(r => r.id === id);
        if (!request) return;

        const modal = document.createElement('div');
        modal.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.5); display: flex; justify-content: center; align-items: center; z-index: 10000;';
        modal.innerHTML = `
            <div class="glass-card" style="max-width: 600px; width: 90%; max-height: 90vh; overflow-y: auto; padding: 2rem;">
                <h2 style="color: #f59e0b; margin-bottom: 1.5rem;">تفاصيل طلب Hikvision #${request.requestNumber}</h2>
                <div style="display: grid; gap: 1rem;">
                    <div><strong>الاسم:</strong> ${request.fullName}</div>
                    <div><strong>رقم الهاتف:</strong> ${request.phone}</div>
                    <div><strong>الماركة:</strong> ${request.laptopBrand || '-'}</div>
                    <div><strong>الموديل:</strong> ${request.laptopModel || '-'}</div>
                    <div><strong>الرقم التسلسلي:</strong> ${request.serialNumber || '-'}</div>
                    <div><strong>تاريخ الاستلام:</strong> ${request.receivedDate || '-'}</div>
                    <div><strong>تاريخ الاستكمال المتوقع:</strong> ${request.estimatedCompletionDate || request.estimated_completion_date || '-'}</div>
                    <div><strong>الحالة:</strong> ${request.status || '-'}</div>
                    <div><strong>الشدة:</strong> ${request.severity || '-'}</div>
                    <div><strong>وصف المشكلة:</strong> ${request.problemDescription || '-'}</div>
                    <div><strong>من سجل البيانات:</strong> ${request.recordedBy || request.recorded_by || '-'}</div>
                    <div><strong>الملاحظات:</strong> ${request.notes || '-'}</div>
                    ${request.deviceImage ? `
                        <div>
                            <strong>صورة الجهاز:</strong>
                            <div style="margin-top: 0.5rem;">
                                <img src="${request.deviceImage}" style="max-width: 100%; max-height: 300px; border-radius: 8px; border: 2px solid #f59e0b;">
                            </div>
                        </div>
                    ` : ''}
                </div>
                <button class="btn btn-primary" style="width: 100%; margin-top: 1.5rem;" onclick="this.closest('div[style*=fixed]').remove()">إغلاق</button>
            </div>
        `;
        document.body.appendChild(modal);
    }

    viewHikvisionImage(imageSrc) {
        const modal = document.createElement('div');
        modal.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.8); display: flex; justify-content: center; align-items: center; z-index: 10000;';
        modal.innerHTML = `
            <div style="max-width: 90%; max-height: 90%;">
                <img src="${imageSrc}" style="max-width: 100%; max-height: 90vh; border-radius: 8px; border: 2px solid #f59e0b;">
                <button class="btn btn-danger" style="position: absolute; top: 20px; right: 20px; padding: 0.5rem 1rem;" onclick="this.closest('div[style*=fixed]').remove()">إغلاق</button>
            </div>
        `;
        document.body.appendChild(modal);
        modal.onclick = (e) => {
            if (e.target === modal) modal.remove();
        };
    }

    addHikvisionNote(id) {
        const request = this.requests.find(r => r.id === id);
        if (!request) return;

        const note = prompt('أدخل الملاحظة:');
        if (!note) return;

        fetch(`/api/requests/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ notes: (request.notes || '') + '\n' + note })
        }).then(() => {
            alert('تم إضافة الملاحظة بنجاح');
            this.loadRequests();
            this.renderHikvisionRequestsTable();
        });
    }

    updateEstimatedDate(id, date) {
        fetch(`/api/requests/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ estimatedCompletionDate: date })
        }).then(() => {
            this.loadRequests();
        });
    }

    updateSeverity(id, severity) {
        fetch(`/api/requests/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ severity })
        }).then(() => {
            this.loadRequests();
        });
    }

    sendWhatsAppNotification(id) {
        const request = this.requests.find(r => r.id === id);
        if (!request) return;

        const message = `مرحباً ${request.fullName}، نود إعلامك بأن طلب Hikvision #${request.requestNumber} بحالة: ${request.status}`;
        const whatsappUrl = `https://wa.me/${request.phone.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`;
        window.open(whatsappUrl, '_blank');
    }

    exportHikvisionMonthlyReport() {
        const hikvisionRequests = this.requests.filter(r => 
            (r.requestType === 'hikvision' || r.request_type === 'hikvision')
        );

        if (hikvisionRequests.length === 0) {
            alert('لا توجد طلبات Hikvision للتصدير');
            return;
        }

        const currentMonth = new Date().toLocaleDateString('ar-EG', { month: 'long', year: 'numeric' });
        const report = `
تقرير Hikvision الشهري - ${currentMonth}
═══════════════════════════════════

إجمالي الطلبات: ${hikvisionRequests.length}
المكتملة: ${hikvisionRequests.filter(r => r.status === 'Delivered').length}
قيد الانتظار: ${hikvisionRequests.filter(r => r.status !== 'Delivered').length}

أكثر الموديلات طلباً:
${this.calculateHikvisionStatistics(hikvisionRequests).topModels.map((m, i) => `${i + 1}. ${m.name}: ${m.count}`).join('\n')}
        `;

        const blob = new Blob([report], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `hikvision_monthly_report_${new Date().toISOString().slice(0, 10)}.txt`;
        a.click();
        URL.revokeObjectURL(url);
    }

    logoutHikvision() {
        sessionStorage.removeItem('hikvisionAuthenticated');
        this.renderHikvisionRequests();
    }

    async deleteAllHikvisionRequests() {
        const hikvisionRequests = this.requests.filter(r => 
            (r.requestType === 'hikvision' || r.request_type === 'hikvision')
        );

        if (hikvisionRequests.length === 0) {
            alert('لا توجد طلبات Hikvision للحذف');
            return;
        }

        if (!confirm(`هل أنت متأكد من حذف جميع طلبات Hikvision (${hikvisionRequests.length} طلب)؟\n\nهذا الإجراء لا يمكن التراجع عنه!`)) {
            return;
        }

        try {
            let deletedCount = 0;
            for (const request of hikvisionRequests) {
                const response = await fetch(`/api/requests/${request.id}`, {
                    method: 'DELETE'
                });
                if (response.ok) {
                    deletedCount++;
                }
            }

            alert(`تم حذف ${deletedCount} طلب Hikvision بنجاح`);
            await this.loadRequests();
            this.renderHikvisionRequestsTable();
        } catch (error) {
            console.error('Error deleting all Hikvision requests:', error);
            alert('فشل حذف الطلبات');
        }
    }

    /**
     * Export Hikvision requests to Excel
     */
    async exportHikvisionRequestsToExcel() {
        try {
            loading.show('جاري تصدير البيانات...');

            // Filter requests where requestType is hikvision
            const hikvisionRequests = this.requests.filter(r => 
                (r.requestType === 'hikvision' || r.request_type === 'hikvision')
            );

            if (hikvisionRequests.length === 0) {
                toast.error('لا توجد طلبات Hikvision للتصدير');
                loading.hide();
                return;
            }

            // Check if XLSX is available
            if (typeof XLSX === 'undefined') {
                toast.error('مكتبة Excel غير متاحة');
                loading.hide();
                return;
            }

            // Prepare data for Excel
            const excelData = hikvisionRequests.map(request => ({
                'رقم الطلب': request.requestNumber,
                'اسم العميل': request.fullName,
                'رقم الهاتف': request.phone,
                'من سجل البيانات': request.recordedBy || request.recorded_by || '',
                'ماركة اللابتوب': request.laptopBrand || '',
                'موديل اللابتوب': request.laptopModel || '',
                'الرقم التسلسلي': request.serialNumber || '',
                'وصف المشكلة': request.problemDescription || '',
                'الحالة': request.status,
                'الأولوية': request.priority,
                'التكلفة': request.cost || 0,
                'الفني': request.technician || '',
                'تاريخ الاستلام': request.receivedDate || '',
                'تاريخ الاستلام المتوقع': request.estimatedCompletionDate ? Utils.formatDate(request.estimatedCompletionDate) : (request.estimated_completion_date ? Utils.formatDate(request.estimated_completion_date) : ''),
                'تاريخ الإنشاء': Utils.formatDate(request.createdAt),
                'ملاحظات': request.notes || '',
                'رد الإدارة': request.adminReply || ''
            }));

            // Create worksheet
            const worksheet = XLSX.utils.json_to_sheet(excelData);

            // Create workbook
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'طلبات Hikvision');

            // Generate filename with timestamp
            const timestamp = new Date().toISOString().slice(0, 10);
            const filename = `hikvision_requests_${timestamp}.xlsx`;

            // Download file
            XLSX.writeFile(workbook, filename);

            loading.hide();
            toast.success('تم تصدير البيانات بنجاح');
        } catch (error) {
            loading.hide();
            console.error('Error exporting to Excel:', error);
            toast.error('فشل تصدير البيانات');
        }
    }

    // Static wrapper methods for global access
    static toggleSelectAllResults() {
        if (window.adminManager) {
            window.adminManager.toggleSelectAllResults();
        }
    }

    static handleResultCheckboxChange(checkbox) {
        if (window.adminManager) {
            window.adminManager.handleResultCheckboxChange(checkbox);
        }
    }

    static openSearchResultEdit(type, id) {
        if (window.adminManager) {
            window.adminManager.openSearchResultEdit(type, id);
        }
    }
}

// Create global instance
const adminManager = new AdminManager();

// Make it available globally
window.adminManager = adminManager;

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', async () => {
    if (document.getElementById('adminDashboard')) {
        await adminManager.init();
    }
});
