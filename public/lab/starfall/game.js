import { paintLandscape, paintRipples } from "./landscape.js";

const canvas = document.querySelector("canvas");
const ctx = canvas.getContext("2d");
const backdrop = document.createElement("canvas");
const play = document.querySelector("#play");
const pause = document.querySelector("#pause");
const panel = document.querySelector("main");
const hud = document.querySelector("#hud");
const label = play.querySelector("span");
const score = document.querySelector("#score");
const clock = document.querySelector("#timer");
const meter = document.querySelector("meter");
const still = matchMedia("(prefers-reduced-motion: reduce)");
const duration = 30;
const lake = 221;
const keys = new Set();
const drops = [];
const sparks = [];
let phase = "intro";
let points = 0;
let best = 0;
let seconds = duration;
let x = 0;
let target;
let facing = -1;
let width = canvas.width;
let spawnIn = 0;
let elapsed = 0;
let last = 0;
let frame;
try {
	best = Number(localStorage.getItem("lab.starfall.best")) || 0;
} catch {
	/* 隐私模式仍可玩 */
}

function sprite(rows, colors) {
	const image = document.createElement("canvas");
	image.width = Math.max(...rows.map((row) => row.length));
	image.height = rows.length;
	const pen = image.getContext("2d");
	rows.forEach((row, y) => {
		[...row].forEach((cell, x) => {
			if (!colors[cell]) return;
			pen.fillStyle = colors[cell];
			pen.fillRect(x, y, 1, 1);
		});
	});
	return image;
}

const duck = sprite(
	[
		"            ## #",
		"          ##yy#y##",
		"         #ywwyyyyy#",
		"        #ywywwyyyyy#",
		"        #wyyyyyyyyy#",
		"        #yyyyyyy##y#",
		"        #yyyyyyy#wyy#",
		"        #yyyyyyy##yy###",
		"  ##    #yyyypppyyooooo#",
		"  #y##   #yyyyyyyyyrrr#",
		"  #ywy####yyyyyyyyy##",
		"   #yyywwyyyyyyyyyyy#",
		"   #yyyyyyyyyyyyyyyy#",
		"   #yyyoyyyyyoyyyyyy#",
		"    #yyyoooooyyyyyy#",
		"     #oyyyyyyyyyyyo#",
		"      ##ooooooooo##",
		"        #########",
	],
	{
		"#": "#34203e",
		y: "#ffda3d",
		w: "#fff9ac",
		o: "#ff9a24",
		r: "#ed5d2d",
		p: "#ff9173",
	},
);
const starRows = [
	"     o     ",
	"    owo    ",
	"    owo    ",
	" oooowoooo ",
	"owwwyyywyyo",
	" oyyyyyyyo ",
	"  oyyyyyo  ",
	"  oyyoyyo  ",
	" oyyo oyyo ",
	" oyo   oyo ",
	" oo     oo ",
];
const gold = sprite(starRows, { o: "#eb8a30", w: "#fffcc8", y: "#ffdc48" });
const blue = sprite(starRows, { o: "#367ebc", w: "#e8ffff", y: "#6bf5ff" });

function resize() {
	const bounds = canvas.getBoundingClientRect();
	if (!bounds.height || !bounds.width) return;
	const old = width;
	width = Math.round((256 * bounds.width) / bounds.height);
	canvas.width = backdrop.width = width;
	backdrop.height = 256;
	ctx.imageSmoothingEnabled = false;
	paintLandscape(backdrop.getContext("2d"), width, 256);
	x = confine((x * width) / old);
	target = undefined;
	for (const drop of drops)
		drop.x = Math.max(9, Math.min(width - 9, (drop.x * width) / old));
	draw();
}

function confine(v) {
	return Math.max(13, Math.min(width - 13, v));
}

function drawStar(cx, cy, rare) {
	const sx = Math.round(cx);
	const sy = Math.round(cy);
	ctx.save();
	ctx.shadowColor = rare ? "#3eefff" : "#ffce49";
	ctx.shadowBlur = 8;
	ctx.drawImage(rare ? blue : gold, sx - 5, sy - 5);
	ctx.restore();
}

function drawDuck(at, level, scale) {
	ctx.save();
	ctx.translate(Math.round(at), Math.round(level));
	ctx.scale(scale * facing, scale);
	ctx.fillStyle = "#27216099";
	ctx.fillRect(-12, -1, 23, 2);
	ctx.fillStyle = "#ffdb8480";
	ctx.fillRect(-7, 2, 12, 1);
	ctx.fillRect(-4, 4, 5, 1);
	ctx.drawImage(duck, -12, -17);
	ctx.fillStyle = "#ffe5bd";
	ctx.fillRect(-13, 0, 6, 1);
	ctx.fillRect(5, 0, 5, 1);
	ctx.restore();
}

function draw() {
	ctx.drawImage(backdrop, 0, 0);
	if (!still.matches) paintRipples(ctx, width, 256, elapsed);
	const bob = still.matches ? 0 : Math.sin(elapsed * 3) * 1.4;
	if (phase === "intro" || phase === "over") {
		const dx = width * 0.72;
		if (width > 310) drawStar(width * 0.53, 126 + bob, false);
		drawStar(width * 0.65, 155 + bob * 2, true);
		drawStar(width * 0.87, 112 + bob * 2, false);
		drawDuck(dx, lake + bob, 2);
		return;
	}
	for (const drop of drops) drawStar(drop.x, drop.y, drop.rare);
	drawDuck(x, lake + bob, 1);
	for (const spark of sparks) {
		ctx.fillStyle = spark.rare ? "#9cfaff" : "#fff09a";
		ctx.fillRect(Math.round(spark.x), Math.round(spark.y), 2, 2);
	}
}

