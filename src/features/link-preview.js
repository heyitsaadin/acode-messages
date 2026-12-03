// Link previews: a web link in a message gets a card under it (picture, title, short text, site name), like Telegram.
// The server fetches the page (GET /api/unfurl), so the other site never sees the reader's address.
// Direct messages are end-to-end encrypted, so their links are never sent to the server: no card there.

const URL_RE = /https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]]/gi;
// Links typed without https://: "www.site.com", or "site.com" / "site.com/page" when it ends in a well-known domain ending.
// Not preceded by a letter, @ (emails), / or . (so nothing inside an https:// link matches twice). File names like index.js never match.
const BARE_RE = /(?<![\w@/.:-])(?:www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+|[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|dev|app|co|me|ly|be|gg|tv|ai|xyz|info|edu|gov|in|pk|uk|de|fr|us|ca|au|ru|jp|cn|to|sh|fm|so))(?::\d+)?(?:[/?#][^\s<>]*[^\s<>.,;:!?'")\]])?(?![\w@-])/gi;
const LINK_CARDS = 3; // cards under one message
const LINK_MS = 10 * 60 * 1000; // how long a loaded preview is reused before the server is asked again

export class LinkPreviewMethods {
	/* ---------- link previews ---------- */

	// The web links worth a card in this text: not inside code blocks, not invite links to this server (those get a Join card).
	previewUrls(text) {
		const ch = this.state.channel;
		if (!ch) return [];
		// DMs are end-to-end encrypted: a preview sends the link to the server, so it can be switched off in the plugin settings
		if (ch.kind === "dm" && this.settings.dmLinkPreviews === false) return [];
		const plain = String(text || "").replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/`[^`\n]*`/g, " ");
		let host = "";
		try {
			host = new URL(this.base).host.toLowerCase();
		} catch {}
		const found = [];
		for (const m of plain.matchAll(URL_RE)) found.push([m.index, m[0]]);
		for (const m of plain.matchAll(BARE_RE)) found.push([m.index, `https://${m[0]}`]);
		found.sort((a, b) => a[0] - b[0]);
		const out = [];
		for (const [, link] of found) {
			let u;
			try {
				u = new URL(link);
			} catch {
				continue;
			}
			if (u.host.toLowerCase() === host && /^\/invite\//i.test(u.pathname)) continue;
			if (!out.includes(u.href)) out.push(u.href);
			if (out.length >= LINK_CARDS) break;
		}
		return out;
	}

	// A card for each link in the text. Each starts empty and fills in when the server answers; with nothing to show it stays out of the way.
	linkPreviews(text) {
		return this.previewUrls(text).map((u) => this.linkCard(u));
	}

	linkPreviewLoad(url) {
		const cache = (this.lpCache = this.lpCache || new Map());
		const hit = cache.get(url);
		if (hit && Date.now() - hit.at < LINK_MS) return hit.p;
		const p = this.api(`unfurl?url=${encodeURIComponent(url)}`).then((r) => r?.preview || null);
		const rec = { at: Date.now(), p };
		cache.set(url, rec);
		// A network hiccup is retried the next time the message is drawn; "no preview for this page" is remembered.
		p.catch(() => {
			if (cache.get(url) === rec) cache.delete(url);
		});
		if (cache.size > 200) cache.delete(cache.keys().next().value);
		return p;
	}

	/* ---------- preview popup while typing ---------- */

	// Called from the message box's input event (and after a send). Shows a card above the box for the first link in the text.
	composerPreview() {
		clearTimeout(this.cpT);
		const v = this.$ta?.value || "";
		if (!this.$cp || this.editing || v.startsWith("/")) return this.cpHide();
		const url = this.previewUrls(v)[0];
		if (!url) {
			this.cpDismissed = null; // the link is gone: a link typed later may show again
			return this.cpHide();
		}
		if (url === this.cpDismissed) return this.cpHide();
		if (url === this.cpUrl) return this.cpPlace(); // same link already showing or loading
		this.cpHide();
		this.cpT = setTimeout(() => this.cpShow(url), 500); // wait until typing pauses
	}

	cpShow(url) {
		const seq = (this.cpSeq = (this.cpSeq || 0) + 1);
		this.cpUrl = url;
		this.linkPreviewLoad(url).then(
			(pv) => {
				if (seq !== this.cpSeq || !pv || !this.$cp?.isConnected) return;
				const $box = this.el("div", { class: "am-lp" });
				this.linkFill($box, url, pv);
				const $x = this.el("button", {
					class: "am-cpx",
					text: "✕",
					onclick: (e) => {
						e.stopPropagation();
						this.cpDismissed = url;
						this.cpHide();
					},
				});
				// keep the keyboard open while tapping the close button
				$x.onmousedown = $x.onpointerdown = (e) => e.preventDefault();
				this.put(this.$cp, $box, $x);
				this.$cp.classList.add("show");
				this.cpPlace();
			},
			() => {
				if (seq === this.cpSeq) this.cpUrl = null; // failed: try again on the next keystroke
			},
		);
	}

	cpHide() {
		clearTimeout(this.cpT);
		this.cpSeq = (this.cpSeq || 0) + 1; // a card still loading is dropped
		this.cpUrl = null;
		if (this.$cp?.classList.contains("show")) {
			this.$cp.classList.remove("show");
			this.$cp.replaceChildren();
		}
	}

	// Floats over the messages with its bottom edge just above the input box (which grows with long messages).
	cpPlace() {
		const $c = this.$cp;
		const $b = this.$bar;
		const host = $c?.offsetParent;
		if (!$c || !$b || !host) return;
		$c.style.bottom = `${Math.max(0, host.clientHeight - $b.offsetTop) + 4}px`;
	}

	linkCard(url) {
		const $box = this.el("div", { class: "am-lp" });
		$box.style.display = "none";
		const settle = () => {
			// The card grows once it has loaded; keep the chat pinned to the bottom if it was there.
			const L = this.$list;
			if (L && L.scrollHeight - L.scrollTop - L.clientHeight < 600) L.scrollTop = L.scrollHeight;
		};
		this.linkPreviewLoad(url).then(
			(pv) => {
				if (!pv || !$box.isConnected) return;
				this.linkFill($box, url, pv);
				settle();
			},
			() => {
				/* an older server, a slow page or no network: just the link, no card */
			},
		);
		return $box;
	}

	linkFill($box, url, pv) {
		const el = this.el.bind(this);
		const $card = el("div", { class: "am-lpc" });
		if (pv.image) {
			const $i = el("img", { class: "am-lpi" });
			$i.referrerPolicy = "no-referrer";
			$i.loading = "lazy";
			$i.alt = "";
			$i.onerror = () => $i.remove(); // a picture that won't load: the text part still works
			$i.onload = () => {
				const L = this.$list;
				if (L && L.scrollHeight - L.scrollTop - L.clientHeight < 600) L.scrollTop = L.scrollHeight;
			};
			$i.src = pv.image;
			$card.append($i);
		}
		const $t = el("div", { class: "am-lpt" });
		if (pv.title) $t.append(el("b", { class: "ti", text: pv.title }));
		if (pv.description) $t.append(el("span", { class: "ds", text: pv.description }));
		$t.append(el("small", { class: "st", text: String(pv.site || "").toUpperCase() }));
		$card.append($t);
		// the message list listens for long press and double tap: a plain tap on the card opens the link
		$card.onclick = (e) => {
			e.stopPropagation();
			this.openLink(url, false);
		};
		this.put($box, $card);
		$box.style.display = "";
	}
}
