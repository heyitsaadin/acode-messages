const QUIZ_SECONDS = 90; // keep in step with TRIVIA_SECONDS on the server

const QUIZ_CSS = `
.am-q{max-width:420px;border-left:3px solid var(--qd,#8a8f98);background:rgba(255,255,255,.04);border-radius:8px;padding:10px 12px}
.am-q[data-d=easy]{--qd:#3ba55d}
.am-q[data-d=medium]{--qd:#faa61a}
.am-q[data-d=hard]{--qd:#ed4245}
.am-qh{font-size:12px;opacity:.65;letter-spacing:.3px;margin-bottom:6px}
.am-qq{font-size:15px;font-weight:600;line-height:1.4;margin-bottom:10px}
.am-qos{display:flex;flex-direction:column;gap:6px}
.am-qo{display:flex;align-items:center;gap:10px;text-align:left;padding:10px 12px;border-radius:8px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.03);color:inherit;font:inherit}
.am-qo b{width:22px;height:22px;flex:none;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:12px;background:rgba(255,255,255,.1)}
.am-qo.on{border-color:#5865f2;background:rgba(88,101,242,.2)}
.am-qo.on b{background:#5865f2;color:#fff}
.am-qo:disabled{opacity:.55}
.am-qf{display:flex;align-items:center;gap:8px;margin-top:10px}
.am-qt{font-size:12px;opacity:.65;margin-left:auto}
.am-qhint,.am-qsub{border:0;border-radius:6px;padding:8px 14px;font:inherit;font-size:13px;color:inherit;background:rgba(255,255,255,.1)}
.am-qsub{background:#5865f2;color:#fff}
.am-qsub:disabled,.am-qhint:disabled{opacity:.4}
.am-q[data-d=challenge]{--qd:#5865f2}
.am-qp{font-size:14px;line-height:1.45;margin-bottom:10px}
.am-qc{margin:0 0 10px;padding:8px 10px;border-radius:6px;background:rgba(0,0,0,.28);font:12.5px/1.45 monospace;overflow-x:auto;white-space:pre}
.am-qr{display:flex;gap:8px}
.am-qi{flex:1;min-width:0;padding:10px 12px;border-radius:8px;border:1px solid rgba(255,255,255,.12);background:rgba(0,0,0,.2);color:inherit;font:inherit}
.am-qrec{font-size:12px;opacity:.65;white-space:pre-line;margin-bottom:8px}
`;

export class QuizCardMethods {
	/* ---------- quiz bot: tap an option, then Submit ---------- */

	quizStyle() {
		if (document.getElementById("am-quiz-css")) return;
		const s = document.createElement("style");
		s.id = "am-quiz-css";
		s.textContent = QUIZ_CSS;
		document.head.append(s);
	}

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

	// Turns a trivia message from the quiz bot into a card with tappable options. Anything else returns null
	// and is drawn as normal text.
	quizCard(m) {
		if ((m.kind && m.kind !== "text") || m.locked) return null;
		const parts = String(m.content || "").split("\n\n");
		const ci = parts.findIndex((p) => p.startsWith("CHALLENGE  ·  "));
		if (ci >= 0) return this.challengeCard(m, parts, ci);
		if (parts.length < 4 || !parts[0].startsWith("TRIVIA  ·  ")) return null;
		const opts = parts[2].split("\n").map((l) => /^([A-D]) {3}(.+)$/.exec(l));
		if (opts.length < 2 || opts.some((o) => !o)) return null;
		const head = parts[0].split("  ·  ").slice(1); // category, difficulty, points
		const diff = (head[1] || "").toLowerCase();
		const exp = new Date(m.created_at).getTime() + QUIZ_SECONDS * 1000;
		const el = this.el.bind(this);
		this.quizStyle();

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
			{ class: "am-mc am-q" },
			el("div", { class: "am-qh", text: head.join("  ·  ") }),
			el("div", { class: "am-qq" }, this.richText(parts[1])),
			el("div", { class: "am-qos" }, ...$opts),
			el("div", { class: "am-qf" }, $hint, $time, $submit),
		);
		$c.dataset.d = diff;
		return $c;
	}

	// The daily coding challenge: title, prompt, code block, an answer box and a Hint button.
	// Free text answers, so it stays open for retries; the bot says whether a try was right.
	challengeCard(m, parts, ci) {
		const el = this.el.bind(this);
		this.quizStyle();
		const head = parts[ci].split("  ·  ").slice(1); // title, points, first-solve bonus
		const fi = parts.findIndex((p, i) => i > ci && p.startsWith("Reply with /answer"));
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
			prompt ? el("div", { class: "am-qp" }, this.richText(prompt)) : null,
			code ? el("pre", { class: "am-qc", text: code }) : null,
			el("div", { class: "am-qr" }, $in, $send),
			el("div", { class: "am-qf" }, $hint, el("span", { class: "am-qt", text: "Open until the next challenge" })),
		);
		$card.dataset.d = "challenge";
		return el("div", { class: "am-mc" }, recap ? el("div", { class: "am-qrec", text: recap }) : null, $card);
	}
}
