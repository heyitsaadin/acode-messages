import { DECO_LIMITS, cleanDecoName, decoInfo, decoProblem } from "../deco-image.js";
import { ls } from "../util.js";

// The shop: community-made avatar decorations, free for now.
//   decorations     a 288x288 picture that frames a profile picture (equipped as "d12")
// The server side is lib/shop.js in acode-messages-server (reached as /api/shop). Equipping one goes through POST /api/me.
// Profile effects are not shown in the app any more; the server still knows about them.
// Every file in src/ is bundled into one scope, so the top-level names here start with "shop".

// The template picture (transparent PNG) lives in the repo in project/.
const SHOP_TEMPLATE = "https://raw.githubusercontent.com/heyitsaadin/acode-messages/main/project/decoration-template.png";
const SHOP_STILLS = 120; // first frames kept in memory
const SHOP_FAVS_KEY = "am-shop-favs"; // your favourite decorations, kept on this device
const SHOP_FAVS_MAX = 200;
const SHOP_HEART = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>';

const SHOP_STAR = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
const SHOP_AD_WAIT_MS = 5 * 60 * 1000; // how long the app waits for an ad to be finished

// Waits that long, or until you come back to the app (after the ad page in the browser), whichever is first.
const shopWait = (ms) =>
	new Promise((resolve) => {
		let t = 0;
		const done = () => {
			clearTimeout(t);
			document.removeEventListener("visibilitychange", onVis);
			resolve();
		};
		const onVis = () => {
			if (!document.hidden) done();
		};
		t = setTimeout(done, ms);
		document.addEventListener("visibilitychange", onVis);
	});

const shopReadBytes = (file) =>
	new Promise((resolve, reject) => {
		const r = new FileReader();
		r.onload = () => resolve(new Uint8Array(r.result));
		r.onerror = () => reject(new Error("Could not read that file."));
		r.readAsArrayBuffer(file);
	});

const shopBase64 = (b) => {
	let s = "";
	for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
	return btoa(s);
};

export class ShopMethods {
	/* ---------- pictures ---------- */

	// The picture laid over an avatar. styles.css sizes it at 120% of the avatar: the 288px picture has the 240px circle in the middle.
	decoLayer(src) {
		const $d = this.el("span", { class: "am-deco-img" });
		$d.style.backgroundImage = `url("${this.bannerSrc(src)}")`;
		return $d;
	}

	// Where a shop item's picture lives. Unapproved ones (your own, or in the review queue) are found by their secret token.
	shopImg(item) {
		if (typeof item.token === "string" && /^[0-9a-f-]{36}$/.test(item.token)) return `/api/shop?img=${item.token}`;
		return `/api/shop?deco=${Number(item.id)}`;
	}

	// The first frame of a picture as a still image, so a grid of animated items stays calm and light.
	// Calls done(dataUrl), or done(null) when it can't be made (the caller then just shows the live picture).
	// Loads at most 4 pictures at a time and tries a failed one once more, so a big grid doesn't leave some of them blank.
	shopStill(src, done) {
		if (src.startsWith("/") && this.shopStills?.has(src)) return done(this.shopStills.get(src));
		if (!this.shopQ) {
			this.shopQ = [];
			this.shopRun = 0;
		}
		this.shopQ.push({ src, done, tries: 0 });
		this.shopPump();
	}

	shopPump() {
		while (this.shopRun < 4 && this.shopQ.length) {
			const job = this.shopQ.shift();
			this.shopRun++;
			let over = false;
			let t = 0;
			const end = (out, failed) => {
				if (over) return;
				over = true;
				clearTimeout(t);
				this.shopRun--;
				if (failed && job.tries++ < 1) this.shopQ.push(job);
				else job.done(out);
				this.shopPump();
			};
			t = setTimeout(() => end(null, true), 15000); // a picture that never answers must not block the queue
			this.shopStillNow(job.src, end);
		}
	}

	shopStillNow(src, done) {
		const keep = src.startsWith("/");
		if (!this.shopStills) this.shopStills = new Map();
		if (keep && this.shopStills.has(src)) return done(this.shopStills.get(src));
		const im = new Image();
		im.crossOrigin = "anonymous";
		im.onload = () => {
			let out = null;
			try {
				const c = document.createElement("canvas");
				c.width = im.naturalWidth || 288;
				c.height = im.naturalHeight || 288;
				c.getContext("2d").drawImage(im, 0, 0);
				out = c.toDataURL("image/png");
			} catch {}
			if (keep) {
				this.shopStills.set(src, out);
				if (this.shopStills.size > SHOP_STILLS) this.shopStills.delete(this.shopStills.keys().next().value);
			}
			done(out);
		};
		im.onerror = () => done(null, true);
		im.src = this.bannerSrc(src);
	}

