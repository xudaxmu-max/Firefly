// OpenAI Standard USD / 1M tokens. Text input, cached text input, output.
// https://developers.openai.com/api/docs/pricing
export const prices = {
	"gpt-4.1-mini": [0.4, 0.1, 1.6],
	"gpt-5.4-nano": [0.2, 0.02, 1.25],
	"gpt-5.4-mini": [0.75, 0.075, 4.5],
	"gpt-5.4": [2.5, 0.25, 15],
	"gpt-5.5": [5, 0.5, 30],
	"gpt-6.2-sol": [2, 0.1, 10],
	"gpt-6.3-astra": [8, 0.4, 40],
	"gpt-image-2.6-sunburst": [5, 1.25, 30],
};
const UNIT = 1e9;
// Leave a short settlement window after the image deadline if the edge process dies.
export const IMAGE_TIMEOUT_MS = 150_000;
export function costNano(model, input, output, cached = 0) {
	const [regular, hit, out] = prices[model];
	const discount = Math.max(0, Math.min(input, cached || 0));
	const long =
		input > 272000 &&
		["gpt-5.4", "gpt-5.5", "gpt-6.2-sol", "gpt-6.3-astra"].includes(model);
	return Math.round(
		(((input - discount) * regular + discount * hit) * (long ? 2 : 1) +
			output * out * (long ? 1.5 : 1)) *
			1000,
	);
}

export function setupWallet(db) {
	db.exec(`CREATE TABLE IF NOT EXISTS cards(
  id INTEGER PRIMARY KEY, token TEXT UNIQUE NOT NULL, batch TEXT NOT NULL, face INTEGER NOT NULL,
  budget INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL, issued TEXT, created TEXT NOT NULL, estimates INTEGER NOT NULL DEFAULT 0,
  ticket TEXT, expires INTEGER, revision INTEGER NOT NULL DEFAULT 0)`);
	db.exec(
		"CREATE TABLE IF NOT EXISTS operations (op TEXT PRIMARY KEY, payload TEXT NOT NULL)",
	);
}
const amounts = (row) => ({
	enabled: !!row.enabled,
	currency: "USD",
	budget_usd: row.budget / UNIT,
	used_usd: row.used / UNIT,
	remaining_usd: Math.max(0, row.budget - row.used) / UNIT,
});
const fail = (status, error) => ({ status, error });
function generate() {
	return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
		n.toString(16).padStart(2, "0"),
	)
		.join("")
		.toUpperCase();
}

