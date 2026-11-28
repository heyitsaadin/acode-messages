// Avatar decorations: animated rings and accessories drawn around profile pictures.
// The look of each one is CSS (avatar-decorations.css); the server only stores the name.
// Keep this list in step with DECORATIONS in the server (lib/deco.js).
// This file also holds the GIF picking helpers used by Edit profile.
import { GIF_LIMITS, gifInfo, gifProblem, isGifBytes } from "../gif.js";

export const DECORATIONS = [
	{ id: "neon", name: "Neon" },
	{ id: "gold", name: "Gold" },
	{ id: "rainbow", name: "Rainbow" },
	{ id: "fire", name: "Fire" },
	{ id: "frost", name: "Frost" },
	{ id: "halo", name: "Halo" },
	{ id: "crown", name: "Crown" },
	{ id: "ears", name: "Cat ears" },
	{ id: "horns", name: "Horns" },
	{ id: "aurora", name: "Aurora" },
	{ id: "galaxy", name: "Galaxy" },
	{ id: "electric", name: "Electric" },
	{ id: "sakura", name: "Sakura" },
	{ id: "ember", name: "Ember" },
];

const readBytes = (file) =>
	new Promise((resolve, reject) => {
		const r = new FileReader();
		r.onload = () => resolve(new Uint8Array(r.result));
		r.onerror = () => reject(new Error("Could not read that file"));
		r.readAsArrayBuffer(file);
	});

export class AvatarDecorationMethods {
	/* ---------- avatar decorations ---------- */

	// The tiles of the picker in Edit profile: "None" first, then every decoration drawn on the person's own picture.
	// user: { name, avatar_url }, current: the chosen id or null, onPick(id|null) is called when one is tapped.
	decoTiles(user, current, onPick) {
		const tile = (id, name) =>
			this.el(
				"button",
				{ class: `am-deco-t${(current || null) === id ? " on" : ""}`, type: "button", onclick: () => onPick(id) },
				this.avatar({ ...user, avatar_decoration: id }, 44),
				this.el("span", { text: name }),
			);
		return [tile(null, "None"), ...DECORATIONS.map((d) => tile(d.id, d.name))];
	}

	/* ---------- the Avatar decoration page (opened from Edit profile, like Discord's) ---------- */
	// Top: a live preview of your picture with the decoration. Under it three groups: Simple avatars (the built-in
	// ones, two rows then "Show more"), Favourites (hearted in the shop, three rows then "Show more") and What's in
	// the shop (all of it). Tap one to preview it; Apply hands it back to Edit profile, which saves it together with
	// everything else. Whatever is still loading shows a shimmering placeholder. Method names start with "dp".

	// A short line under a decoration's name.
	dpSub(it) {
		if (!it || !it.key) return "Just your picture";
		if (it.builtin) return "Simple avatar";
		const bits = ["Shop"];
		if (it.creator?.name) bits.push(`by ${it.creator.name}`);
		if (it.animated) bits.push("animated");
		return bits.join(" \u00B7 ");
	}

	// Every shop decoration we already know about (favourites, your collection, the shop list), for names and pictures.
	dpPool() {
		const c = this.shopCache || {};
		const m = c["mine:decoration"] || c.favs;
		return [...this.shopFavs(), ...(m?.owned || []), ...(m?.created || []), ...(c["browse:decoration"]?.items || [])].filter((x) => x && x.key && x.kind !== "effect");
	}

	// What we know about a decoration key: null = none, a built-in id, or a shop key like "d12".
	dpInfo(key) {
		if (!key) return { key: null, name: "None", sub: this.dpSub(null) };
		const b = DECORATIONS.find((d) => d.id === key);
		if (b) return { key, name: b.name, builtin: true, sub: this.dpSub({ key, builtin: true }) };
		const it = this.dpPool().find((x) => x.key === key);
		if (it) return { ...it, sub: this.dpSub(it) };
		return { key, name: "Shop decoration", sub: "From the shop", id: Number(String(key).slice(1)), unknown: true };
	}

	// Loads your shop collection (what you own) and keeps it where the shop page keeps it too.
	async dpFetchMine() {
		const d = await this.api("shop?view=mine&kind=decoration", { cache: "no-store" });
		this.shopCache = { ...(this.shopCache || {}), "mine:decoration": d };
		return d;
	}