	// Animated pictures show their first frame until you tap the little play button. $layer is the element that has the
	// picture as its background, $host is where the button goes.
	shopAnimate($host, $layer, src, animated, ready) {
		if (!animated) return ready?.();
		const live = $layer.style.backgroundImage;
		let playing = false;
		const still = () =>
			this.shopStill(src, (s) => {
				if (!playing) $layer.style.backgroundImage = s ? `url("${s}")` : live;
				if (ready) {
					ready();
					ready = null;
				}
			});
		$layer.style.backgroundImage = "none";
		still();
		const $btn = this.el("button", { class: "am-shop-an", type: "button", "aria-label": "Play or pause the animation", text: "\u25B6" });
		$btn.onclick = () => {
			playing = !playing;
			$btn.textContent = playing ? "\u25A0" : "\u25B6";
			if (playing) $layer.style.backgroundImage = live;
			else still();
		};
		$host.append($btn);
	}

	// Your own avatar with a decoration picture on it.
	shopPreview(src, animated, size, key) {
		const el = this.el.bind(this);
		const $a = this.avatar({ name: this.me.name, avatar_url: this.me.avatar_url }, size);
		$a.dataset.deco = key; // only so the picture may stick out past the avatar's circle
		const $layer = this.decoLayer(src);
		// until the picture has loaded, a shimmering ring stands where it will be; then the picture fades in
		const $sk = el("span", { class: "am-sk am-deco-sk" });
		$layer.style.opacity = "0";
		const ready = () => {
			$sk.remove();
			$layer.style.opacity = "";
		};
		$a.append($layer, $sk);
		const $pv = el("div", { class: "am-shop-pv" }, $a);
		if (animated) this.shopAnimate($pv, $layer, src, animated, ready);
		else {
			const im = new Image();
			im.onload = im.onerror = ready;
			im.src = this.bannerSrc(src);
		}
		return $pv;
	}

	/* ---------- favourites (kept on this device; each one is a small copy of the item so the list needs no server call) ---------- */

	shopFavs() {
		const r = ls.get(SHOP_FAVS_KEY);
		return Array.isArray(r) ? r : [];
	}

	shopIsFav(item) {
		return this.shopFavs().some((f) => f.id === item.id);
	}

	// Adds or removes it. Returns true when it is a favourite now.
	shopFavToggle(item) {
		const list = this.shopFavs();
		const i = list.findIndex((f) => f.id === item.id);
		if (i >= 0) list.splice(i, 1);
		else list.unshift({ id: item.id, key: item.key, name: item.name, animated: !!item.animated, price: item.price || 0, ad: !!item.ad, creator: { name: item.creator?.name || "" } });
		ls.set(SHOP_FAVS_KEY, list.slice(0, SHOP_FAVS_MAX));
		return i < 0;
	}

	shopFavBtn(item) {
		const $b = this.el("button", { class: `am-shop-fav${this.shopIsFav(item) ? " on" : ""}`, type: "button", "aria-label": "Favourite" });
		$b.innerHTML = SHOP_HEART;
		$b.onclick = () => {
			const on = this.shopFavToggle(item);
			$b.classList.toggle("on", on);
			if (!on && this.shopTab === "favs") {
				// on the Favourites page the card fades away, then the list is redrawn
				$b.closest(".am-shop-card")?.classList.add("leave");
				setTimeout(() => this.shopRender(), 200);
			}
		};
		return $b;
	}

	/* ---------- ads: which items need a watched ad (the plugin admin chooses) ---------- */

