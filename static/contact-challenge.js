(() => {
    const dialog = document.getElementById('contactChallenge');
    if (!dialog) return;

    const widgetContainer = document.getElementById('contactTurnstile');
    const revealButton = document.getElementById('contactReveal');
    const status = document.getElementById('contactChallengeStatus');
    const emailResult = document.getElementById('contactEmailResult');
    const emailLink = document.getElementById('contactEmailLink');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let activeTrigger = null;
    let captchaWidget = null;
    let captchaToken = '';
    let captchaApiPromise = null;
    let requestController = null;
    let requestInProgress = false;

    function message(id) {
        return document.getElementById(id).textContent.trim();
    }

    function setStatus(id) {
        status.textContent = message(id);
    }

    function clearEmail() {
        emailLink.removeAttribute('href');
        emailLink.textContent = '';
        emailResult.hidden = true;
    }

    function resetCaptcha() {
        captchaToken = '';
        revealButton.disabled = true;
        if (captchaWidget !== null && window.turnstile) {
            window.turnstile.reset(captchaWidget);
        }
    }

    function loadTurnstile() {
        if (window.turnstile) return Promise.resolve(window.turnstile);
        if (captchaApiPromise) return captchaApiPromise;

        captchaApiPromise = new Promise((resolve, reject) => {
            let script = document.querySelector('script[data-contact-turnstile]');
            const onLoad = () => {
                if (!window.turnstile) {
                    script.remove();
                    reject(new Error('Turnstile API did not initialize.'));
                    return;
                }
                window.turnstile.ready(() => resolve(window.turnstile));
            };
            const onError = () => {
                script.remove();
                reject(new Error('Turnstile API failed to load.'));
            };

            if (!script) {
                script = document.createElement('script');
                script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
                script.async = true;
                script.dataset.contactTurnstile = '';
            }
            script.addEventListener('load', onLoad, { once: true });
            script.addEventListener('error', onError, { once: true });
            if (!script.isConnected) document.head.append(script);
        }).catch(error => {
            captchaApiPromise = null;
            throw error;
        });
        return captchaApiPromise;
    }

    async function initializeCaptcha() {
        if (!dialog.dataset.siteKey) {
            setStatus('contactNotConfigured');
            return;
        }
        setStatus('contactCaptchaLoading');
        try {
            const turnstile = await loadTurnstile();
            if (!dialog.open) return;
            if (captchaWidget === null) {
                captchaWidget = turnstile.render(widgetContainer, {
                    sitekey: dialog.dataset.siteKey,
                    action: 'email_reveal',
                    size: window.matchMedia('(max-width: 360px)').matches ? 'compact' : 'normal',
                    language: document.documentElement.lang || 'auto',
                    callback: token => {
                        captchaToken = token;
                        revealButton.disabled = false;
                        status.textContent = '';
                    },
                    'expired-callback': () => {
                        resetCaptcha();
                        setStatus('contactCaptchaExpired');
                    },
                    'error-callback': () => {
                        resetCaptcha();
                        setStatus('contactCaptchaUnavailable');
                    },
                });
            } else {
                turnstile.reset(captchaWidget);
            }
        } catch (error) {
            console.error('Could not load Cloudflare Turnstile:', error);
            setStatus('contactCaptchaUnavailable');
        }
    }

    function openChallenge(trigger) {
        if (dialog.open) return;
        activeTrigger = trigger;
        clearEmail();
        resetCaptcha();
        dialog.showModal();
        const triggerRect = trigger.getBoundingClientRect();
        const dialogRect = dialog.getBoundingClientRect();
        const originX = ((triggerRect.left + triggerRect.width / 2 - dialogRect.left) / dialogRect.width) * 100;
        const originY = ((triggerRect.top + triggerRect.height / 2 - dialogRect.top) / dialogRect.height) * 100;
        dialog.style.setProperty('--contact-origin-x', `${Math.min(100, Math.max(0, originX))}%`);
        dialog.style.setProperty('--contact-origin-y', `${Math.min(100, Math.max(0, originY))}%`);
        if (!reducedMotion.matches) {
            dialog.classList.add('is-entering');
            requestAnimationFrame(() => requestAnimationFrame(() => dialog.classList.remove('is-entering')));
        }
        initializeCaptcha();
    }

    function closeChallenge() {
        if (!dialog.open || dialog.classList.contains('is-closing')) return;
        requestController?.abort();
        const finishClose = () => {
            dialog.classList.remove('is-closing');
            dialog.close();
            clearEmail();
            resetCaptcha();
            status.textContent = '';
            activeTrigger?.focus({ preventScroll: true });
        };
        if (reducedMotion.matches) {
            finishClose();
            return;
        }
        dialog.classList.add('is-closing');
        window.setTimeout(finishClose, 144);
    }

    async function revealEmail() {
        if (revealButton.disabled || !captchaToken || requestInProgress) return;
        requestInProgress = true;
        revealButton.disabled = true;
        setStatus('contactCaptchaLoading');
        const controller = new AbortController();
        requestController = controller;
        try {
            const response = await fetch('/api/contact/email', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    turnstile_token: captchaToken,
                    website: document.getElementById('contactWebsiteHoneypot').value,
                    email: document.getElementById('contactEmailHoneypot').value,
                }),
                cache: 'no-store',
                signal: controller.signal,
            });
            const result = await response.json();
            if (!response.ok) {
                resetCaptcha();
                if (result.error === 'captcha_failed' || result.error === 'captcha_required') {
                    setStatus('contactCaptchaFailed');
                } else if (result.error === 'not_configured') {
                    setStatus('contactNotConfigured');
                } else if (result.error === 'captcha_unavailable') {
                    setStatus('contactCaptchaUnavailable');
                } else {
                    setStatus('contactRevealError');
                }
                return;
            }
            if (typeof result.email !== 'string' || !result.email) {
                throw new Error('The email reveal response did not contain an address.');
            }
            captchaToken = '';
            emailLink.href = `mailto:${result.email}`;
            emailLink.textContent = result.email;
            emailResult.hidden = false;
            setStatus('contactEmailRevealed');
            emailLink.focus({ preventScroll: true });
        } catch (error) {
            if (error.name === 'AbortError') return;
            console.error('Could not reveal the contact email:', error);
            if (dialog.open) {
                resetCaptcha();
                setStatus('contactRevealError');
            }
        } finally {
            requestInProgress = false;
            if (requestController === controller) requestController = null;
        }
    }

    document.addEventListener('click', event => {
        const trigger = event.target instanceof Element ? event.target.closest('[data-contact-trigger]') : null;
        if (trigger) openChallenge(trigger);
    });

    dialog.querySelectorAll('[data-contact-close]').forEach(button => button.addEventListener('click', closeChallenge));
    revealButton.addEventListener('click', revealEmail);
    dialog.addEventListener('cancel', event => {
        event.preventDefault();
        closeChallenge();
    });
    dialog.addEventListener('click', event => {
        if (event.target === dialog) closeChallenge();
    });
})();
