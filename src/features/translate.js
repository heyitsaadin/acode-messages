// Translating messages.
//   manual: long press a message -> Translate (the translation replaces the message text; long press -> Show Original brings the original back)
//   auto:   Settings -> Translation -> Auto-translate (off by default), translates new messages from other people
// The target language is the one picked in Settings -> Translation, or else the language Acode itself is set to.
// Translation uses free online services (no key needed): Google first, then Lingva, then MyMemory if one fails.
// Message text only leaves the device after the person has agreed once (tlAsk). Translations are kept in memory
// only, never written to storage, because messages in DMs and projects are decrypted on the device.

// [code, English name, native name]
const TR_LANGS = [
	["en", "English", "English"],
	["es", "Spanish", "Español"],
	["fr", "French", "Français"],
	["de", "German", "Deutsch"],
	["pt", "Portuguese", "Português"],
	["it", "Italian", "Italiano"],
	["nl", "Dutch", "Nederlands"],
	["ru", "Russian", "Русский"],
	["uk", "Ukrainian", "Українська"],
	["pl", "Polish", "Polski"],
	["cs", "Czech", "Čeština"],
	["sk", "Slovak", "Slovenčina"],
	["hu", "Hungarian", "Magyar"],
	["ro", "Romanian", "Română"],
	["bg", "Bulgarian", "Български"],
	["el", "Greek", "Ελληνικά"],
	["sr", "Serbian", "Српски"],
	["hr", "Croatian", "Hrvatski"],
	["be", "Belarusian", "Беларуская"],
	["sv", "Swedish", "Svenska"],
	["da", "Danish", "Dansk"],
	["no", "Norwegian", "Norsk"],
	["fi", "Finnish", "Suomi"],
	["tr", "Turkish", "Türkçe"],
	["ar", "Arabic", "العربية"],
	["fa", "Persian", "فارسی"],
	["he", "Hebrew", "עברית"],
	["ur", "Urdu", "اردو"],
	["hi", "Hindi", "हिन्दी"],
	["bn", "Bengali", "বাংলা"],
	["pa", "Punjabi", "ਪੰਜਾਬੀ"],
	["gu", "Gujarati", "ગુજરાતી"],
	["mr", "Marathi", "मराठी"],
	["ta", "Tamil", "தமிழ்"],
	["te", "Telugu", "తెలుగు"],
	["kn", "Kannada", "ಕನ್ನಡ"],
	["ml", "Malayalam", "മലയാളം"],
	["id", "Indonesian", "Bahasa Indonesia"],
	["ms", "Malay", "Bahasa Melayu"],
	["tl", "Filipino", "Filipino"],
	["vi", "Vietnamese", "Tiếng Việt"],
	["th", "Thai", "ไทย"],
	["my", "Burmese", "မြန်မာ"],
	["zh-CN", "Chinese (Simplified)", "简体中文"],
	["zh-TW", "Chinese (Traditional)", "繁體中文"],
	["ja", "Japanese", "日本語"],
	["ko", "Korean", "한국어"],
	["uz", "Uzbek", "Oʻzbek"],
	["sw", "Swahili", "Kiswahili"],
	["af", "Afrikaans", "Afrikaans"],
];
const TR_BY_CODE = Object.fromEntries(TR_LANGS.map((l) => [l[0], l]));
// Older or different codes the services answer with.
const TR_ALIAS = { iw: "he", jw: "jv", nb: "no", fil: "tl" };
// Acode's own language names that don't match the codes above.
const TR_ACODE = { "zh-cn": "zh-CN", "zh-hant": "zh-TW", "zh-tw": "zh-TW", "ir-fa": "fa", "mm-unicode": "my", "mm-zawgyi": "my", "pu-in": "pa", "tl-ph": "tl", "ar-ye": "ar" };
const TR_PAR = 2; // translations running at the same time
const TR_QMAX = 8; // most auto-translations waiting; when more arrive the oldest are dropped
const TR_RECENT_MS = 10 * 60 * 1000; // when a chat opens, only messages from the last 10 minutes are auto-translated
const TR_CACHE_MAX = 150; // translations kept in memory