	// Plugin admin only: a star in the top-left corner of a card. Gold means "watch an ad to get it", grey means plain free.
	// Everyone else gets null here, so the star is never even drawn for them (and the server refuses the change anyway).
	shopStarBtn(item) {
		if (!this.shopAdmin || !item.id || (item.status && item.status !== "approved")) return null;
		const $b = this.el("button", { class: `am-shop-star${item.ad ? " on" : ""}`, type: "button", "aria-label": "Needs an ad to get it" });
		$b.innerHTML = SHOP_STAR;
		$b.onclick = async () => {
			const next = !item.ad;
			$b.disabled = true;
			this.shopSay("");
			try {
				await this.api("shop", { method: "POST", body: JSON.stringify({ action: "setad", id: item.id, ad: next }) });
				this.shopSetAd(item.id, next);
				item.ad = next;
				$b.classList.toggle("on", next);
				this.shopSay(next ? (this.shopAds === false ? `${item.name} is starred. It needs an ad once you turn ads on.` : `${item.name} now needs an ad to get.`) : `${item.name} is plain free again.`, true);
			} catch (e) {
				this.shopSay(/HTTP 404/.test(e.message) ? "Your server doesn't have this yet. Update acode-messages-server first." : e.message);
			}
			$b.disabled = false;
		};
		return $b;
	}

	// The same item sits in several places (the Browse list, your collection, the saved Favourites): keep them all the same.
	shopSetAd(id, on) {
		for (const data of Object.values(this.shopCache || {})) {
			for (const list of [data?.items, data?.owned, data?.created]) {
				for (const it of list || []) if (it.id === id) it.ad = on;
			}
		}
		const favs = this.shopFavs();
		let hit = false;
		for (const f of favs) {
			if (f.id === id) {
				f.ad = on;
				hit = true;
			}
		}
		if (hit) ls.set(SHOP_FAVS_KEY, favs);
	}

	// An item needs a watched ad only when the admin starred it AND the master switch is on.
	// Before the server says which (this.shopAds is undefined), an old server always counts the star.
	shopNeedsAd(item) {
		return !!item.ad && this.shopAds !== false;
	}

	// The master switch moved (by the admin here, or the server told us): keep every cached list in step and redraw.
	shopSetAds(on) {
		this.shopAds = on;
		for (const data of Object.values(this.shopCache || {})) if (data) data.ads = on;
		this.shopPaintAds();
		this.shopRender();
	}

	// Plugin admin only: a row under the tabs with the master switch. Off (the default): every decoration is free, stars or not.
	// On: the starred ones need a watched ad. Everyone else gets an empty row, which the stylesheet hides.
	shopPaintAds() {
		const ui = this.shopUi;
		if (!ui?.$ads) return;
		if (!this.shopAdmin) return this.put(ui.$ads);
		const el = this.el.bind(this);
		const on = this.shopAds === true;
		const $sw = el("button", { class: `am-shop-sw${on ? " on" : ""}`, type: "button", role: "switch", "aria-checked": String(on), "aria-label": "Ads for starred decorations" }, el("i"));
		$sw.onclick = async () => {
			$sw.disabled = true;
			this.shopSay("");
			try {
				await this.api("shop", { method: "POST", body: JSON.stringify({ action: "setads", on: !on }) });
				this.shopSetAds(!on);
				this.shopSay(!on ? "Ads are on. Starred decorations need an ad." : "Ads are off. Every decoration is free.", true);
			} catch (e) {
				this.shopSay(/HTTP 404|unknown action/.test(e.message) ? "Your server doesn't have this yet. Update acode-messages-server first." : e.message);
				$sw.disabled = false;
			}
		};
		this.put(ui.$ads, el("div", { class: "tx" }, el("b", { text: "Ads for starred decorations" }), el("small", { text: on ? "On: starred ones need an ad to get." : "Off: every decoration is free." })), $sw);
	}

	// Getting an item: a plain claim, or the ad first when the item needs one.
	// The caller marks the item as owned afterwards.
	async shopGet(item) {
		if (this.shopNeedsAd(item)) return this.shopWatchAd(item);
		try {
			await this.api("shop", { method: "POST", body: JSON.stringify({ action: "claim", id: item.id }) });
		} catch (e) {
			// the saved copy in Favourites can be out of date: the admin may have marked this one as needing an ad since
			if (/^Watch the ad/.test(e.message)) {
				item.ad = true;
				this.shopSetAd(item.id, true);
				this.shopAds = true; // the server just told us ads are on
				throw new Error("This one needs an ad now. Tap Watch ad to get it.");
			}
			throw e;
		}
	}

