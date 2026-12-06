// Staff self-registration. The server decides everything: it validates the
// fields, stores the password hashed and leaves the account pending until the
// owner approves it. Nothing here can activate an account.
(function () {
    const form = document.getElementById('staffRegisterForm');
    if (!form) return;

    const errorBox = document.getElementById('registerError');
    const errorText = document.getElementById('registerErrorText');
    const submitBtn = document.getElementById('registerSubmit');

    function showError(message) {
        if (errorText) errorText.textContent = message;
        if (errorBox) errorBox.style.display = 'block';
    }

    function clearError() {
        if (errorBox) errorBox.style.display = 'none';
    }

    form.addEventListener('submit', async function (event) {
        event.preventDefault();
        clearError();

        const payload = {
            name: form.name.value.trim(),
            phone: form.phone.value.trim(),
            username: form.username.value.trim(),
            password: form.password.value
        };

        if (payload.name.length < 3) return showError('اكتب الاسم بالكامل');
        if (!/^[0-9+\s-]{8,20}$/.test(payload.phone)) return showError('اكتب رقم موبايل صحيح');
        if (!/^[A-Za-z0-9._\u0600-\u06FF-]{3,32}$/.test(payload.username)) return showError('اسم المستخدم من 3 لـ 32 حرف، حروف وأرقام فقط');
        if (payload.password.length < 8) return showError('كلمة المرور لازم تكون 8 حروف على الأقل');

        if (submitBtn) submitBtn.disabled = true;

        try {
            const response = await fetch('/api/staff/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await response.json().catch(function () { return {}; });

            if (!response.ok) {
                showError(data.message || 'حصلت مشكلة، جرب تاني');
                return;
            }

            document.getElementById('registerFormWrap').style.display = 'none';
            document.getElementById('registerDone').style.display = 'block';
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (error) {
            showError('تعذر الاتصال بالسيرفر، جرب تاني');
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });
})();