function update(dt) {
	seconds = Math.max(0, seconds - dt);
	meter.value = seconds;
	clock.textContent = `${Math.ceil(seconds)}s`;
	if (!seconds) {
		best = Math.max(best, points);
		try {
			localStorage.setItem("lab.starfall.best", String(best));
		} catch {
			/* 仅保留本次最高分 */
		}
		setPhase("over");
		return;
	}

	const left = keys.has("ArrowLeft") || keys.has("KeyA");
	const right = keys.has("ArrowRight") || keys.has("KeyD");
	const step = Math.max(width * 0.88, 180) * dt;
	const distance =
		target === undefined ? (Number(right) - Number(left)) * step : target - x;
	if (distance) facing = Math.sign(distance);
	x = confine(x + Math.max(-step, Math.min(step, distance)));

	spawnIn -= dt;
	if (spawnIn <= 0) {
		drops.push({
			x: 10 + Math.random() * (width - 20),
			y: -7,
			speed: 62 + (duration - seconds) * 1.55 + Math.random() * 18,
			rare: Math.random() < 0.14,
		});
		spawnIn = 0.34 + seconds * 0.015;
	}
	for (let i = drops.length - 1; i >= 0; i--) {
		const drop = drops[i];
		drop.y += drop.speed * dt;
		if (drop.y > lake - 20 && drop.y < lake + 3 && Math.abs(drop.x - x) <= 15) {
			points += drop.rare ? 3 : 1;
			score.textContent = String(points);
			if (!still.matches) {
				for (let j = 0; j < 9; j++) {
					sparks.push({
						...drop,
						life: 0.28,
						vx: Math.random() * 85 - 42,
						vy: -Math.random() * 70,
					});
				}
			}
			drops.splice(i, 1);
		} else if (drop.y >= lake + 3) drops.splice(i, 1);
	}
	for (let i = sparks.length - 1; i >= 0; i--) {
		const spark = sparks[i];
		spark.life -= dt;
		if (spark.life <= 0) sparks.splice(i, 1);
		else {
			spark.x += spark.vx * dt;
			spark.y += spark.vy * dt;
			spark.vy += 160 * dt;
		}
	}
}

function tick(now) {
	const dt = Math.min((now - last) / 1000, 0.1);
	if (phase === "playing" || dt >= 1 / 30) {
		last = now;
		elapsed += dt;
		if (phase === "playing") update(dt);
		draw();
	}
	if (phase === "playing" || (!still.matches && phase !== "paused"))
		frame = requestAnimationFrame(tick);
}

function restartLoop() {
	cancelAnimationFrame(frame);
	last = performance.now();
	draw();
	if (!document.hidden) frame = requestAnimationFrame(tick);
}

function setPhase(next) {
	phase = next;
	keys.clear();
	target = undefined;
	panel.hidden = phase === "playing";
	hud.hidden = !panel.hidden;
	document.body.classList.toggle("playing", panel.hidden);
	if (!panel.hidden) {
		label.textContent = phase === "paused" ? "继续游戏" : "再玩一次";
		panel.querySelector("p").textContent =
			phase === "paused"
				? `已暂停 · ${points} 分 · 剩余 ${Math.ceil(seconds)} 秒`
				: `本局 ${points} 分 · 最佳 ${best} 分`;
		play.focus({ preventScroll: true });
	}
}

function start() {
	if (phase !== "paused") {
		points = 0;
		seconds = duration;
		spawnIn = 0;
		score.textContent = "0";
		clock.textContent = "30s";
		meter.value = duration;
		drops.length = sparks.length = 0;
		x = width / 2;
		facing = -1;
	}
	setPhase("playing");
	restartLoop();
}

function freeze() {
	if (phase === "playing") setPhase("paused");
}
play.addEventListener("click", start);
pause.addEventListener("click", freeze);
window.addEventListener("keydown", (event) => {
	if (event.altKey || event.ctrlKey || event.metaKey) return;
	if (event.code === "Space") {
		event.preventDefault();
		if (!event.repeat) phase === "playing" ? freeze() : start();
	} else if (
		phase === "playing" &&
		["ArrowLeft", "ArrowRight", "KeyA", "KeyD"].includes(event.code)
	) {
		event.preventDefault();
		target = undefined;
		keys.add(event.code);
	}
});
window.addEventListener("keyup", (event) => keys.delete(event.code));
function steer(event) {
	if (event.isPrimary && phase === "playing")
		target = confine((event.clientX / canvas.clientWidth) * width);
}
canvas.addEventListener("pointerdown", (event) => {
	if (!event.isPrimary) return;
	canvas.setPointerCapture(event.pointerId);
	steer(event);
});
canvas.addEventListener("pointermove", steer);
window.addEventListener("blur", freeze);
document.addEventListener("visibilitychange", () => {
	if (document.hidden) freeze();
	restartLoop();
});
still.addEventListener("change", restartLoop);
new ResizeObserver(resize).observe(canvas);
resize();
restartLoop();