	// Opens the ad page in the browser, then asks the server every few seconds (and right when you come back to the app)
	// whether the ad was finished. When it was, the token it gave is spent on the claim.
	async shopWatchAd(item) {
		const api = (body) => this.api("shop", { method: "POST", body: JSON.stringify(body) });
		const start = await api({ action: "adstart", id: item.id });
		if (start.owned) return; // you already have it
		if (start.free) {
			// Ads are switched off, or this one is not starred (the app's copy was out of date): no ad, just claim it.
			if (start.ads === false) this.shopSetAds(false);
			else {
				item.ad = false;
				this.shopSetAd(item.id, false);
			}
			await api({ action: "claim", id: item.id });
			return;
		}
		const ui = this.shopUi;
		window.open(start.url, "_system");
		this.shopSay(`Watch the ad (about ${start.wait || 20} seconds), then come back here. The decoration is added by itself.`, true);
		const until = Date.now() + SHOP_AD_WAIT_MS;
		while (Date.now() < until) {
			await shopWait(3000);
			if (this.shopUi !== ui) throw new Error(""); // the shop was closed; nothing to claim for
			const s = await api({ action: "adstatus", token: start.token });
			if (s.done) {
				await api({ action: "claim", id: item.id, adToken: start.token });
				this.shopSay("Thanks for watching! It is yours now.", true);
				return;
			}
		}
		throw new Error("The ad was not finished in time. Tap the button to try again.");
	}

	// Swap a button's label for the spinner while its action runs (the button gets redrawn when it is done).
	shopSpin($b) {
		$b.style.minWidth = `${$b.offsetWidth}px`;
		$b.style.height = `${$b.offsetHeight}px`;
		$b.classList.add("spin");
		$b.disabled = true;
		const $s = this.el("span", { class: "am-spin sm" });
		$s.style.setProperty("--c", "currentColor");
		this.put($b, $s);
	}

	/* ---------- what is equipped ---------- */

	// The key ("d12") of the decoration you have on right now, or null.
	shopEquippedKey() {
		return this.me.avatar_decoration || null;
	}

	shopKey(tab) {
		return tab === "review" ? "review" : tab === "favs" ? "favs" : `${tab}:decoration`;
	}

	// Forget the cached lists of that tab.
	shopDrop(tab) {
		if (!this.shopCache) return;
		delete this.shopCache[`${tab}:decoration`];
	}

	/* ---------- the shop page (Shop button on your profile) ---------- */

	shopPage() {
		const el = this.el.bind(this);
		const ui = (this.shopUi = { $tabs: el("div", { class: "am-shop-m" }), $hl: el("i"), btns: {}, $ads: el("div", { class: "am-shop-ads" }), $msg: el("div"), $body: el("div", { class: "am-shop-body" }) });
		if (this.shopTab !== "mine" && this.shopTab !== "favs" && !(this.shopTab === "review" && this.shopAdmin)) this.shopTab = "browse";
		const note = this.shopNote;
		this.shopNote = "";
		this.shopPaintTabs();
		if (note) this.shopSay(note, true);
		this.shopShow(this.shopTab);
		return [ui.$tabs, ui.$ads, ui.$msg, ui.$body];
	}

	shopPaintTabs() {
		const ui = this.shopUi;
		if (!ui) return;
		const tabs = [["browse", "Browse"], ["favs", "Favourites"], ["mine", "Mine"]];
		if (this.shopAdmin) tabs.push(["review", "Review"]);
		const nodes = [ui.$hl];
		for (const [k, label] of tabs) {
			if (!ui.btns[k]) ui.btns[k] = this.el("button", { type: "button", text: label, onclick: () => this.shopShow(k) });
			ui.btns[k].classList.toggle("on", this.shopTab === k);
			nodes.push(ui.btns[k]);
		}
		// the buttons are only put in when the set of tabs changes (Review appears for the admin), so the highlight glides instead of being rebuilt
		if (ui.$tabs.children.length !== nodes.length) this.put(ui.$tabs, ...nodes);
		ui.$tabs.style.setProperty("--n", String(tabs.length));
		ui.$tabs.classList.toggle("n4", tabs.length > 3);
		ui.$tabs.style.setProperty("--i", String(Math.max(0, tabs.findIndex(([k]) => k === this.shopTab))));
		this.shopPaintAds();
	}

	// A line under the tabs: red for a problem, plain for good news. Empty text clears it.
	shopSay(text, good) {
		const $m = this.shopUi?.$msg;
		if (!$m) return;
		$m.textContent = text || "";
		$m.className = text ? (good ? "am-snote" : "am-ferr") : "";
	}

