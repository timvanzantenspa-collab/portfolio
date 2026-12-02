(() => {
    const dialog = document.getElementById('contactChallenge');
    if (!dialog) return;

    const canvas = document.getElementById('contactCanvas');
    const context = canvas.getContext('2d');
    const canvasWrap = document.querySelector('.contact-canvas-wrap');
    const brushCursor = document.getElementById('contactBrushCursor');
    const revealButton = document.getElementById('contactReveal');
    const status = document.getElementById('contactChallengeStatus');
    const gardenFlowers = document.getElementById('contactGardenFlowers');
    const gardenStatus = document.getElementById('contactGardenStatus');
    const colorButtons = [...dialog.querySelectorAll('.contact-color')];
    const strokes = [];
    const svgNamespace = 'http://www.w3.org/2000/svg';
    const flowerColors = {
        blue: '#0101FF',
        coral: '#ff6b6b',
        sunshine: '#ffd166',
        mint: '#43aa8b',
    };
    let activeStroke = null;
    let challengeId = '';
    let proofNonce = null;
    let revealToken = '';
    let challengeRequestId = 0;
    let gardenRequestId = 0;
    let selectedColor = 'blue';
    let startedAt = 0;
    let timer = 0;
    let activeTrigger = null;
    let keyboardPoint = { x: .5, y: .5 };
    let keyboardStroke = null;

    const message = (id) => document.getElementById(id).textContent.trim();
    const rateLimitMessage = (seconds) => message('contactRateLimitMessage').replace('{seconds}', seconds);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    function renderGardenFlower(flower) {
        const figure = document.createElement('figure');
        figure.className = 'contact-garden-flower';
        figure.setAttribute('role', 'listitem');
        figure.style.setProperty('--flower-tilt', `${(Math.random() * 8 - 4).toFixed(1)}deg`);
        figure.style.setProperty('--flower-shift', `${(Math.random() * 6 - 3).toFixed(1)}px`);

        const svg = document.createElementNS(svgNamespace, 'svg');
        svg.setAttribute('viewBox', flower.view_box);
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', message('contactGardenFlowerLabel'));
        svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
        const art = document.createElementNS(svgNamespace, 'g');
        art.setAttribute('data-wind-flower', '');
        for (const stroke of flower.strokes) {
            const color = flowerColors[stroke.color];
            if (!color || !Array.isArray(stroke.points)) continue;
            const points = stroke.points
                .filter(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))
                .map(point => `${point[0]},${point[1]}`)
                .join(' ');
            if (!points) continue;
            const polyline = document.createElementNS(svgNamespace, 'polyline');
            polyline.setAttribute('points', points);
            polyline.setAttribute('fill', 'none');
            polyline.setAttribute('stroke', color);
            polyline.setAttribute('stroke-width', '.009');
            polyline.setAttribute('stroke-linecap', 'round');
            polyline.setAttribute('stroke-linejoin', 'round');
            art.append(polyline);
        }
        svg.append(art);
        figure.append(svg);
        return figure;
    }

    async function loadGarden() {
        const requestId = ++gardenRequestId;
        gardenFlowers.replaceChildren();
        gardenStatus.textContent = message('contactGardenLoading');
        try {
            const response = await fetch('/api/contact/garden', { cache: 'no-store' });
            const result = await response.json();
            if (requestId !== gardenRequestId) return;
            if (!response.ok) throw new Error(result.error || 'garden_unavailable');
            const flowers = Array.isArray(result.flowers) ? result.flowers.slice(0, 25) : [];
            flowers.forEach(flower => gardenFlowers.append(renderGardenFlower(flower)));
            gardenStatus.textContent = flowers.length ? '' : message('contactGardenEmpty');
        } catch (error) {
            if (requestId === gardenRequestId) {
                gardenStatus.textContent = message('contactGardenUnavailable');
            }
        }
    }

    function hasLeadingZeroBits(digest, bits) {
        const wholeBytes = Math.floor(bits / 8);
        const remainingBits = bits % 8;
        for (let index = 0; index < wholeBytes; index += 1) {
            if (digest[index] !== 0) return false;
        }
        return !remainingBits || (digest[wholeBytes] >> (8 - remainingBits)) === 0;
    }

    async function solveProof(id, bits) {
        if (!window.crypto?.subtle) throw new Error('proof_unavailable');
        const encoder = new TextEncoder();
        for (let batchStart = 0; batchStart <= 1_000_000; batchStart += 32) {
            for (let nonce = batchStart; nonce <= Math.min(batchStart + 31, 1_000_000); nonce += 1) {
                if (challengeId !== id) return null;
                const digest = new Uint8Array(await window.crypto.subtle.digest(
                    'SHA-256',
                    encoder.encode(`${id}:${nonce}`),
                ));
                if (hasLeadingZeroBits(digest, bits)) return String(nonce);
            }
            await new Promise(resolve => window.setTimeout(resolve, 0));
        }
        throw new Error('proof_unsolved');
    }

    function honeypotValues() {
        return {
            website: document.getElementById('contactWebsiteHoneypot').value,
            email: document.getElementById('contactEmailHoneypot').value,
        };
    }

    function drawingIsReady() {
        return strokes.length >= 3 && new Set(strokes.map(stroke => stroke.color)).size >= 2;
    }

    function updateStatus() {
        if (!challengeId) return;
        const remaining = Math.max(0, 9 - Math.floor((performance.now() - startedAt) / 1000));
        const colorCount = new Set(strokes.map(stroke => stroke.color)).size;
        if (strokes.length > 0 && colorCount === 1) {
            status.textContent = message('contactNeedColorsMessage');
        } else if (!remaining && proofNonce && drawingIsReady()) {
            status.textContent = message('contactReadyMessage');
        } else {
            status.textContent = '';
        }
        revealButton.disabled = remaining > 0 || !proofNonce || !drawingIsReady();
    }

    function resizeCanvas() {
        const pixelRatio = window.devicePixelRatio || 1;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (!width || !height) return;
        canvas.width = Math.round(width * pixelRatio);
        canvas.height = Math.round(height * pixelRatio);
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        redraw();
    }

    function drawStroke(stroke) {
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (!stroke.points.length) return;
        context.beginPath();
        context.strokeStyle = colorButtons.find(button => button.dataset.color === stroke.color)?.dataset.ink
            || getComputedStyle(colorButtons.find(button => button.dataset.color === stroke.color)).backgroundColor;
        context.fillStyle = context.strokeStyle;
        context.lineWidth = Math.max(3, width * .009);
        context.lineCap = 'round';
        context.lineJoin = 'round';
        context.moveTo(stroke.points[0][0] * width, stroke.points[0][1] * height);
        for (const point of stroke.points.slice(1)) {
            context.lineTo(point[0] * width, point[1] * height);
        }
        if (stroke.points.length === 1) {
            context.lineTo(stroke.points[0][0] * width + .1, stroke.points[0][1] * height + .1);
        }
        context.stroke();
    }

    function redraw() {
        context.clearRect(0, 0, canvas.width, canvas.height);
        strokes.forEach(drawStroke);
    }

    function normalizedPoint(event) {
        const rectangle = canvas.getBoundingClientRect();
        return [
            Math.min(1, Math.max(0, (event.clientX - rectangle.left) / rectangle.width)),
            Math.min(1, Math.max(0, (event.clientY - rectangle.top) / rectangle.height)),
        ];
    }

    function showBrushCursor(event) {
        const rectangle = canvas.getBoundingClientRect();
        if (!rectangle.width || !rectangle.height) return;
        const x = Math.min(
            canvas.clientWidth,
            Math.max(0, (event.clientX - rectangle.left) / rectangle.width * canvas.clientWidth),
        );
        const y = Math.min(
            canvas.clientHeight,
            Math.max(0, (event.clientY - rectangle.top) / rectangle.height * canvas.clientHeight),
        );
        brushCursor.style.left = `${x}px`;
        brushCursor.style.top = `${y}px`;
        canvasWrap.classList.add('is-pointer-over');
    }

    function beginStroke(point) {
        activeStroke = { color: selectedColor, points: [point] };
        strokes.push(activeStroke);
        drawStroke(activeStroke);
        updateStatus();
    }

    function addPoint(point) {
        if (!activeStroke) return;
        activeStroke.points.push(point);
        drawStroke(activeStroke);
    }

    function endStroke() {
        if (activeStroke && activeStroke.points.length === 1) {
            activeStroke.points.push([...activeStroke.points[0]]);
            drawStroke(activeStroke);
        }
        activeStroke = null;
        updateStatus();
    }

    async function startChallenge() {
        const requestId = ++challengeRequestId;
        challengeId = '';
        proofNonce = null;
        revealToken = '';
        strokes.length = 0;
        status.textContent = message('contactStartMessage');
        revealButton.disabled = true;
        document.getElementById('contactEmailResult').hidden = true;
        const emailLink = document.getElementById('contactEmailLink');
        emailLink.removeAttribute('href');
        emailLink.textContent = '';
        status.textContent = '';
        resizeCanvas();
        try {
            const response = await fetch('/api/contact/challenge/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(honeypotValues()),
                cache: 'no-store',
            });
            const result = await response.json();
            if (requestId !== challengeRequestId) return;
            if (response.status === 429 && result.error === 'rate_limited') {
                status.textContent = rateLimitMessage(result.retry_after);
                return;
            }
            if (!response.ok) throw new Error(result.error || 'unavailable');
            challengeId = result.challenge_id;
            startedAt = performance.now();
            updateStatus();
            const activeChallengeId = challengeId;
            solveProof(activeChallengeId, result.proof_of_work_bits).then(nonce => {
                if (!nonce || challengeId !== activeChallengeId) return;
                proofNonce = nonce;
                updateStatus();
            }).catch(() => {
                if (challengeId !== activeChallengeId) return;
                status.textContent = message('contactUnavailableMessage');
                revealButton.disabled = true;
            });
            timer = window.setInterval(updateStatus, 250);
            canvas.focus({ preventScroll: true });
        } catch (error) {
            if (requestId === challengeRequestId) {
                status.textContent = message('contactUnavailableMessage');
            }
        }
    }

    function openChallenge(trigger) {
        if (dialog.open) return;
        activeTrigger = trigger;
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
        loadGarden();
        startChallenge();
    }

    function closeChallenge() {
        if (!dialog.open || dialog.classList.contains('is-closing')) return;
        challengeRequestId += 1;
        challengeId = '';
        proofNonce = null;
        revealToken = '';
        window.clearInterval(timer);
        const finishClose = () => {
            dialog.classList.remove('is-closing');
            dialog.close();
            const emailLink = document.getElementById('contactEmailLink');
            emailLink.removeAttribute('href');
            emailLink.textContent = '';
            document.getElementById('contactEmailResult').hidden = true;
            activeTrigger?.focus({ preventScroll: true });
        };
        if (reducedMotion.matches) {
            finishClose();
            return;
        }
        dialog.classList.add('is-closing');
        window.setTimeout(finishClose, 144);
    }

    async function fetchContactEmail() {
        const response = await fetch('/api/contact/email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ...honeypotValues(),
                reveal_token: revealToken,
            }),
            cache: 'no-store',
        });
        const result = await response.json();
        if (response.status === 429 && result.error === 'rate_limited') {
            revealToken = '';
            status.textContent = rateLimitMessage(result.retry_after);
            return;
        }
        if (!response.ok) {
            if (result.error === 'expired' || result.error === 'invalid_token') {
                revealToken = '';
                status.textContent = message('contactExpiredMessage');
                return;
            }
            throw new Error(result.error || 'unavailable');
        }
        revealToken = '';
        const emailLink = document.getElementById('contactEmailLink');
        emailLink.href = `mailto:${result.email}`;
        emailLink.textContent = result.email;
        document.getElementById('contactEmailResult').hidden = false;
        status.textContent = message('contactReadyMessage');
        emailLink.focus({ preventScroll: true });
    }

    async function revealEmail() {
        if (revealButton.disabled) return;
        revealButton.disabled = true;
        status.textContent = message('contactStartMessage');
        if (revealToken) {
            try {
                await fetchContactEmail();
            } catch (error) {
                status.textContent = message('contactUnavailableMessage');
                revealButton.disabled = !revealToken;
            }
            return;
        }
        if (!challengeId || !proofNonce) return;
        try {
            const response = await fetch('/api/contact/challenge/complete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...honeypotValues(),
                    challenge_id: challengeId,
                    proof_nonce: proofNonce,
                    strokes,
                }),
                cache: 'no-store',
            });
            const result = await response.json();
            if (response.status === 429 && result.error === 'wait') {
                startedAt = performance.now() - (9 - result.remaining_seconds) * 1000;
                updateStatus();
                return;
            }
            if (response.status === 429 && result.error === 'rate_limited') {
                challengeId = '';
                proofNonce = null;
                window.clearInterval(timer);
                status.textContent = rateLimitMessage(result.retry_after);
                return;
            }
            if (!response.ok) {
                if (result.error === 'expired' || result.error === 'invalid_challenge' || result.error === 'invalid_proof') {
                    challengeId = '';
                    proofNonce = null;
                    status.textContent = message('contactExpiredMessage');
                    return;
                }
                if (result.error === 'invalid_drawing') {
                    status.textContent = new Set(strokes.map(stroke => stroke.color)).size === 1
                        ? message('contactNeedColorsMessage')
                        : message('contactInvalidMessage');
                    return;
                }
                throw new Error(result.error || 'unavailable');
            }
            revealToken = result.reveal_token;
            challengeId = '';
            proofNonce = null;
            window.clearInterval(timer);
            loadGarden();
            await fetchContactEmail();
        } catch (error) {
            status.textContent = message('contactUnavailableMessage');
            if (revealToken) revealButton.disabled = false;
            else updateStatus();
        }
    }

    document.addEventListener('click', event => {
        const trigger = event.target instanceof Element ? event.target.closest('[data-contact-trigger]') : null;
        if (trigger) openChallenge(trigger);
    });

    dialog.querySelectorAll('[data-contact-close]').forEach(button => button.addEventListener('click', closeChallenge));
    dialog.addEventListener('cancel', event => {
        event.preventDefault();
        closeChallenge();
    });
    dialog.addEventListener('click', event => {
        if (event.target === dialog) closeChallenge();
    });

    colorButtons.forEach(button => button.addEventListener('click', () => {
        selectedColor = button.dataset.color;
        brushCursor.dataset.color = selectedColor;
        colorButtons.forEach(colorButton => {
            const selected = colorButton === button;
            colorButton.classList.toggle('is-selected', selected);
            colorButton.setAttribute('aria-pressed', String(selected));
        });
        if (keyboardStroke) keyboardStroke.color = selectedColor;
    }));

    canvas.addEventListener('pointerdown', event => {
        event.preventDefault();
        showBrushCursor(event);
        canvas.setPointerCapture(event.pointerId);
        beginStroke(normalizedPoint(event));
    });
    canvas.addEventListener('pointermove', event => {
        showBrushCursor(event);
        if (activeStroke && event.buttons) addPoint(normalizedPoint(event));
    });
    canvas.addEventListener('pointerenter', showBrushCursor);
    canvas.addEventListener('pointerleave', () => canvasWrap.classList.remove('is-pointer-over'));
    canvas.addEventListener('pointerup', endStroke);
    canvas.addEventListener('pointercancel', endStroke);

    canvas.addEventListener('keydown', event => {
        const step = event.shiftKey ? .05 : .02;
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)) event.preventDefault();
        if (event.key === 'ArrowLeft') keyboardPoint.x = Math.max(0, keyboardPoint.x - step);
        if (event.key === 'ArrowRight') keyboardPoint.x = Math.min(1, keyboardPoint.x + step);
        if (event.key === 'ArrowUp') keyboardPoint.y = Math.max(0, keyboardPoint.y - step);
        if (event.key === 'ArrowDown') keyboardPoint.y = Math.min(1, keyboardPoint.y + step);
        if (event.key === ' ' && !event.repeat) {
            if (!keyboardStroke) {
                beginStroke([keyboardPoint.x, keyboardPoint.y]);
                keyboardStroke = activeStroke;
            } else {
                endStroke();
                keyboardStroke = null;
            }
        } else if (keyboardStroke && event.key.startsWith('Arrow')) {
            addPoint([keyboardPoint.x, keyboardPoint.y]);
        }
    });
    canvas.addEventListener('keyup', event => {
        if (event.key === ' ' && keyboardStroke) {
            endStroke();
            keyboardStroke = null;
        }
    });

    document.getElementById('contactClear').addEventListener('click', () => {
        strokes.length = 0;
        activeStroke = null;
        keyboardStroke = null;
        redraw();
        updateStatus();
        canvas.focus({ preventScroll: true });
    });
    revealButton.addEventListener('click', revealEmail);
    window.addEventListener('resize', () => {
        if (dialog.open) resizeCanvas();
    });
})();
