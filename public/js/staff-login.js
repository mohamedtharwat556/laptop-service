// Login is validated by the server only (/api/auth/login).
class StaffLoginManager {
    constructor() {
        this.init();
    }

    init() {
        const form = document.getElementById('staffLoginForm');
        if (form) {
            form.addEventListener('submit', (e) => this.handleLogin(e));
        }
        this.checkExistingSession();
    }

    checkExistingSession() {
        const loggedInStaff = localStorage.getItem('loggedInStaff');
        if (loggedInStaff) {
            try {
                const staff = JSON.parse(loggedInStaff);
                this.redirectToRequestPage(staff.name, staff.role);
            } catch (e) {
                localStorage.removeItem('loggedInStaff');
            }
        }
    }

    async handleLogin(e) {
        e.preventDefault();

        const form = e.target;
        const username = form.querySelector('[name="username"]').value.trim();
        const password = form.querySelector('[name="password"]').value;
        const errorDiv = document.getElementById('loginError');
        const errorMessage = document.getElementById('errorMessage');
        const submitBtn = form.querySelector('button[type="submit"]') || form.querySelector('button');

        if (submitBtn) submitBtn.disabled = true;

        try {
            const response = await fetch('/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password })
            });
            const data = await response.json().catch(() => ({}));

            if (!response.ok || !data.user) {
                if (errorDiv) errorDiv.style.display = 'block';
                if (errorMessage) errorMessage.textContent = data.message || 'اسم المستخدم أو كلمة المرور غير صحيحة';
                return;
            }

            const staffInfo = {
                name: data.user.name,
                username: data.user.username,
                role: data.user.role,
                loginTime: new Date().toISOString()
            };

            localStorage.setItem('loggedInStaff', JSON.stringify(staffInfo));
            sessionStorage.setItem('YAS_currentUser', JSON.stringify({ username: staffInfo.username, name: staffInfo.name }));
            sessionStorage.setItem('YAS_userRole', staffInfo.role);

            if (errorDiv) errorDiv.style.display = 'none';

            this.redirectToRequestPage(staffInfo.name, staffInfo.role);
        } catch (err) {
            if (errorDiv) errorDiv.style.display = 'block';
            if (errorMessage) errorMessage.textContent = 'تعذر الاتصال بالسيرفر، جرب تاني';
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    }

    redirectToRequestPage(staffName, role) {
        // Get the redirect target from the URL, otherwise send the admin and the
        // section managers to the dashboard and the rest to the request form.
        const urlParams = new URLSearchParams(window.location.search);
        const dashboardRoles = ['admin', 'company', 'receiver', 'technician', 'delivery'];
        const fallback = dashboardRoles.indexOf(role) !== -1 ? 'admin.html' : 'customer.html';
        const redirect = urlParams.get('redirect') || fallback;

        // Add staff name as parameter
        const redirectUrl = `${redirect}?staff=${encodeURIComponent(staffName)}`;
        window.location.href = redirectUrl;
    }
}

// Initialize
const staffLoginManager = new StaffLoginManager();

// Toggle password visibility
function togglePassword() {
    const passwordInput = document.getElementById('passwordInput');
    const eyeIcon = document.getElementById('eyeIcon');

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