	async shopShow(tab) {
		const ui = this.shopUi;
		if (!ui) return;
		const prev = this.shopTab;
		this.shopTab = tab;
		this.shopPaintTabs();
		this.shopSay("");
		const key = this.shopKey(tab);
		if (this.shopCache?.[key]) this.shopRender();
		else {
			const card = () => this.el("div", { class: "am-shop-card" }, this.el("div", { class: "am-shop-pv" }, this.sk(104, 104, 52)), this.sk("70%", 14, 7), this.sk("50%", 11, 6), this.sk(86, 34, 17));
			this.put(ui.$body, this.el("div", { class: "am-shop-grid" }, card(), card(), card(), card(), card(), card()));
		}
		// the page slides in from the side you are moving towards, like the emoji pages
		if (prev && prev !== tab) {
			const order = ["browse", "favs", "mine", "review"];
			ui.$body.classList.remove("fwd", "back");
			void ui.$body.offsetWidth;
			ui.$body.classList.add(order.indexOf(tab) > order.indexOf(prev) ? "fwd" : "back");
		}
		const path = tab === "mine" || tab === "favs" ? "shop?view=mine&kind=decoration" : tab === "review" ? "shop?view=pending" : "shop?sort=new&limit=60&kind=decoration";
		try {
			const data = await this.api(path, { cache: "no-store" });
			if (this.shopUi !== ui || this.shopTab !== tab) return;
			this.shopCache = { ...(this.shopCache || {}), [key]: data };
			if (typeof data.ads === "boolean") {
				this.shopAds = data.ads;
				this.shopPaintAds();
			}
			if (typeof data.admin === "boolean" && data.admin !== this.shopAdmin) {
				this.shopAdmin = data.admin;
				this.shopPaintTabs();
			}
			this.shopRender();
		} catch (e) {
			if (this.shopUi !== ui || this.shopTab !== tab) return;
			if (!this.shopCache?.[key]) this.put(ui.$body);
			this.shopSay(/HTTP 404/.test(e.message) ? "Your server doesn't have the shop yet. Update acode-messages-server first." : e.message);
		}
	}

	// Runs one action, shows any error under the tabs, then redraws from what is cached.
	async shopDo(fn) {
		this.shopSay("");
		try {
			await fn();
		} catch (e) {
			this.shopSay(e.message);
		}
		this.shopRender();
	}