async function trFetchJson(url, init = {}, ms = 9000) {
	const ctl = typeof AbortController === "function" ? new AbortController() : null;
	const timer = setTimeout(() => ctl?.abort(), ms);
	try {
		const r = await fetch(url, { ...init, signal: ctl?.signal });
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		return await r.json();
	} finally {
		clearTimeout(timer);
	}
}

// Google Translate's free web endpoint. Answers [[[translated, original, ...], ...], null, detectedLanguage].
async function trGoogle(text, to) {
	const base = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&dt=t&tl=${encodeURIComponent(to)}`;
	const enc = encodeURIComponent(text);
	const d =
		enc.length < 1500
			? await trFetchJson(`${base}&q=${enc}`)
			: await trFetchJson(base, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" }, body: `q=${enc}` });
	const segs = Array.isArray(d?.[0]) ? d[0] : null;
	if (!segs) throw new Error("bad reply");
	const out = segs.map((s) => (s && s[0]) || "").join("");
	if (!out && text.trim()) throw new Error("empty reply");
	return { text: out, from: typeof d[2] === "string" ? d[2] : "" };
}

// Lingva, an open front end for Google Translate. Two public servers are tried.
async function trLingva(text, to) {
	const code = { "zh-CN": "zh", "zh-TW": "zh_HANT", he: "iw" }[to] || to;
	let last = null;
	for (const host of ["https://lingva.ml", "https://lingva.thedaviddelta.com"]) {
		try {
			const d = await trFetchJson(`${host}/api/v1/auto/${encodeURIComponent(code)}/${encodeURIComponent(text)}`);
			if (typeof d?.translation !== "string" || !d.translation) throw new Error("bad reply");
			return { text: d.translation, from: d.info?.detectedSource || "" };
		} catch (e) {
			last = e;
		}
	}
	throw last || new Error("no reply");
}

// MyMemory. Small limits (about 500 bytes a request), so it is the last resort.
async function trMyMemory(text, to) {
	const d = await trFetchJson(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`Autodetect|${to}`)}`);
	const t = d?.responseData?.translatedText;
	if (typeof t !== "string" || !t || String(d.responseStatus) !== "200" || /^MYMEMORY WARNING/i.test(t)) throw new Error("bad reply");
	return { text: t, from: String(d.responseData.detectedLanguage || "").split("-")[0] };
}

// max = the longest piece of text one request takes
const TR_PROVIDERS = [
	{ max: 1800, run: trGoogle },
	{ max: 500, run: trLingva },
	{ max: 160, run: trMyMemory },
];

export class TranslateMethods {
	/* ---------- translation: state and languages ---------- */

	tlState() {
		if (!this.tlS) this.tlS = { map: new Map(), q: [], busy: 0, cache: new Map(), fails: 0, cool: 0, good: 0 };
		return this.tlS;
	}

	tlBase(code) {
		const b = String(code || "").toLowerCase().split(/[-_]/)[0];
		return TR_ALIAS[b] || b;
	}

	tlName(code) {
		const c = String(code || "");
		const hit = TR_BY_CODE[c] || TR_BY_CODE[c.replace("_", "-")];
		if (hit) return hit[1];
		const b = this.tlBase(c);
		if (b === "zh") return /tw|hk|hant/i.test(c) ? "Chinese (Traditional)" : "Chinese (Simplified)";
		return TR_BY_CODE[b]?.[1] || (c ? c.toUpperCase() : "another language");
	}

