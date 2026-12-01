// Baron login — the hero wave, drawn live on a canvas: a ribbon of lines that
// starts as a thin beam and keeps flowing and twisting, with drifting light
// particles. Same geometry as images/baron-login-wave.svg (the still fallback).
(function () {
	const canvas = document.querySelector(".baron-login-wave-canvas");
	if (!canvas || !canvas.getContext) return;
	const ctx = canvas.getContext("2d");
	const fallback = document.querySelector(".baron-login-wave");
	const reduce_motion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

	// drawing space (scaled to cover the hero, like the SVG's "slice")
	const VW = 1600;
	const VH = 900;
	const Y0 = 450; // the beam runs through the middle, like the reference
	const LINES = 42;
	const STEP = 16;

	let width = 0;
	let height = 0;
	let dpr = 1;
	let scale = 1;
	let off_x = 0;
	let off_y = 0;
	let grad_blue, grad_gold, grad_beam;
	let particles = [];

	const envelope = (x) => {
		const t = Math.max(0, Math.min(1, (x - 300) / 1250));
		return Math.pow(t, 1.5);
	};
	const y_of = (x, t, time) =>
		Y0 +
		envelope(x) *
			(150 *
				Math.sin(x * 0.0062 + 1.3 * t + 0.4 + time * 0.55) *
				(0.6 + 0.4 * Math.cos(t * 3 + time * 0.3)) +
				230 * t * Math.sin(x * 0.0035 + 0.8 - time * 0.32) +
				38 * Math.sin(x * 0.013 + 6 * t + time * 1.05));

	function gradient(stops) {
		const g = ctx.createLinearGradient(0, 0, VW, 0);
		stops.forEach(([at, color]) => g.addColorStop(at, color));
		return g;
	}

	function resize() {
		const rect = canvas.getBoundingClientRect();
		width = rect.width;
		height = rect.height;
		if (!width || !height) return;
		dpr = Math.min(window.devicePixelRatio || 1, 2);
		canvas.width = Math.round(width * dpr);
		canvas.height = Math.round(height * dpr);
		scale = Math.max(width / VW, height / VH);
		off_x = (width - VW * scale) / 2;
		off_y = (height - VH * scale) / 2;

		// colours taken from the reference: light sky-blue lines, bright from
		// the very edge (no fade-in), a little lighter towards the end
		grad_blue = gradient([
			[0, "rgba(110, 184, 240, 0.85)"],
			[0.3, "rgba(125, 195, 248, 0.8)"],
			[0.6, "rgba(140, 207, 255, 0.82)"],
			[1, "rgba(168, 220, 255, 0.85)"],
		]);
		// a few slightly brighter threads (the reference's bright core)
		grad_gold = gradient([
			[0, "rgba(140, 210, 255, 0.9)"],
			[1, "rgba(190, 232, 255, 0.95)"],
		]);
		grad_beam = ctx.createLinearGradient(0, 0, 560, 0);
		grad_beam.addColorStop(0, "rgba(110, 184, 240, 0.9)");
		grad_beam.addColorStop(1, "rgba(150, 212, 255, 0.95)");

		particles = Array.from({ length: 130 }, () => ({
			x: 200 + Math.random() * (VW - 200),
			t: Math.random() * 1.3 - 0.65,
			spread: (Math.random() - 0.5) * 2,
			r: [0.6, 0.8, 1, 1.2, 1.6][Math.floor(Math.random() * 5)],
			alpha: 0.25 + Math.random() * 0.65,
			speed: 0.15 + Math.random() * 0.4,
			gold: Math.random() < 0.12,
			twinkle: Math.random() * Math.PI * 2,
		}));
	}

	function line(t, time) {
		ctx.beginPath();
		for (let x = 0; x <= VW; x += STEP) {
			const y = y_of(x, t, time);
			if (x === 0) ctx.moveTo(x, y);
			else ctx.lineTo(x, y);
		}
		ctx.stroke();
	}

	function draw(time) {
		if (!width || !height) return;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * off_x, dpr * off_y);
		ctx.lineCap = "round";

		// soft glow under the ribbon
		ctx.strokeStyle = grad_blue;
		ctx.globalAlpha = 0.1;
		ctx.lineWidth = 4;
		for (let i = 0; i < LINES; i += 3) line(i / (LINES - 1) - 0.5, time);

		// the ribbon: blue lines with a few gold threads
		ctx.globalAlpha = 1;
		for (let i = 0; i < LINES; i++) {
			const gold = i % 7 === 3;
			ctx.strokeStyle = gold ? grad_gold : grad_blue;
			ctx.lineWidth = gold ? 1.1 : 1;
			line(i / (LINES - 1) - 0.5, time);
		}

		// the beam it starts from
		ctx.strokeStyle = grad_beam;
		ctx.globalAlpha = 0.3;
		ctx.lineWidth = 7;
		ctx.beginPath();
		ctx.moveTo(0, Y0);
		ctx.lineTo(560, Y0);
		ctx.stroke();
		ctx.globalAlpha = 1;
		ctx.lineWidth = 2;
		ctx.stroke();

		// particles drifting along the wave, twinkling
		particles.forEach((p) => {
			const e = envelope(p.x);
			const y = y_of(p.x, p.t, time) + p.spread * (30 + 70 * e);
			ctx.globalAlpha = p.alpha * (0.55 + 0.45 * Math.sin(time * 2 + p.twinkle));
			ctx.fillStyle = p.gold ? "#bfe6ff" : "#7cc4ff";
			ctx.beginPath();
			ctx.arc(p.x, y, p.r, 0, Math.PI * 2);
			ctx.fill();
		});
		ctx.globalAlpha = 1;
	}

	let time = 0;
	let last = null;
	function frame(now) {
		if (last !== null && !document.hidden) {
			const dt = Math.min(0.05, (now - last) / 1000);
			time += dt;
			particles.forEach((p) => {
				p.x += p.speed * dt * 60;
				if (p.x > VW) p.x = 200;
			});
			draw(time);
		}
		last = now;
		requestAnimationFrame(frame);
	}

	resize();
	if (!width) return; // hero hidden (phones): nothing to draw
	draw(0);
	if (fallback) fallback.style.visibility = "hidden"; // the live wave replaces the still one
	window.addEventListener("resize", () => {
		resize();
		draw(time);
	});
	if (!reduce_motion) requestAnimationFrame(frame);
})();