	shopRender() {
		const ui = this.shopUi;
		const data = this.shopCache?.[this.shopKey(this.shopTab)];
		if (!ui || !data) return;
		const el = this.el.bind(this);
		// Profile effects are no longer shown in the app, so drop them from every list the server sends.
		const deco = (list) => (list || []).filter((it) => it.kind !== "effect");
		const grid = (items, make) => el("div", { class: "am-shop-grid" }, ...items.map(make));
		const empty = (title, text) => el("div", { class: "am-empty" }, el("span", { class: "ring" }, this.ico("shop", 40)), el("b", { text: title }), el("span", { class: "t", text }));
		const create = () =>
			el(
				"div",
				{ class: "am-shop-top" },
				el("button", {
					class: "am-pillb",
					type: "button",
					text: "+ Create a decoration",
					onclick: () => this.pfsOpen("shopnew"),
				}),
			);
		const api = (body) => this.api("shop", { method: "POST", body: JSON.stringify(body) });

		if (this.shopTab === "browse") {
			const items = deco(data.items);
			const takeDown = (it) =>
				this.shopDo(async () => {
					await api({ action: "review", id: it.id, approve: false, reason: "Taken down" });
					data.items = data.items.filter((x) => x.id !== it.id);
				});
			const out = [create()];
			if (!items.length) out.push(empty("Nothing here yet", "Be the first to make a decoration for everyone to use."));
			else out.push(grid(items, (it) => this.shopCardEl(it, this.shopUseBtn(it), this.shopAdmin ? this.shopSureBtn("Take down", "Tap again to confirm", () => takeDown(it)) : null)));
			if (data.more) {
				out.push(
					el("div", { class: "am-shop-top" }, el("button", {
						class: "am-pillb",
						type: "button",
						text: "Show more",
						onclick: () =>
							this.shopDo(async () => {
								const d = await this.api(`shop?sort=new&limit=60&kind=decoration&offset=${data.items.length}`, { cache: "no-store" });
								data.items.push(...d.items);
								data.more = !!d.more;
							}),
					})),
				);
			}
			this.put(ui.$body, ...out);
			return;
		}

		if (this.shopTab === "favs") {
			// data here is your collection (what you own); the favourites themselves live on this device
			const have = new Set([...(data.owned || []), ...(data.created || [])].map((x) => x.id));
			const items = this.shopFavs().map((f) => ({ ...f, owned: have.has(f.id) || !!this.shopClaimed?.has(f.id) }));
			if (!items.length) this.put(ui.$body, empty("No favourites yet", "Tap the heart on a decoration to keep it here."));
			else this.put(ui.$body, grid(items, (it) => this.shopCardEl(it, this.shopUseBtn(it))));
			return;
		}

		if (this.shopTab === "mine") {
			const owned = deco(data.owned);
			const created = deco(data.created);
			const remove = (it) =>
				this.shopDo(async () => {
					await api({ action: "remove", id: it.id });
					data.created = (data.created || []).filter((x) => x.id !== it.id);
					data.owned = (data.owned || []).filter((x) => x.id !== it.id);
					this.shopDrop("browse");
					this.shopClaimed?.delete(it.id);
					delete this.shopCache.favs;
					if (this.me.avatar_decoration === it.key) this.state.user = { ...this.state.user, avatar_decoration: null };
				});
			const out = [create(), this.pfsLabel("Your collection")];
			if (this.shopEquippedKey()) {
				out.push(el("div", { class: "am-shop-top" }, el("button", { class: "am-pillb danger", type: "button", text: "Remove current decoration", onclick: () => this.shopDo(() => this.shopEquip(null)) })));
			}
			if (owned.length) out.push(grid(owned, (it) => this.shopCardEl(it, this.shopUseBtn(it))));
			else out.push(this.pfsNote("Decorations you get from the shop show up here."));
			if (created.length) {
				const status = (it) => (it.status === "approved" ? "Live in the shop" : it.status === "pending" ? "Waiting for review" : `Rejected${it.reason ? `: ${it.reason}` : ""}`);
				out.push(
					this.pfsLabel("Submitted by you"),
					grid(created, (it) =>
						this.shopCardEl(it, el("small", { class: `am-shop-st ${it.status}`, text: status(it) }), it.status === "approved" ? this.shopUseBtn(it) : null, this.shopSureBtn("Delete", "Tap again to delete", () => remove(it))),
					),
				);
			}
			this.put(ui.$body, ...out);
			return;
		}

		// Review queue (plugin admin only).
		const items = deco(data.items);
		const review = (it, approve, reason) =>
			this.shopDo(async () => {
				await api({ action: "review", id: it.id, approve, reason });
				data.items = data.items.filter((x) => x.id !== it.id);
				this.shopDrop("browse");
			});
		if (!items.length) return this.put(ui.$body, empty("Nothing waiting", "New decorations show up here to be approved."));
		this.put(
			ui.$body,
			grid(items, (it) => {
				const $why = el("input", { class: "am-inp", placeholder: "Reason if rejecting (optional)", maxlength: "160", style: "margin:6px 0 0;width:100%" });
				return this.shopCardEl(
					it,
					$why,
					el("div", { class: "am-shop-row" }, el("button", { class: "am-pillb", type: "button", text: "Approve", onclick: () => review(it, true) }), el("button", { class: "am-pillb danger", type: "button", text: "Reject", onclick: () => review(it, false, $why.value.trim()) })),
				);
			}),
		);
	}

	shopCardEl(item, ...kids) {
		const el = this.el.bind(this);
		const bits = [`by ${item.creator?.name || "someone"}`];
		if (item.animated) bits.push("animated");
		const on = this.shopEquippedKey() === item.key;
		const canFav = this.shopTab !== "review" && (!item.status || item.status === "approved");
		return el(
			"div",
			{ class: `am-shop-card${on ? " on" : ""}` },
			canFav ? this.shopFavBtn(item) : null,
			this.shopStarBtn(item),
			this.shopPreview(this.shopImg(item), item.animated, 104, item.key),
			el("b", { text: item.name }),
			el("small", { text: bits.join(" \u00B7 ") }),
			...kids,
		);
	}

	// Get it (free) -> Equip -> Unequip.
	shopUseBtn(item) {
		const on = this.shopEquippedKey() === item.key;
		const free = !(item.price > 0);
		const $b = this.el("button", { class: `am-pillb${on ? " danger" : ""}`, type: "button", text: !item.owned ? (free ? (this.shopNeedsAd(item) ? "Watch ad to get it" : "Get it free") : "Not available") : on ? "Unequip" : "Equip" });
		if (!item.owned && !free) $b.disabled = true;
		$b.onclick = () =>
			this.shopDo(async () => {
				this.shopSpin($b);
				if (!item.owned) {
					await this.shopGet(item);
					item.owned = true;
					item.claims = (item.claims || 0) + 1;
					if (!this.shopClaimed) this.shopClaimed = new Set();
					this.shopClaimed.add(item.id);
					this.shopDrop("mine"); // reload your collection next time
				} else await this.shopEquip(on ? null : item.key);
			});
		return $b;
	}

