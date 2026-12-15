// 仅接受 ISO 3166-1 alpha-2 地区码，排除 XX、T1 等网络或未知地区标记。
const countries = new Set(
	`AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ
	BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR
	CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
	GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU
	ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ
	LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ
	MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF
	PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI
	SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR
	TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(
		/\s+/,
	),
);

function coordinate(value, limit) {
	if (
		typeof value !== "number" &&
		(typeof value !== "string" || !value.trim())
	) {
		return null;
	}
	const n = Number(value);
	return Math.abs(n) <= limit ? Math.round(n) : null;
}

const siteDate = new Intl.DateTimeFormat("en", {
	timeZone: "Asia/Shanghai",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});

function siteDay() {
	const { year, month, day } = Object.fromEntries(
		siteDate.formatToParts(Date.now()).map(({ type, value }) => [type, value]),
	);
	return `${year}-${month}-${day}`;
}

// 仅在请求入口读取 UA，传给存储端的只有粗分类。
export function classifyDevice(agent) {
	if (!agent || /bot|spider|crawler|smart-?tv|webos|tizen/i.test(agent))
		return "other";
	if (/ipad|tablet|playbook|kindle|silk\//i.test(agent)) return "tablet";
	if (/iphone|ipod|mobile|windows phone|iemobile|opera mini/i.test(agent))
		return "mobile";
	if (/android/i.test(agent)) return "tablet";
	if (/windows nt|macintosh|x11|cros|linux (x86|i[3-6]86)/i.test(agent))
		return "desktop";
	return "other";
}

// 在边缘先缩减数据，仅把聚合需要的字段传给存储端。
export function coarseLocation(cf) {
	const country =
		typeof cf?.country === "string" ? cf.country.toUpperCase() : "";
	if (!countries.has(country)) return { country: "" };
	const city = typeof cf.city === "string" ? cf.city.trim().normalize() : "";
	const latitude = coordinate(cf.latitude, 90);
	const longitude = coordinate(cf.longitude, 180);
	if (!city || latitude === null || longitude === null) return { country };
	return { country, city, latitude, longitude };
}

// exec(sql, ...params) 同步返回查询行。每个地区与城市组合仅保留一行累计值。
export function createVisitStore(exec) {
	exec(`CREATE TABLE IF NOT EXISTS visits (
		country TEXT NOT NULL,
		city TEXT NOT NULL COLLATE NOCASE,
		lat INTEGER,
		lon INTEGER,
		visits INTEGER NOT NULL,
		PRIMARY KEY (country, city)
	)`);
	// 日汇总与地点汇总分开维护，不为过往累计值臆造日期。
	exec(`CREATE TABLE IF NOT EXISTS daily_visits (
		day TEXT PRIMARY KEY,
		visits INTEGER NOT NULL
	)`);
	exec(`CREATE TABLE IF NOT EXISTS device_visits (
		day TEXT NOT NULL,
		device TEXT NOT NULL CHECK(device IN ('desktop', 'mobile', 'tablet', 'other')),
		visits INTEGER NOT NULL,
		PRIMARY KEY (day, device)
	)`);

	return (cf, device = "other") => {
		const today = siteDay();
		// undefined 仅读取；空对象代表一次没有地理信息的访问。
		if (cf !== undefined) {
			const { country, city, latitude, longitude } = coarseLocation(cf);
			exec(
				`INSERT INTO visits (country, city, lat, lon, visits) VALUES (?, ?, ?, ?, 1)
				ON CONFLICT (country, city) DO UPDATE SET visits = visits + 1`,
				country,
				city ?? "",
				latitude ?? null,
				longitude ?? null,
			);
			exec(
				`INSERT INTO daily_visits (day, visits) VALUES (?, 1)
				ON CONFLICT (day) DO UPDATE SET visits = visits + 1`,
				today,
			);
			exec(
				`INSERT INTO device_visits (day, device, visits) VALUES (?, ?, 1)
				ON CONFLICT (day, device) DO UPDATE SET visits = visits + 1`,
				today,
				device,
			);
		}
		const [summary] = exec(`SELECT COALESCE(SUM(visits), 0) AS total,
			COUNT(DISTINCT NULLIF(country, '')) AS countries,
			COUNT(NULLIF(city, '')) AS cities FROM visits`);
		const places = exec(`SELECT city, country, lat, lon, visits FROM visits
			WHERE city <> '' ORDER BY visits DESC, country, city LIMIT 50`);
		const range =
			"WHERE day BETWEEN date(?, 'start of month', '-5 months') AND ?";
		const daily = exec(
			`SELECT day, visits FROM daily_visits ${range} ORDER BY day`,
			today,
			today,
		);
		const devices = exec(
			`SELECT day, device, visits FROM device_visits ${range} ORDER BY day, device`,
			today,
			today,
		);
		return { ...summary, places, today, daily, devices };
	};
}