	// The language Acode is set to, as a translation code.
	tlAcodeLang() {
		const raw = String(this.appSettings?.value?.lang || "").toLowerCase();
		if (TR_ACODE[raw]) return TR_ACODE[raw];
		const base = raw.split("-")[0];
		if (base && TR_BY_CODE[base]) return base;
		const nav = String(navigator.language || "en").toLowerCase();
		if (nav.startsWith("zh")) return /tw|hk|hant/.test(nav) ? "zh-TW" : "zh-CN";
		const nb = nav.split("-")[0];
		return TR_BY_CODE[nb] ? nb : "en";
	}

	// What messages are translated into: the language picked in Settings, or else Acode's own.
	tlTarget() {
		const pick = this.settings.trLang;
		return pick && TR_BY_CODE[pick] ? pick : this.tlAcodeLang();
	}

	/* ---------- translation: asking, settings ---------- */

	// The first time, explain where the text goes. yes(shown) runs straight away once allowed; shown is true when the question was asked just now.
	tlAsk(yes, no) {
		if (this.settings.trConsent === true) return yes(false);
		const el = this.el.bind(this);
		this.sheet(
			"Translate messages?",
			el("div", { class: "am-sub", style: "margin:0 14px 8px", text: "To translate a message, its text is sent to a free online translation service (Google Translate, with Lingva and MyMemory as backups). Nothing else is sent: no names and no account details." }),
			el("div", { class: "am-sub", style: "margin:0 14px 10px", text: "Direct messages and projects are end-to-end encrypted. If you translate one of those messages, its readable text leaves your device and goes to those services. You can turn this off any time in Settings." }),
			el("button", {
				class: "am-go",
				text: "Allow translation",
				onclick: () => {
					this.settings.trConsent = true;
					this.appSettings.update();
					this.closeSheet();
					yes(true);
				},
			}),
			this.item("close", "Not now", () => {
				this.closeSheet();
				if (no) no();
			}),
		);
	}

	tlSetAuto(on) {
		const s = this.settings;
		if (!on) {
			s.trAuto = false;
			this.appSettings.update();
			this.tlState().q.length = 0;
			return;
		}
		this.tlAsk(
			(shown) => {
				s.trAuto = true;
				this.appSettings.update();
				this.tlScan();
				if (shown) this.pfsOpen("translate", "back");
			},
			() => this.pfsOpen("translate", "back"),
		);
	}

	tlSetLang(code) {
		this.settings.trLang = code || "";
		this.appSettings.update();
		this.tlReset();
		this.pfsOpen("translate", "back");
	}

	tlRevoke() {
		this.settings.trConsent = false;
		this.settings.trAuto = false;
		this.appSettings.update();
		this.tlReset();
		this.pfsOpen("translate", "back");
	}

	pfsTranslate() {
		const s = this.settings;
		const mine = s.trLang && TR_BY_CODE[s.trLang] ? s.trLang : "";
		return [
			this.pfsLabel("Translate messages"),
			this.pfsGroup(
				this.pfsRow({ icon: "translate", title: "Translate to", sub: mine ? "Chosen by you" : "Follows your Acode language", value: this.tlName(mine || this.tlAcodeLang()), onclick: () => this.pfsOpen("translang") }),
				this.pfsSwitch("Auto-translate", "Translate new messages from other people as they arrive. Off by default.", s.trAuto === true, (on) => this.tlSetAuto(on)),
			),
			this.pfsNote("To translate a single message, long press it and tap Translate."),
			this.pfsLabel("Privacy"),
			this.pfsGroup(
				this.pfsRow({
					title: "Translation services",
					sub: s.trConsent === true ? "Message text is sent to free translation services when you translate. Tap to stop that." : "Not allowed yet. You'll be asked the first time you translate.",
					value: s.trConsent === true ? "Allowed" : "Off",
					onclick: s.trConsent === true ? () => this.tlRevoke() : undefined,
				}),
			),
		];
	}