	// A button that needs a second tap within 3 seconds, for things that can't be undone.
	shopSureBtn(label, sure, run) {
		const $b = this.el("button", { class: "am-pillb danger", type: "button", text: label });
		let armed = false;
		let timer = 0;
		$b.onclick = () => {
			if (!armed) {
				armed = true;
				$b.textContent = sure;
				timer = setTimeout(() => {
					armed = false;
					$b.textContent = label;
				}, 3000);
				return;
			}
			clearTimeout(timer);
			$b.disabled = true;
			run();
		};
		return $b;
	}

	// Put a decoration on (key like "d12") or take it off (null). The server checks you own it.
	async shopEquip(key) {
		const { user: nu } = await this.api("me", { method: "POST", body: JSON.stringify({ decoration: key }) });
		this.applyMe(nu);
		this.paintHome();
		this.refreshHome();
	}

	/* ---------- the template page (a settings page, so it has the back arrow) ---------- */

	shopTemplate() {
		const el = this.el.bind(this);
		const L = DECO_LIMITS;
		const W = L.side;
		const H = L.side;
		const tpl = SHOP_TEMPLATE;
		const $err = el("div", { class: "am-ferr" });
		const $img = el("img", { alt: `Decoration template: ${W} by ${H} canvas with a 240 by 240 avatar circle in the middle` });
		$img.style.cssText = "display:block;width:min(100%,288px);aspect-ratio:1;margin:14px auto;background:#fff;border-radius:12px";
		$img.onerror = () => {
			$img.style.display = "none";
			$err.textContent = "Couldn't load the template. Check your connection and try again.";
		};
		$img.src = tpl;

		// Native download: ask where to save (Acode's folder picker), fetch the PNG, write it with Acode's file system.
		// Older Acode without those modules falls back to opening the link in the browser.
		const saveName = "decoration-template.png";
		let busy = false;
		const $dl = this.pfsRow({ icon: "image", title: "Download template", sub: `Pick a folder and save ${saveName}`, onclick: () => save() });
		const say = (t) => {
			const $s = $dl.querySelector("small");
			if ($s) $s.textContent = t;
		};
		const save = async () => {
			if (busy) return;
			let fileBrowser;
			let fs;
			try {
				fileBrowser = acode.require("fileBrowser");
				fs = acode.require("fs");
			} catch {}
			if (typeof fileBrowser !== "function" || typeof fs !== "function") {
				window.open(tpl, "_system");
				return;
			}
			let dir;
			try {
				dir = await fileBrowser("folder", "Choose where to save the template");
			} catch {
				return; // cancelled
			}
			if (!dir?.url) return;
			busy = true;
			say("Saving\u2026");
			try {
				const r = await fetch(tpl, { cache: "no-store" });
				if (!r.ok) throw new Error(`HTTP ${r.status}`);
				const buf = await r.arrayBuffer();
				const url = await (await fs(dir.url)).createFile(saveName, "");
				await (await fs(url)).writeFile(buf);
				say(`Saved to ${dir.name || "that folder"} \u2713`);
				this.flash(`Saved ${saveName}`);
			} catch (e) {
				say("Couldn't save it there. Try another folder, or use Open in browser");
				this.flash(`Couldn't save: ${e?.message || e}`);
			}
			busy = false;
		};
		const $done = el("button", { class: "am-go", text: "Done" });
		$done.onclick = () => this.pfsBack();
		return [
			this.pfsNote(`This is the guide for your ${W}\u00D7${H} picture. The pink circle is where your profile picture sits, so keep it clear. Draw around it, hide or delete the guide, then export a see-through PNG.`),
			$img,
			$err,
			this.pfsGroup(
				$dl,
				this.pfsRow({ icon: "image", title: "Open in browser", sub: "Backup: press and hold the picture there to save it", onclick: () => window.open(tpl, "_system") }),
				this.pfsRow({
					icon: "file",
					title: "Copy link",
					sub: "Link to the template PNG",
					onclick: async () => {
						await this.copy(tpl);
						this.flash("Link copied");
					},
				}),
			),
			$done,
		];
	}

	/* ---------- making one ---------- */

