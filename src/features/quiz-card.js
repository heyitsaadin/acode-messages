import { highlight } from "./highlight.js";

const QUIZ_SECONDS = 90; // keep in step with TRIVIA_SECONDS on the server

// The challenge snippets are JavaScript or Python and carry no language tag, so guess it from the code.
const guessLang = (code) => (/\bprint\s*\(/.test(code) && !/console\./.test(code) ? "py" : /\bdef \w+\(|\bNone\b|\bTrue\b|\bFalse\b/.test(code) && !/console\.|;\s*$/m.test(code) ? "py" : "js");

// The card styles live in styles.css (the chat sits in a shadow root, so a style tag added to the page would not reach it).
export class QuizCardMethods {
	/* ---------- quiz bot: tap an option, then Submit ---------- */

	// Posts a plain message as me (the bot reads /answer and /hint from the text), without touching the message box.
	async quizSend(text) {
		const c = this.state.channel;
		if (!c) return false;
		try {
			const wire = await this.e2eWire(c, text);
			const { message } = await this.api("messages", { method: "POST", body: JSON.stringify({ channel: c.slug, content: wire }) });
			await this.decryptMessages(c, [message]);
			if (c === this.state.channel && Number(message.id) > this.lastId) this.append([message], true);
			return true;
		} catch (e) {
			this.flash(`Not sent (${e.message})`);
			return false;
		}
	}

	// A code block for a quiz card: syntax highlighted, with a small copy icon button in the corner.
	quizCodeBlock(code, lang) {
		const el = this.el.bind(this);
		const $copy = el("button", { class: "am-qcp" });
		$copy.setAttribute("aria-label", "Copy code");
		$copy.setAttribute("title", "Copy code");
		$copy.append(this.ico("copy", 16));
		$copy.onclick = async (e) => {
			e.stopPropagation();
			if ($copy.classList.contains("ok")) return;
			await this.copy(code);
			$copy.classList.add("ok");
			$copy.replaceChildren(this.ico("check", 16));
			setTimeout(() => {
				$copy.classList.remove("ok");
				$copy.replaceChildren(this.ico("copy", 16));
			}, 1500);
		};
		// the message list listens for long press and double tap: tapping the button must not trigger those
		for (const t of ["touchstart", "touchend"]) $copy.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
		return el("div", { class: "am-qcw" }, el("pre", { class: "am-qc" }, el("code", {}, highlight(code, lang || guessLang(code)) || code)), $copy);
	}

	// Question or prompt text: ``` fences become code blocks, the rest is normal message text.
	quizText(text) {
		text = String(text || "");
		if (!text.includes("```")) return this.richText(text);
		const f = document.createDocumentFragment();
		const re = /```([^\n`]*)\n([\s\S]*?)\n?```/g;
		let last = 0;
		let m;
		while ((m = re.exec(text))) {
			if (m.index > last) f.append(this.richText(text.slice(last, m.index).replace(/\n$/, "")));
			f.append(this.quizCodeBlock(m[2], m[1].trim().split(/\s+/)[0]));
			last = m.index + m[0].length;
			if (text[last] === "\n") last++;
		}
		if (last < text.length) f.append(this.richText(text.slice(last)));
		return f;
	}

	// Turns a message from the quiz bot into a card: trivia gets tappable options, the daily challenge an answer box.
	// Anything else returns null and is drawn as normal text.
	quizCard(m) {
		if ((m.kind && m.kind !== "text") || m.locked) return null;
		const all = String(m.content || "").split("\n\n");
		let ci = all.findIndex((p) => p.startsWith("CHALLENGE  ·  "));
		if (ci < 0) ci = this.legacyChallenge(all);
		if (ci >= 0) return this.challengeCard(m, all, ci);
		// a new question can start with the result of the last one ("TIME'S UP ..."): shown as a small note above the card
		const ti = all.findIndex((p) => p.startsWith("TRIVIA  ·  "));
		if (ti < 0) return null;
		const recap = all.slice(0, ti).join("\n\n");
		const parts = all.slice(ti);
		if (parts.length < 4) return null;
		const opts = parts[2].split("\n").map((l) => /^([A-D]) {3}(.+)$/.exec(l));
		if (opts.length < 2 || opts.some((o) => !o)) return null;
		const head = parts[0].split("  ·  ").slice(1); // category, difficulty, points
		const diff = (head[1] || "").toLowerCase();
		const exp = new Date(m.created_at).getTime() + QUIZ_SECONDS * 1000;
		const el = this.el.bind(this);

		let picked = -1;
		let locked = false;
		const $opts = opts.map((o, i) => {
			const $b = el("button", { class: "am-qo" }, el("b", { text: o[1] }), el("span", { text: o[2] }));
			$b.onclick = () => {
				if (locked) return;
				picked = i;
				$opts.forEach(($x, j) => $x.classList.toggle("on", j === i));
				$submit.disabled = false;
			};
			return $b;
		});
		const $submit = el("button", { class: "am-qsub", text: "Submit" });
		const $hint = el("button", { class: "am-qhint", text: "Hint" });
		const $time = el("span", { class: "am-qt" });
		$submit.disabled = true;

		const lock = (label) => {
			locked = true;
			$opts.forEach(($x) => ($x.disabled = true));
			$submit.disabled = true;
			$hint.disabled = true;
			if (label) $time.textContent = label;
		};
		$submit.onclick = async () => {
			if (locked || picked < 0) return;
			lock("Answer sent");
			$submit.textContent = "Sent";
			if (!(await this.quizSend(`/answer ${opts[picked][1]}`)) && Date.now() < exp) {
				locked = false;
				$opts.forEach(($x) => ($x.disabled = false));
				$submit.disabled = false;
				$submit.textContent = "Submit";
				$hint.disabled = false;
				tick();
			}
		};
		$hint.onclick = async () => {
			if (locked) return;
			$hint.disabled = true;
			if (!(await this.quizSend("/hint"))) $hint.disabled = false;
		};

		const tick = () => {
			if (locked) return false;
			const left = Math.ceil((exp - Date.now()) / 1000);
			if (left <= 0) {
				lock("Closed");
				return false;
			}
			$time.textContent = `${left}s left`;
			return true;
		};
		if (tick()) {
			const iv = setInterval(() => {
				if (!tick()) clearInterval(iv);
			}, 1000);
		}

		const $c = el(
			"div",
			{ class: "am-q" },
			el("div", { class: "am-qh", text: head.join("  ·  ") }),
			el("div", { class: "am-qq" }, this.quizText(parts[1])),
			el("div", { class: "am-qos" }, ...$opts),
			el("div", { class: "am-qf" }, $hint, $time, $submit),
		);
		$c.dataset.d = diff;
		return el("div", { class: "am-mc" }, recap ? el("div", { class: "am-qrec", text: recap }) : null, $c);
	}

	// Challenges posted before the "cleaner layout" change still open with the emoji line:
	//   "💻 Coding challenge · Title · 10 pts (+5 for the first solve)\nPrompt\n\n    code\n\nAnswer with /answer ..."
	// Rewrites that part of `all` into the current layout (in place) and returns its index, or -1 when there is none.
	legacyChallenge(all) {
		const li = all.findIndex((p) => p.startsWith("💻 Coding challenge"));
		if (li < 0) return -1;
		const lines = all[li].split("\n");
		const m = /^💻 Coding challenge\s*·\s*(.+?)\s*·\s*(\d+) pts(?:\s*\(\+(\d+) for the first solve\))?\s*$/.exec(lines[0]);
		const head = m ? `CHALLENGE  ·  ${m[1]}  ·  ${m[2]} pts${m[3] ? `  ·  +${m[3]} for the first solve` : ""}` : `CHALLENGE  ·  ${lines[0].replace(/^💻 Coding challenge\s*·?\s*/, "")}`;
		const rest = lines.slice(1).join("\n");
		all.splice(li, 1, head, ...(rest.trim() ? [rest] : []));
		return li;
	}

	// The daily coding challenge: title, prompt, code block, an answer box and a Hint button.
	// Free text answers, so it stays open for retries; the bot says whether a try was right.
	challengeCard(m, parts, ci) {
		const el = this.el.bind(this);
		const head = parts[ci].split("  ·  ").slice(1); // title, points, first-solve bonus
		const fi = parts.findIndex((p, i) => i > ci && /^(Reply|Answer) with \/answer/.test(p));
		const body = parts.slice(ci + 1, fi < 0 ? undefined : fi);
		const cs = body.findIndex((p) => p.startsWith("    "));
		const prompt = (cs < 0 ? body : body.slice(0, cs)).join("\n\n");
		const code = cs < 0 ? "" : body.slice(cs).map((p) => p.split("\n").map((l) => l.replace(/^ {4}/, "")).join("\n")).join("\n\n");
		const recap = parts.slice(0, ci).join("\n\n");

		const $in = el("input", { class: "am-qi", placeholder: "Your answer" });
		$in.type = "text";
		$in.autocomplete = "off";
		$in.autocapitalize = "off";
		$in.spellcheck = false;
		// the message list listens for long press and double tap: typing in the box must not trigger those
		for (const t of ["touchstart", "touchend"]) $in.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
		const $send = el("button", { class: "am-qsub", text: "Send" });
		const $hint = el("button", { class: "am-qhint", text: "Hint" });
		const submit = async () => {
			const v = $in.value.trim();
			if (!v || $send.disabled) return;
			$send.disabled = true;
			if (await this.quizSend(`/answer ${v}`)) $in.value = "";
			$send.disabled = false;
		};
		$send.onclick = submit;
		$in.onkeydown = (e) => {
			if (e.key === "Enter") {
				e.preventDefault();
				submit();
			}
		};
		$hint.onclick = async () => {
			$hint.disabled = true;
			if (!(await this.quizSend("/hint"))) $hint.disabled = false;
		};

		const $card = el(
			"div",
			{ class: "am-q" },
			el("div", { class: "am-qh", text: ["Challenge", ...head.slice(1)].join("  ·  ") }),
			el("div", { class: "am-qq", text: head[0] || "Coding challenge" }),
			prompt ? el("div", { class: "am-qp" }, this.quizText(prompt)) : null,
			code ? this.quizCodeBlock(code) : null,
			el("div", { class: "am-qr" }, $in, $send),
			el("div", { class: "am-qf" }, $hint, el("span", { class: "am-qt", text: "Open until the next challenge" })),
		);
		$card.dataset.d = "challenge";
		return el("div", { class: "am-mc" }, recap ? el("div", { class: "am-qrec", text: recap }) : null, $card);
	}
}