	// Until a shop decoration's picture has loaded, a shimmering ring stands where it will be (instead of an empty
	// space), then the picture fades in. Returns start(), which begins loading it: a grid calls it when the tile
	// scrolls into view, everything else calls it at once. still: show only the first frame (moving ones in a grid).
	dpLoad($a, key, still) {
		const $l = $a?.querySelector(".am-deco-img");
		if (!$l) return () => {};
		const src = `/api/shop?deco=${String(key).slice(1)}`;
		const live = $l.style.backgroundImage;
		const $sk = this.el("span", { class: "am-sk am-deco-sk" });
		$l.style.backgroundImage = "none";
		$l.style.opacity = "0";
		$a.append($sk);
		let started = false;
		const ready = (url) => {
			$l.style.backgroundImage = url ? `url("${url}")` : live;
			$l.style.opacity = "";
			$sk.remove();
		};
		return () => {
			if (started) return;
			started = true;
			if (still) this.shopStill(src, ready);
			else {
				const im = new Image();
				im.onload = im.onerror = () => ready(null);
				im.src = this.bannerSrc(src);
			}
		};
	}

	// The row in Edit profile: your picture with the decoration, its name, and an arrow.
	dpRow(who, key, onclick) {
		const el = this.el.bind(this);
		const it = this.dpInfo(key);
		const $a = this.avatar({ ...who, avatar_decoration: key || null }, 40);
		if (/^d\d/.test(key || "")) this.dpLoad($a, key, false)();
		return el("div", { class: "am-sr tap am-dp-row", onclick }, el("span", { class: "am-dp-th" }, $a), el("div", { class: "tx" }, el("b", { text: it.name }), el("small", { text: it.sub })), this.ico("chev", 18));
	}