	shopCreate() {
		const el = this.el.bind(this);
		const L = DECO_LIMITS;
		const W = L.side;
		const H = L.side;
		let picked = null; // { image (data URL), info }
		const $pv = el("div", { class: "am-shop-new" });
		const $pick = el("button", { class: "am-pillb", type: "button" });
		const $name = el("input", { class: "am-inp", placeholder: "Name, for example Dark Moon", maxlength: String(L.maxName), autocapitalize: "off" });
		const $err = el("div", { class: "am-ferr" });
		const $go = el("button", { class: "am-go", text: "Submit for review" });
		const paint = () => {
			this.put($pv, picked ? this.shopPreview(picked.image, picked.info.animated, 136, "d0") : el("div", { class: "am-shop-ph", text: "Your picture shows here" }));
			$pick.textContent = picked ? "Choose a different picture" : "Choose picture";
		};
		$pick.onclick = () => {
			$err.textContent = "";
			const $f = document.createElement("input");
			$f.type = "file";
			$f.accept = "image/png,image/webp,.png,.apng,.webp";
			$f.style.display = "none";
			$f.onchange = async () => {
				const f = $f.files?.[0];
				$f.remove();
				if (!f) return;
				try {
					const admin = !!this.shopAdmin; // the plugin admin has no size, shape or length limits (the server agrees)
					if (!admin && f.size > L.bytes) throw new Error(decoProblem(null, f.size));
					if (/gif/i.test(f.type) || /\.gif$/i.test(f.name)) throw new Error("GIF can't be used here, its edges are not smooth. Save the animation as an APNG or WebP instead.");
					const bytes = await shopReadBytes(f);
					const info = decoInfo(bytes);
					const why = admin ? (info ? null : "That file could not be read. Use a PNG, an animated PNG (APNG) or a WebP picture.") : decoProblem(info, bytes.length);
					if (why) throw new Error(why);
					picked = { image: `data:${info.mime};base64,${shopBase64(bytes)}`, info };
				} catch (e) {
					picked = null;
					$err.textContent = e.message;
				}
				paint();
			};
			this.$root.append($f);
			$f.click();
		};
		$go.onclick = async () => {
			const name = cleanDecoName($name.value);
			if (!picked) {
				$err.textContent = "Choose a picture first.";
				return;
			}
			if (!name) {
				$err.textContent = `Give it a name (${L.minName} to ${L.maxName} letters).`;
				return;
			}
			$go.disabled = true;
			$go.textContent = "Submitting\u2026";
			$err.textContent = "";
			try {
				const r = await this.api("shop", { method: "POST", body: JSON.stringify({ action: "create", kind: "decoration", name, image: picked.image }) });
				this.shopCache = {};
				this.shopTab = "mine";
				this.shopNote = r.item?.status === "approved" ? "Your decoration is live in the shop." : "Submitted! It shows up in the shop once it is approved.";
				this.pfsOpen("shop", "back");
			} catch (e) {
				$err.textContent = /HTTP 404/.test(e.message) ? "Your server doesn't have the shop yet. Update acode-messages-server first." : e.message;
				$go.disabled = false;
				$go.textContent = "Submit for review";
			}
		};
		paint();
		const limits = `Limits: ${W}\u00D7${H}, at most ${Math.round(L.bytes / 1000)} KB. Animations can run ${L.maxMs / 1000} seconds with up to ${L.maxFrames} frames. GIF isn't supported.`;
		return [
			this.pfsLabel("How to make one"),
			this.pfsNote(`Draw it on a see-through ${W}\u00D7${H} picture. Your profile picture sits in the middle (240\u00D7240), so keep that area clear. Save it as a PNG, or as an animated PNG (APNG) or WebP to make it move.`),
			this.pfsGroup(this.pfsRow({ icon: "image", title: "Open the template", sub: "A guide with the avatar circle marked", onclick: () => this.pfsOpen("shoptemplate") })),
			this.pfsNote(
				this.shopAdmin
					? `No limits for you as plugin admin: any size, shape or length, as long as it is a PNG, APNG or WebP the server can receive (about 3 MB at most). Pictures that are not ${W}\u00D7${H} may not line up with the avatar.`
					: limits,
			),
			this.pfsLabel("Your decoration"),
			$pv,
			el("div", { class: "am-shop-top" }, $pick),
			el("div", { class: "am-fl", text: "Name" }),
			$name,
			$err,
			$go,
			this.pfsNote("Everyone can use it once it is approved. Only upload art that is yours and suitable for everyone."),
		];
	}
}
