(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    const flowers = new Set();
    let animationFrame = null;
    let motionTime = 0;
    let previousFrameTime = 0;
    let pointerX = 0;
    let pointerY = 0;
    let pointerVelocityX = 0;
    let pointerUpdatedAt = 0;

    function registerFlowers(root) {
        if (!(root instanceof Element)) return;
        if (root.matches('[data-wind-flower]')) flowers.add(root);
        root.querySelectorAll('[data-wind-flower]').forEach(flower => flowers.add(flower));
    }

    function unregisterFlowers(root) {
        if (!(root instanceof Element)) return;
        if (root.matches('[data-wind-flower]')) flowers.delete(root);
        root.querySelectorAll('[data-wind-flower]').forEach(flower => flowers.delete(flower));
    }

    function gradient(index, seed) {
        const value = Math.sin(index * 127.1 + seed * 311.7) * 43758.5453;
        return (value - Math.floor(value)) * 2 - 1;
    }

    function perlin(position, seed) {
        const cell = Math.floor(position);
        const fraction = position - cell;
        const fade = fraction ** 3 * (fraction * (fraction * 6 - 15) + 10);
        const left = gradient(cell, seed) * fraction;
        const right = gradient(cell + 1, seed) * (fraction - 1);
        return left + (right - left) * fade;
    }

    function pointerGust(centerX, centerY, width, height, timestamp) {
        if (!finePointer.matches || !pointerUpdatedAt) return { angle: 0, shift: 0 };
        const age = timestamp - pointerUpdatedAt;
        if (age > 2200) return { angle: 0, shift: 0 };

        const radius = Math.max(110, Math.min(190, Math.max(width, height) * 1.6));
        const distance = Math.hypot(centerX - pointerX, centerY - pointerY);
        if (distance >= radius) return { angle: 0, shift: 0 };

        const proximity = (1 - distance / radius) ** 2;
        const speed = Math.min(1, Math.abs(pointerVelocityX) * 2) * Math.exp(-age / 240);
        const lingering = 0.3 + 0.7 * Math.exp(-age / 850);
        const intensity = proximity * (0.2 + speed * 0.8) * lingering;
        const awayFromPointer = Math.sign(centerX - pointerX) || -Math.sign(pointerVelocityX) || 1;
        const passing = Math.sign(pointerVelocityX) * speed;

        return {
            angle: awayFromPointer * 1.1 * intensity + passing * 0.4 * intensity,
            shift: awayFromPointer * 0.35 * intensity,
        };
    }

    function animate(timestamp) {
        animationFrame = null;
        if (reducedMotion.matches || document.hidden || !flowers.size) {
            previousFrameTime = 0;
            return;
        }

        if (previousFrameTime) motionTime += Math.min(timestamp - previousFrameTime, 50);
        previousFrameTime = timestamp;

        for (const flower of flowers) {
            if (!flower.isConnected) {
                flowers.delete(flower);
                continue;
            }

            const bounds = flower.getBoundingClientRect();
            if (!bounds.width || !bounds.height) continue;

            const centerX = bounds.left + bounds.width / 2;
            const centerY = bounds.top + bounds.height / 2;
            const field = motionTime * 0.00024 + centerX / 280 + centerY / 720;
            const wind = perlin(field, 1) * 0.65 + perlin(field * 1.7 + 9, 3) * 0.2;
            const gust = pointerGust(centerX, centerY, bounds.width, bounds.height, timestamp);
            const lean = wind + gust.angle;
            const sway = perlin(field + 5.3, 5) * 0.3 + gust.shift;
            flower.style.transform = `translateX(${sway.toFixed(2)}px) rotate(${lean.toFixed(2)}deg)`;
        }

        if (flowers.size) animationFrame = window.requestAnimationFrame(animate);
    }

    function updateAnimation() {
        if (reducedMotion.matches || document.hidden || !flowers.size) {
            if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
            animationFrame = null;
            previousFrameTime = 0;
            if (reducedMotion.matches) {
                flowers.forEach(flower => { flower.style.transform = ''; });
            }
            return;
        }
        if (animationFrame === null) animationFrame = window.requestAnimationFrame(animate);
    }

    document.addEventListener('pointermove', event => {
        if (reducedMotion.matches || !finePointer.matches || event.pointerType !== 'mouse') return;

        const now = performance.now();
        if (pointerUpdatedAt) {
            const elapsed = Math.max(1, now - pointerUpdatedAt);
            const velocity = (event.clientX - pointerX) / elapsed;
            pointerVelocityX = pointerVelocityX * 0.35 + velocity * 0.65;
        }
        pointerX = event.clientX;
        pointerY = event.clientY;
        pointerUpdatedAt = now;
    }, { passive: true });

    const observer = new MutationObserver(records => {
        for (const record of records) {
            record.removedNodes.forEach(unregisterFlowers);
            record.addedNodes.forEach(registerFlowers);
        }
        updateAnimation();
    });

    registerFlowers(document.documentElement);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('visibilitychange', updateAnimation);
    reducedMotion.addEventListener('change', updateAnimation);
    updateAnimation();
})();