	// who: { name, avatar_url } for the previews, current: the decoration key now chosen (or null),
	// back(): leave without a change, done(key): apply the chosen one (null = none).
	dpOpen({ who, current, back, done }) {
		const el = this.el.bind(this);
		const SIMPLE_MAX = 6; // two rows of three
		const FAVS_MAX = 9; // three rows
		const seq = (this.dpSeq = (this.dpSeq || 0) + 1);
		const alive = () => this.dpSeq === seq && this.pfsPage === "decopick";
		const cache = () => this.shopCache || {};
		const mine = () => cache()["mine:decoration"] || cache().favs || null;
		const real = (x) => x && x.key && x.kind !== "effect";
		const isShop = (k) => /^d\d/.test(k || "");
		let mineFailed = false;
		const owns = (it) => {
			if (!it.key || it.builtin) return true;
			const m = mine();
			const have = [...(m?.owned || []), ...(m?.created || [])].some((x) => x.id === it.id);
			return !!(it.owned || have || this.shopClaimed?.has(it.id));
		};
		const free = (it) => !(it.price > 0);

		const builtinList = [{ key: null, name: "None" }, ...DECORATIONS.map((d) => ({ key: d.id, name: d.name, builtin: true }))];
		let pick = current || null;
		// start expanded when the chosen one would otherwise be hidden
		let simpleAll = builtinList.findIndex((x) => x.key === pick) >= SIMPLE_MAX;
		let favsAll = this.shopFavs().filter(real).findIndex((x) => x.key === pick) >= FAVS_MAX;
		let shopItems = cache()["browse:decoration"]?.items ? cache()["browse:decoration"].items.filter(real) : null; // null = not loaded yet
		let shopMore = false; // more pages are still coming in
		let shopErr = "";
		let busy = false;

		const $err = el("div", { class: "am-ferr" });
		const $top = el("div");
		const $nm = el("div", { class: "am-dp-nm" });
		const $simple = el("div");
		const $favs = el("div");
		const $shop = el("div");
		const $pillTx = el("span", { class: "tx" });
		const $pillBtn = el("button", { type: "button" });
		const $pill = el("div", { class: "am-savepill" }, $pillTx, $pillBtn);

		// Shop pictures only start loading when their tile is close to the screen, so a long list stays light.
		const io =
			typeof IntersectionObserver === "function"
				? new IntersectionObserver(
						(entries) => {
							for (const e of entries) {
								if (!e.isIntersecting) continue;
								io.unobserve(e.target);
								if (alive()) e.target._load?.();
							}
						},
						{ rootMargin: "320px 0px" },
					)
				: null;

		// placeholders
		const skc = (w, h, r) => {
			const $s = this.sk(w, h, r);
			$s.style.margin = "6px auto 0";
			return $s;
		};
		const skTile = () => el("div", { class: "am-dp-t", style: "pointer-events:none" }, this.sk(52, 52, 26), this.sk("70%", 12, 6), this.sk(36, 9, 5));

		// the preview: one big picture and four small ones, like Discord (with and without the online dot)
		const paintTop = () => {
			const it = this.dpInfo(pick);
			const u = { ...who, avatar_decoration: pick };
			const av = (size, online) => {
				const $x = online === undefined ? this.avatar(u, size) : this.avw(u, size, online);
				if (isShop(pick)) this.dpLoad($x.classList.contains("am-av") ? $x : $x.querySelector(".am-av"), pick, false)();
				return $x;
			};
			this.put($top, el("div", { class: "am-dp-top" }, el("div", { class: "am-dp-big" }, av(120)), el("div", { class: "am-dp-sm" }, av(44, false), av(44, true), av(30, false), av(30, true))));
			// a shop decoration we have no name for yet (your collection is still loading) gets a placeholder name
			if (it.unknown && !mine() && !mineFailed) this.put($nm, skc("46%", 22, 8), skc("62%", 13, 6));
			else this.put($nm, el("b", { text: pick ? it.name : "No decoration" }), el("small", { text: it.sub }));
		};

		const mark = () => $pg.querySelectorAll(".am-dp-t").forEach(($b) => $b.classList.toggle("on", $b.dataset.k === (pick || "")));
		const select = (key) => {
			pick = key || null;
			$err.textContent = "";
			mark();
			paintTop();
			sync();
		};

		// the small line under a shop tile; a placeholder while we don't know yet whether you own it
		const status = (it) => {
			if (!it.key || it.builtin) return null;
			if (it.owned === undefined && !mine() && !mineFailed && !this.shopClaimed?.has(it.id)) return this.sk(36, 9, 5);
			return el("small", { text: owns(it) ? "Owned" : free(it) ? "Free" : "Locked" });
		};

		// one square in a group: the picture with the decoration, its name, and a small status for shop ones
		const tile = (it) => {
			const $a = this.avatar({ ...who, avatar_decoration: it.key }, 52);
			// a grid of moving pictures is noisy and heavy: tiles show the first frame, the big preview above moves
			const start = isShop(it.key) ? this.dpLoad($a, it.key, !!it.animated) : null;
			const $b = el("button", { class: `am-dp-t${(pick || null) === (it.key || null) ? " on" : ""}`, type: "button", onclick: () => select(it.key) }, $a, el("span", { class: "n", text: it.name }), status(it));
			$b.dataset.k = it.key || "";
			if (start) {
				if (io) {
					$b._load = start;
					io.observe($b);
				} else start();
			}
			return $b;
		};

		const moreBtn = (all, count, toggle) => el("div", { class: "am-shop-top", style: "padding-top:12px" }, el("button", { class: "am-pillb", type: "button", text: all ? "Show less" : `Show ${count} more`, onclick: toggle }));

		const paintSimple = () => {
			const cut = builtinList.length > SIMPLE_MAX;
			const list = !cut || simpleAll ? builtinList : builtinList.slice(0, SIMPLE_MAX);
			this.put(
				$simple,
				el("div", { class: "am-dp-g" }, ...list.map(tile)),
				cut
					? moreBtn(simpleAll, builtinList.length - SIMPLE_MAX, () => {
							simpleAll = !simpleAll;
							paintSimple();
						})
					: null,
			);
		};
		const paintFavs = () => {
			const all = this.shopFavs().filter(real);
			if (!all.length) return this.put($favs, el("div", { class: "am-dp-empty", text: "Tap the heart on a decoration in the shop to keep it here." }));
			const cut = all.length > FAVS_MAX;
			const list = !cut || favsAll ? all : all.slice(0, FAVS_MAX);
			this.put(
				$favs,
				el("div", { class: "am-dp-g" }, ...list.map(tile)),
				cut
					? moreBtn(favsAll, all.length - FAVS_MAX, () => {
							favsAll = !favsAll;
							paintFavs();
						})
					: null,
			);
		};
		// the whole shop, no "show more": placeholders until the first page is in, and a row of them while more pages arrive
		const paintShop = () => {
			if (!shopItems) {
				if (shopErr) return this.put($shop, el("div", { class: "am-dp-empty", text: shopErr }));
				return this.put($shop, el("div", { class: "am-dp-g" }, skTile(), skTile(), skTile(), skTile(), skTile(), skTile()));
			}
			if (!shopItems.length && !shopMore) return this.put($shop, el("div", { class: "am-dp-empty", text: "Nothing in the shop yet." }));
			this.put($shop, el("div", { class: "am-dp-g" }, ...shopItems.map(tile), ...(shopMore ? [skTile(), skTile(), skTile()] : [])));
		};
		const repaintAll = () => {
			paintTop();
			paintFavs();
			paintShop();
			sync();
		};

		// the bar at the bottom: shows once the choice differs from what is set now
		const sync = () => {
			const it = this.dpInfo(pick);
			const changed = (pick || null) !== (current || null);
			$pill.classList.toggle("show", changed);
			const need = !!pick && !owns(it);
			$pillTx.textContent = pick ? (need ? `${it.name} is not in your collection yet` : `Use ${it.name}`) : "Use no decoration";
			if (!busy) {
				$pillBtn.textContent = need ? (free(it) ? "Get it free" : "Unavailable") : "Apply";
				$pillBtn.disabled = need && !free(it);
			}
		};

		const ensureMine = async () => {
			if (!mine()) await this.dpFetchMine();
		};
		$pillBtn.onclick = async () => {
			if (busy) return;
			const key = pick;
			const it = this.dpInfo(key);
			if (key && !owns(it)) {
				busy = true;
				$pillBtn.disabled = true;
				const $s = this.spinner("sm");
				$pillBtn.replaceChildren($s);
				try {
					await ensureMine(); // it may already be yours, the list just had not loaded
					if (!owns(it)) {
						if (!free(it)) throw new Error("That one is not available yet.");
						await this.api("shop", { method: "POST", body: JSON.stringify({ action: "claim", id: it.id }) });
						if (!this.shopClaimed) this.shopClaimed = new Set();
						this.shopClaimed.add(it.id);
						this.shopDrop("mine"); // reload your collection next time
					}
				} catch (e) {
					busy = false;
					if (alive()) {
						$err.textContent = e.message;
						sync();
					}
					return;
				}
				busy = false;
			}
			if (alive()) done(key);
		};

		const $pg = el(
			"div",
			{ class: "am-spg fwd" },
			el("div", { class: "am-sth st" }, el("button", { class: "am-btn", type: "button", "aria-label": "Back", onclick: () => back() }, this.ico("back", 24)), el("h3", { text: "Avatar decoration" })),
			$err,
			$top,
			$nm,
			this.pfsLabel("Simple avatars"),
			$simple,
			this.pfsLabel("Favourites"),
			$favs,
			this.pfsLabel("What's in the shop"),
			$shop,
			el("div", { class: "am-dp-pad" }),
			el("div", { class: "am-savebar" }, $pill),
		);

		paintTop();
		paintSimple();
		paintFavs();
		paintShop();
		sync();
		this.openSheet(true, "", [$pg]);
		this.$sheet?.querySelector(".am-sx")?.remove(); // the back arrow is the way out here
		this.pfsPage = "decopick"; // openSheet clears this, so it is set after
		this.dpBack = back;

		// Your collection and the shop load in the background; the page is already usable.
		if (!mine()) {
			ensureMine()
				.then(() => alive() && repaintAll())
				.catch(() => {
					mineFailed = true;
					if (alive()) repaintAll();
				});
		}
		// The shop comes in pages of 60. A list we already have is shown at once and swapped when the fresh one is complete;
		// otherwise each page appears as it arrives, with placeholders after it until the last one.
		const loadShop = async () => {
			const had = !!shopItems;
			const acc = [];
			const seen = new Set();
			let admin;
			for (let page = 0; page < 20; page++) {
				const d = await this.api(`shop?sort=new&limit=60&kind=decoration${acc.length ? `&offset=${acc.length}` : ""}`, { cache: "no-store" });
				if (page === 0 && typeof d.admin === "boolean") admin = d.admin;
				const got = d.items || [];
				for (const it of got) {
					if (seen.has(it.id)) continue;
					seen.add(it.id);
					acc.push(it);
				}
				const last = !d.more || !got.length;
				// keep the full list where the shop page keeps its own
				if (last) this.shopCache = { ...(this.shopCache || {}), "browse:decoration": { ...(cache()["browse:decoration"] || {}), ...(admin === undefined ? {} : { admin }), items: acc, more: false } };
				if (!alive()) return;
				if (!had || last) shopItems = acc.filter(real);
				shopMore = !had && !last;
				paintShop();
				sync();
				if (last) return;
			}
			shopMore = false;
			paintShop();
		};
		loadShop().catch((e) => {
			if (!alive()) return;
			shopMore = false;
			if (!shopItems) shopErr = /HTTP 404/.test(e.message) ? "Your server doesn't have the shop yet." : "Couldn't load the shop. Check your connection.";
			paintShop();
		});
	}

	/* ---------- GIF pictures ---------- */

	async looksLikeGif(file) {
		if (file.type === "image/gif") return true;
		if (file.type && file.type !== "application/octet-stream") return false;
		try {
			return isGifBytes(await readBytes(file.slice(0, 6)));
		} catch {
			return false;
		}
	}

	async prepGif(file, kind) {
		const tooBig = gifProblem(null, file.size, kind);
		if (file.size > GIF_LIMITS[kind].bytes) throw new Error(tooBig);
		const b = await readBytes(file);
		const why = gifProblem(gifInfo(b), file.size, kind);
		if (why) throw new Error(why);
		let s = "";
		for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
		return `data:image/gif;base64,${btoa(s)}`;
	}
}