	pfsTransLang() {
		const el = this.el.bind(this);
		const s = this.settings;
		const mine = s.trLang && TR_BY_CODE[s.trLang] ? s.trLang : "";
		const row = (code, title, sub) =>
			el("div", { class: "am-sr tap pick", onclick: () => this.tlSetLang(code) }, el("div", { class: "tx" }, el("b", { text: title }), sub ? el("small", { text: sub }) : null), mine === code ? this.ico("check", 20) : null);
		return [
			this.pfsLabel("Language"),
			this.pfsGroup(row("", "Match Acode", this.tlName(this.tlAcodeLang())), ...TR_LANGS.map((l) => row(l[0], l[1], l[2] !== l[1] ? l[2] : ""))),
		];
	}

	/* ---------- translation: messages ---------- */

	// A line in the long-press menu.
	tlMenuItem(m, close) {
		const e = this.tlState().map.get(String(m.id));
		if (e && !e.hidden) return this.item("translate", e.state === "done" ? "Show Original" : "Hide Translation", close(() => this.tlHide(m)));
		if (e && e.hidden && e.state === "done") return this.item("translate", "Show Translation", close(() => this.tlShow(m)));
		return this.item("translate", "Translate", close(() => this.tlManual(m)), "", `To ${this.tlName(this.tlTarget())}`);
	}

	tlManual(m) {
		const e = this.tlState().map.get(String(m.id));
		if (e && e.state === "done" && e.to === this.tlTarget()) return this.tlShow(m);
		this.tlAsk(() => this.tlRun(m, true));
	}

	tlHide(m) {
		const e = this.tlState().map.get(String(m.id));
		if (!e) return;
		e.hidden = true;
		this.tlPaint(String(m.id));
	}

	tlShow(m) {
		const e = this.tlState().map.get(String(m.id));
		if (!e) return;
		e.hidden = false;
		this.tlPaint(String(m.id));
	}

	// Translates one message and puts the result under it.
	async tlRun(m, manual) {
		const T = this.tlState();
		const id = String(m.id);
		const to = this.tlTarget();
		const cur = { state: "loading", to, hidden: false, manual };
		T.map.set(id, cur);
		this.tlPaint(id);
		let res = null;
		let err = null;
		try {
			res = await this.tlTranslate(String(m.content || ""), to);
		} catch (e) {
			err = e;
		}
		if (T.map.get(id) !== cur) return; // the chat or the language changed meanwhile
		if (err) {
			if (!manual) {
				// Quietly give up on automatic ones. After a few failures in a row, rest for a minute.
				T.map.delete(id);
				if (++T.fails >= 3) {
					T.fails = 0;
					T.cool = Date.now() + 60000;
				}
				return this.tlPaint(id);
			}
			cur.state = "error";
			cur.msg = navigator.onLine === false ? "You're offline" : "Couldn't translate right now";
		} else if (res.same) {
			T.fails = 0;
			T.map.delete(id);
			if (manual) this.flash(`That message is already in ${this.tlName(to)}`);
		} else {
			T.fails = 0;
			cur.state = "done";
			cur.text = res.text;
			cur.from = res.from;
		}
		this.tlPaint(id);
	}

	// The block under a message: "Translating…", the translation, or an error with Retry. Null when there is nothing to show.
	tlBlock(m) {
		const e = this.tlState().map.get(String(m.id));
		if (!e || e.hidden) return null;
		const el = this.el.bind(this);
		if (e.state === "loading") return el("div", { class: "am-tr busy" }, this.ico("translate", 14), el("span", { text: `Translating to ${this.tlName(e.to)}…` }));
		if (e.state === "error") {
			return el(
				"div",
				{ class: "am-tr err" },
				el("span", { text: e.msg }),
				el("button", {
					text: "Retry",
					onclick: (ev) => {
						ev.stopPropagation();
						this.tlRun(m, true);
					},
				}),
			);
		}
		const from = e.from && this.tlBase(e.from) !== this.tlBase(e.to) ? `Translated from ${this.tlName(e.from)}` : `Translated to ${this.tlName(e.to)}`;
		return el(
			"div",
			{ class: "am-tr" },
			el(
				"div",
				{ class: "am-tr-h" },
				this.ico("translate", 14),
				el("span", { text: from }),
				el("button", {
					text: "Hide",
					onclick: (ev) => {
						ev.stopPropagation();
						this.tlHide(m);
					},
				}),
			),
			el("div", { class: "am-tr-b" }, this.richBlocks(e.text)),
		);
	}