// Called only inside one synchronous Durable Object storage transaction.
// Administrative and billing operations share the same ledger. Never serialize a list of secrets.
export function wallet(db, action, data) {
	const read = (sql, ...args) => db.exec(sql, ...args).toArray()[0];
	const now = new Date().toISOString();
	if (action === "list") {
		const rows = db
			.exec(`SELECT id,substr(token,-5) AS tail,face,budget,used,enabled,note,issued,created,estimates,revision
   FROM cards ORDER BY id DESC`)
			.toArray();
		return {
			cards: rows.map(({ budget, used, ...r }) => ({
				...r,
				...amounts({ ...r, budget, used }),
			})),
			prices,
		};
	}
	if (["balance", "open", "finish"].includes(action)) {
		const r = read("SELECT * FROM cards WHERE token=?", data.key);
		if (!r) return fail(404, "密钥不存在或输入有误。");
		if (action === "balance") return amounts(r);
		if (action === "finish") {
			if (r.ticket !== data.ticket || !data.ticket)
				return fail(409, "结算编号无效。");
			if (!Number.isSafeInteger(data.cost) || data.cost < 0)
				return fail(400, "结算金额无效。");
			db.exec(
				"UPDATE cards SET used=used+?,estimates=estimates+?,ticket=NULL,expires=NULL WHERE id=?",
				data.cost,
				data.estimate ? 1 : 0,
				r.id,
			);
			return { ok: true };
		}
		if (!r.enabled) return fail(403, "密钥已停用。");
		if (r.ticket && r.expires > Date.now()) {
			const seconds = Math.ceil((r.expires - Date.now()) / 1000);
			return fail(409, `这把密钥还有请求正在处理，本次未提交。请等待上次请求结束，最长还需 ${seconds} 秒。`);
		}
		if (r.budget <= r.used) return fail(402, "美元额度已用完。");
		db.exec(
			"UPDATE cards SET ticket=?,expires=? WHERE id=?",
			data.ticket,
			Date.now() + (data.image ? IMAGE_TIMEOUT_MS + 15_000 : 15 * 60 * 1000),
			r.id,
		);
		return { remaining: r.budget - r.used };
	}
	const op = data.op;
	if (!/^[a-zA-Z0-9_-]{12,80}$/.test(op || ""))
		return fail(400, "缺少操作编号。");
	const payload = JSON.stringify([action, data]);
	const prior = read("SELECT payload FROM operations WHERE op=?", op);
	if (prior && prior.payload !== payload) return fail(409, "操作编号已使用。");
	const note =
		typeof data.note === "string" ? data.note.trim().slice(0, 80) : "";
	if (action === "create") {
		const { face, count } = data;
		if (
			!Number.isInteger(face) ||
			face < 1 ||
			face > 10 ||
			!Number.isInteger(count) ||
			count < 1 ||
			count > 50
		)
			return fail(400, "请选择 1～10 美元，数量 1～50。");
		if (!prior) {
			for (let i = 0; i < count; i++) {
				db.exec(
					"INSERT INTO cards(token,batch,face,budget,note,created) VALUES(?,?,?,?,?,?)",
					generate(),
					op,
					face,
					face * UNIT,
					note,
					now,
				);
			}
			db.exec("INSERT INTO operations VALUES(?,?)", op, payload);
		}
		return {
			ok: true,
			ids: db
				.exec("SELECT id FROM cards WHERE batch=? ORDER BY id", op)
				.toArray()
				.map((r) => r.id),
		};
	}
	if (!Number.isSafeInteger(data.id)) return fail(400, "需要有效的编号。");
	const row = read("SELECT * FROM cards WHERE id=?", data.id);
	if (!row) return fail(404, "找不到密钥。");
	// An issued card still grants campus DeepSeek access after its USD is spent.
	const canCopy =
		row.enabled &&
		(row.budget > row.used || (row.issued && data.again === true));
	if (!prior) {
		if (row.revision !== data.revision)
			return fail(409, "记录有更新，请刷新后重试。");
		if (action === "issue") {
			if (!canCopy) return fail(409, "请先启用或充值。");
			if (row.issued && !data.again) return fail(409, "已经发放。");
			db.exec(
				"UPDATE cards SET issued=COALESCE(issued,?),note=?,revision=revision+1 WHERE id=?",
				now,
				note,
				row.id,
			);
		} else if (action === "topup") {
			if (
				!Number.isInteger(data.cents) ||
				data.cents < 1 ||
				data.cents > 100000
			)
				return fail(400, "单次可充值 $0.01 至 $1000。");
			db.exec(
				"UPDATE cards SET budget=budget+?,revision=revision+1 WHERE id=?",
				data.cents * 1e7,
				row.id,
			);
		} else if (action === "toggle" && typeof data.enabled === "boolean") {
			db.exec(
				"UPDATE cards SET enabled=?,revision=revision+1 WHERE id=?",
				Number(data.enabled),
				row.id,
			);
		} else if (action === "note") {
			db.exec(
				"UPDATE cards SET note=?,revision=revision+1 WHERE id=?",
				note,
				row.id,
			);
		} else return fail(400, "操作无效。");
		db.exec("INSERT INTO operations VALUES(?,?)", op, payload);
	}
	if (action === "issue" && canCopy) return { ok: true, key: row.token };
	return { ok: true };
}
