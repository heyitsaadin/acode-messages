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
	// ones), Favourites (hearted in the shop) and What's in the shop. Tap one to preview it; Apply hands it back to
	// Edit profile, which saves it together with everything else. Method names start with "dp" (decoration page).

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

	// The row in Edit profile: your picture with the decoration, its name, and an arrow.
	dpRow(who, key, onclick) {
		const el = this.el.bind(this);
		const it = this.dpInfo(key);
		return el(
			"div",
			{ class: "am-sr tap am-dp-row", onclick },
			el("span", { class: "am-dp-th" }, this.avatar({ ...who, avatar_decoration: key || null }, 40)),
			el("div", { class: "tx" }, el("b", { text: it.name }), el("small", { text: it.sub })),
			this.ico("chev", 18),
		);
	}

	// who: { name, avatar_url } for the previews, current: the decoration key now chosen (or null),
	// back(): leave without a change, done(key): apply the chosen one (null = none).
	dpOpen({ who, current, back, done }) {
		const el = this.el.bind(this);
		const SIMPLE_MAX = 6; // two rows of three, then a Show more button
		const FAVS_MAX = 9; // three rows of three, then a Show more button
		const seq = (this.dpSeq = (this.dpSeq || 0) + 1);
		const alive = () => this.dpSeq === seq && this.pfsPage === "decopick";
		const cache = () => this.shopCache || {};
		const mine = () => cache()["mine:decoration"] || cache().favs || null;
		const real = (x) => x && x.key && x.kind !== "effect";
		const owns = (it) => {
			if (!it.key || it.builtin) return true;
			const m = mine();
			const have = [...(m?.owned || []), ...(m?.created || [])].some((x) => x.id === it.id);
			return !!(it.owned || have || this.shopClaimed?.has(it.id));
		};
		const free = (it) => !(it.price > 0);
		let pick = current || null;
		let simpleAll = false;
		let favsAll = false;
		let shopErr = "";
		let shopMore = true; // the shop is still being fetched page by page
		let mineBad = false; // your collection could not be loaded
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

		// A shop decoration's picture takes a moment: a shimmering ring stands where it will be, then the picture fades in.
		// still = true shows the first frame of an animated one (for the grids); the big preview keeps it moving.
		// With a done callback (the grid tiles) no ring is drawn: the whole card shimmers instead and done() is called once the picture is ready.
		// Returns true when there is a picture to wait for.
		const loading = ($a, it, still, done) => {
			const $l = $a.querySelector(".am-deco-img");
			if (!$l || !/^d\d/.test(it.key || "")) return false;
			const live = $l.style.backgroundImage;
			const $sk = done ? null : el("span", { class: "am-sk am-deco-sk" });
			$l.style.opacity = "0";
			if ($sk) $a.append($sk);
			const ready = (s) => {
				if (s) $l.style.backgroundImage = `url("${s}")`;
				$sk?.remove();
				$l.style.opacity = "";
				done?.();
			};
			if (still && it.animated) {
				$l.style.backgroundImage = "none";
				this.shopStill(this.shopImg(it), (s) => {
					if (!s) $l.style.backgroundImage = live;
					ready(s);
				});
			} else {
				const im = new Image();
				im.onload = im.onerror = () => ready();
				im.src = this.bannerSrc(this.shopImg(it));
			}
			return true;
		};
		// a skeleton square while the shop is still coming in
		const skTile = () => el("div", { class: "am-dp-t" }, el("span", { style: "width:52px;height:52px" }), el("span", { style: "height:17px" }), el("span", { style: "height:12px" }), el("span", { class: "am-dp-cover" }));

		// the preview: one big picture and four small ones, like Discord (with and without the online dot)
		const paintTop = () => {
			const it = this.dpInfo(pick);
			const u = { ...who, avatar_decoration: pick };
			this.put(
				$top,
				el("div", { class: "am-dp-top" }, el("div", { class: "am-dp-big" }, this.avatar(u, 120)), el("div", { class: "am-dp-sm" }, this.avw(u, 44, false), this.avw(u, 44, true), this.avw(u, 30, false), this.avw(u, 30, true))),
			);
			this.put($nm, el("b", { text: pick ? it.name : "No decoration" }), el("small", { text: it.sub }));
			$top.querySelectorAll(".am-av").forEach(($a) => loading($a, it, false));
		};

		const mark = () => $pg.querySelectorAll(".am-dp-t").forEach(($b) => $b.classList.toggle("on", $b.dataset.k === (pick || "")));
		const select = (key) => {
			pick = key || null;
			$err.textContent = "";
			mark();
			paintTop();
			sync();
		};

		// one square in a group: the picture with the decoration, its name, and a small status for shop ones
		const tile = (it) => {
			const $a = this.avatar({ ...who, avatar_decoration: it.key }, 52);
			// a grid of moving pictures is noisy and heavy: show the first frame here, the big preview above moves
			// the whole card shimmers (a cover over it) until the decoration is fully loaded, then the cover fades away
			const $cover = el("span", { class: "am-dp-cover" });
			const waiting = loading($a, it, true, () => {
				$cover.classList.add("out");
				setTimeout(() => $cover.remove(), 320);
			});
			const status = () => (!mine() && !mineBad ? this.sk(34, 9, 5) : el("small", { text: owns(it) ? "Owned" : free(it) ? "Free" : "Locked" }));
			const $b = el(
				"button",
				{ class: `am-dp-t${(pick || null) === (it.key || null) ? " on" : ""}`, type: "button", onclick: () => select(it.key) },
				$a,
				el("span", { class: "n", text: it.name }),
				it.key && !it.builtin ? status() : null,
			);
			$b.dataset.k = it.key || "";
			if (waiting) $b.append($cover);
			return $b;
		};

		// a group that shows only its first rows, with a button under it to open the rest (and fold it again)
		const fold = (list, max, open, toggle) => {
			const grid = el("div", { class: "am-dp-g" }, ...(open ? list : list.slice(0, max)).map(tile));
			if (list.length <= max) return [grid];
			const btn = el("div", { class: "am-shop-top", style: "padding-top:12px" }, el("button", { class: "am-pillb", type: "button", text: open ? "Show less" : `Show more (${list.length - max})`, onclick: toggle }));
			return [grid, btn];
		};
		const paintSimple = () => {
			const list = [{ key: null, name: "None" }, ...DECORATIONS.map((d) => ({ key: d.id, name: d.name, builtin: true }))];
			this.put(
				$simple,
				...fold(list, SIMPLE_MAX, simpleAll, () => {
					simpleAll = !simpleAll;
					paintSimple();
				}),
			);
		};
		const paintFavs = () => {
			const list = this.shopFavs().filter(real);
			if (!list.length) return this.put($favs, el("div", { class: "am-dp-empty", text: "Tap the heart on a decoration in the shop to keep it here." }));
			this.put(
				$favs,
				...fold(list, FAVS_MAX, favsAll, () => {
					favsAll = !favsAll;
					paintFavs();
				}),
			);
		};
		const paintShop = () => {
			const data = cache()["browse:decoration"];
			if (!data) {
				if (shopErr) return this.put($shop, el("div", { class: "am-dp-empty", text: shopErr }));
				return this.put($shop, el("div", { class: "am-dp-g" }, ...Array.from({ length: 9 }, skTile)));
			}
			const list = (data.items || []).filter(real);
			if (!list.length && !shopMore) return this.put($shop, el("div", { class: "am-dp-empty", text: "Nothing in the shop yet." }));
			// every decoration is shown; while more pages are still loading, a row of skeletons waits at the end
			this.put($shop, el("div", { class: "am-dp-g" }, ...list.map(tile), ...(shopMore ? Array.from({ length: 3 }, skTile) : [])));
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

		// The shop list and your collection load in the background; the page is already usable.
		if (!mine()) {
			ensureMine()
				.then(() => {
					if (!alive()) return;
					paintFavs();
					paintShop();
					sync();
				})
				.catch(() => {
					mineBad = true;
					if (!alive()) return;
					paintFavs();
					paintShop();
				});
		}

		// The whole shop: the first page paints as soon as it arrives, the rest follow until the server says there is no more.
		(async () => {
			const base = "shop?sort=new&limit=60&kind=decoration";
			let d;
			try {
				d = await this.api(base, { cache: "no-store" });
			} catch (e) {
				shopMore = false;
				if (!alive() || cache()["browse:decoration"]) return;
				shopErr = /HTTP 404/.test(e.message) ? "Your server doesn't have the shop yet." : "Couldn't load the shop. Check your connection.";
				return paintShop();
			}
			const all = { ...d, items: [...(d.items || [])], more: !!d.more };
			this.shopCache = { ...(this.shopCache || {}), "browse:decoration": all };
			while (all.more) {
				if (!alive()) return;
				paintShop();
				sync();
				try {
					const n = await this.api(`${base}&offset=${all.items.length}`, { cache: "no-store" });
					const got = n.items || [];
					all.items.push(...got);
					all.more = !!n.more && got.length > 0;
				} catch {
					all.more = false; // keep what we have
				}
			}
			shopMore = false;
			if (!alive()) return;
			paintShop();
			sync();
		})();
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