	// Redraws the translation block of one message that is on screen.
	tlPaint(id) {
		const L = this.$list;
		const $r = L?.querySelector(`.am-row[data-id="${id}"]`);
		const m = $r?._m;
		const $mc = $r?.querySelector(".am-mb > .am-mc");
		if (!m || !$mc) return;
		const stick = L.scrollHeight - L.scrollTop - L.clientHeight < 160;
		$mc.querySelector(":scope > .am-tr")?.remove();
		const $t = this.tlBlock(m);
		if ($t) $mc.append($t);
		if (stick) L.scrollTop = L.scrollHeight;
	}

	// Forget everything for this chat (it was left or closed).
	tlClear() {
		const T = this.tlState();
		T.map = new Map();
		T.q.length = 0;
	}

	// The language or consent changed: drop every translation shown and, with auto on, redo the recent ones.
	tlReset() {
		this.tlClear();
		this.$list?.querySelectorAll(".am-tr").forEach((n) => n.remove());
		if (this.settings.trAuto === true && this.settings.trConsent === true) this.tlScan();
	}

	// A message was edited: its old translation no longer fits.
	tlForget(id) {
		this.tlState().map.delete(String(id));
	}

	/* ---------- translation: auto ---------- */

	tlEligible(m) {
		const s = this.settings;
		if (s.trAuto !== true || s.trConsent !== true) return false;
		if (!m || m._tmp || m.locked || m.deleted || (m.kind && m.kind !== "text")) return false;
		if (String(m.user_id) === String(this.me.id)) return false;
		const t = String(m.content || "");
		return t.length >= 3 && /\p{L}/u.test(t);
	}

	// Called for every message that arrives. live is false while a chat is first loading its history.
	tlAuto(m, live) {
		if (!this.tlEligible(m)) return;
		if (!live && Date.now() - new Date(m.created_at).getTime() > TR_RECENT_MS) return;
		const T = this.tlState();
		const id = String(m.id);
		if (T.map.has(id) || T.q.some((x) => String(x.id) === id)) return;
		T.q.push(m);
		while (T.q.length > TR_QMAX) T.q.shift();
		this.tlPump();
	}

	// Queue the newest messages on screen (when auto-translate is switched on in an open chat).
	tlScan() {
		const rows = [...(this.$list?.querySelectorAll(".am-row") || [])].slice(-TR_QMAX);
		for (const $r of rows) if ($r._m) this.tlAuto($r._m, true);
	}

	tlPump() {
		const T = this.tlState();
		if (Date.now() < T.cool) {
			T.q.length = 0;
			return;
		}
		while (T.busy < TR_PAR && T.q.length) {
			const m = T.q.shift();
			if (!this.$list?.querySelector(`.am-row[data-id="${m.id}"]`)) continue; // gone from the screen
			T.busy++;
			this.tlRun(m, false).finally(() => {
				T.busy--;
				this.tlPump();
			});
		}
	}

	/* ---------- translation: the work ---------- */

	// Text in, { text, from, same } out. Code blocks are left out (they stay in the message above). same = nothing to translate.
	async tlTranslate(text, to) {
		const T = this.tlState();
		const key = `${to}\n${text}`;
		const hit = T.cache.get(key);
		if (hit) {
			T.cache.delete(key);
			T.cache.set(key, hit); // most recently used goes last
			return hit;
		}
		const parts = this.tlSplit(text);
		const prose = parts.filter((p) => !p.code).map((p) => p.text).join("");
		const out = [];
		let from = "";
		let did = false;
		for (const p of parts) {
			if (p.code) continue;
			if (!/\p{L}/u.test(p.text)) {
				out.push(p.text);
				continue;
			}
			const r = await this.tlProse(p.text, to);
			if (!r) {
				out.push(p.text);
				continue;
			}
			did = true;
			from = from || r.from;
			out.push(r.text);
		}
		const shown = out.join("").replace(/\n{3,}/g, "\n\n").trim();
		const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
		const same = !did || !shown || (!!from && this.tlBase(from) === this.tlBase(to)) || norm(shown) === norm(prose);
		const res = { text: shown, from, same };
		T.cache.set(key, res);
		if (T.cache.size > TR_CACHE_MAX) T.cache.delete(T.cache.keys().next().value);
		return res;
	}

	// ```code``` blocks and the text between them.
	tlSplit(text) {
		const re = /```[^\n`]*\n[\s\S]*?\n?```/g;
		const out = [];
		let last = 0;
		let m;
		while ((m = re.exec(text))) {
			if (m.index > last) out.push({ code: false, text: text.slice(last, m.index) });
			out.push({ code: true, text: m[0] });
			last = m.index + m[0].length;
		}
		if (last < text.length) out.push({ code: false, text: text.slice(last) });
		return out;
	}

	// Inline code, links and @mentions are swapped for {{0}}, {{1}}… so they come back exactly as they were.
	// Null when there is nothing left to translate.
	async tlProse(text, to) {
		const keep = [];
		const masked = text.replace(/`[^`\n]+`|https?:\/\/[^\s<>]+|@[^\s@]{1,32}/g, (s) => {
			keep.push(s);
			return `{{${keep.length - 1}}}`;
		});
		if (!keep.length) return this.tlRequest(text, to);
		if (!/\p{L}/u.test(masked.replace(/\{\{\d+\}\}/g, ""))) return null;
		const r = await this.tlRequest(masked, to);
		const seen = new Set();
		const back = r.text.replace(/[{｛]\s*[{｛]\s*(\d+)\s*[}｝]\s*[}｝]/g, (all, i) => {
			if (keep[Number(i)] === undefined) return all;
			seen.add(Number(i));
			return keep[Number(i)];
		});
		if (seen.size === keep.length) return { text: back, from: r.from };
		return this.tlRequest(text, to); // a service lost a placeholder: translate the plain text instead
	}

	// Pieces no longer than max, cut after sentences and line breaks.
	tlChunks(text, max) {
		if (text.length <= max) return [text];
		const out = [];
		let cur = "";
		for (const s of text.split(/(?<=[.!?。！？\n])/)) {
			if (cur && (cur + s).length > max) {
				out.push(cur);
				cur = "";
			}
			if (s.length > max) {
				for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max));
			} else cur += s;
		}
		if (cur) out.push(cur);
		return out;
	}

	// Asks the services one after another until one answers. The one that worked last time goes first.
	async tlRequest(text, to) {
		const T = this.tlState();
		const order = TR_PROVIDERS.map((_, i) => i).sort((a, b) => (a === T.good ? 0 : 1) - (b === T.good ? 0 : 1));
		let last = null;
		for (const i of order) {
			try {
				const r = await this.tlWith(TR_PROVIDERS[i], text, to);
				T.good = i;
				return r;
			} catch (e) {
				last = e;
			}
		}
		throw last || new Error("no translation service answered");
	}

	async tlWith(p, text, to) {
		let out = "";
		let from = "";
		for (const c of this.tlChunks(text, p.max)) {
			if (!c.trim()) {
				out += c;
				continue;
			}
			const r = await p.run(c.trim(), to);
			out += /^\s*/.exec(c)[0] + String(r.text || "").trim() + /\s*$/.exec(c)[0];
			from = from || r.from || "";
		}
		return { text: out, from };
	}
}
