import { ls } from "../util.js";

// Where "back" goes from each page. "profile" is the profile sheet the pill lives on.
const UP = { main: "profile", shop: "profile", shopnew: "shop", shoptemplate: "shopnew", account: "main", accounts: "account", name: "account", appearance: "main", sounds: "main", translate: "main", translang: "translate" };
const TITLE = { main: "Settings", shop: "Shop", shopnew: "New decoration", shoptemplate: "Template", account: "Account", accounts: "Switch account", name: "Display name", appearance: "Appearance", sounds: "Sounds", translate: "Translation", translang: "Translate to" };

export class ProfileSettingsMethods {
	/* ---------- Shop / Settings pill and the settings pages ---------- */

	// The small floating pill at the bottom of your own profile, like Discord's.
	pfsDock() {
		const el = this.el.bind(this);
		const tab = (icon, label, go) => el("button", { class: "am-dk", onclick: go }, this.ico(icon, 22), el("span", { text: label }));
		return el("div", { class: "am-dockw" }, el("div", { class: "am-dock" }, tab("shop", "Shop", () => this.pfsOpen("shop")), tab("gear", "Settings", () => this.pfsOpen("main"))));
	}

	// Swap what the sheet shows with a push animation: the old page slides out a little, then the new one slides in.
	// dir is "fwd" (going deeper, new page comes from the right) or "back" (new page comes from the left).
	// A newer call cancels one that is still waiting, and nothing happens if the sheet was closed meanwhile.
	pfsSwap(dir, show) {
		const seq = (this.pfsSeq = (this.pfsSeq || 0) + 1);
		const $s = this.$sheet;
		const $cur = $s?.querySelector(".am-spg, .am-pf");
		if (!$cur || !$s.classList.contains("open")) return show();
		$cur.classList.add(dir === "fwd" ? "out-l" : "out-r");
		setTimeout(() => {
			if (seq === this.pfsSeq && $s.classList.contains("open")) show();
		}, 110);
	}

	pfsOpen(page = "main", dir = "fwd") {
		this.pfsSwap(dir, () => this.pfsShow(page, dir));
	}

	// Every settings page is the tall sheet again with new content, so moving between them feels like one place.
	pfsShow(page, dir) {
		const pages = {
			main: () => this.pfsMain(),
			account: () => this.pfsAccount(),
			accounts: () => this.pfsAccounts(),
			name: () => this.pfsName(),
			appearance: () => this.pfsAppearance(),
			sounds: () => this.pfsSounds(),
			translate: () => this.pfsTranslate(),
			translang: () => this.pfsTransLang(),
			shop: () => this.shopPage(),
			shopnew: () => this.shopCreate(),
			shoptemplate: () => this.shopTemplate(),
		};
		const key = pages[page] ? page : "main";
		const $pg = this.el("div", { class: `am-spg ${dir}` }, this.pfsHead(key), ...pages[key]());
		this.openSheet(true, "", [$pg]);
		this.$sheet?.querySelector(".am-sx")?.remove(); // the back arrow is the only way out here; the round X stays on the profile
		this.pfsPage = key; // openSheet clears this, so it is set after
	}

	// One step back: sub-pages go to their parent, the first page goes back to the profile. False when no page is open.
	pfsBack() {
		// The Avatar decoration page (opened from Edit profile) hands "back" to the editor that opened it.
		if (this.pfsPage === "decopick" && this.dpBack) {
			this.dpBack();
			return true;
		}
		const up = UP[this.pfsPage];
		if (!up) return false;
		if (up === "profile") {
			this.pfsSwap("back", () => {
				this.profile(this.me, true);
				this.$sheet?.querySelector(".am-pf")?.classList.add("am-spg", "back");
			});
		} else this.pfsOpen(up, "back");
		return true;
	}

	pfsHead(page) {
		return this.el("div", { class: "am-sth" }, this.el("button", { class: "am-btn", "aria-label": "Back", onclick: () => this.pfsBack() }, this.ico("back", 24)), this.el("h3", { text: TITLE[page] || "Settings" }));
	}

	pfsLabel(text) {
		return this.el("div", { class: "am-slbl", text });
	}

	pfsGroup(...rows) {
		return this.el("div", { class: "am-sgrp" }, ...rows);
	}

	pfsNote(text) {
		return this.el("div", { class: "am-snote", text });
	}

	// One row: optional icon, title, small text under it, a value on the right and an arrow when it opens something.
	pfsRow({ icon, title, sub, value, onclick }) {
		const el = this.el.bind(this);
		return el(
			"div",
			{ class: `am-sr${onclick ? " tap" : ""}`, ...(onclick ? { onclick } : {}) },
			icon ? el("span", { class: "ic" }, this.ico(icon, 20)) : null,
			el("div", { class: "tx" }, el("b", { text: title }), sub ? el("small", { text: sub }) : null),
			value ? el("span", { class: "vl", text: value }) : null,
			onclick ? this.ico("chev", 18) : null,
		);
	}

	pfsSwitch(title, sub, on, change) {
		const el = this.el.bind(this);
		const $sw = el("div", { class: `am-sw${on ? " on" : ""}` });
		let cur = on;
		return el(
			"div",
			{
				class: "am-sr tap",
				onclick: () => {
					cur = !cur;
					$sw.classList.toggle("on", cur);
					change(cur);
				},
			},
			el("div", { class: "tx" }, el("b", { text: title }), el("small", { text: sub })),
			$sw,
		);
	}

	pfsCached() {
		return ls.get(`am-prof:${Number(this.me.id)}`) || null;
	}

	/* ---------- pages ---------- */

	pfsMain() {
		const el = this.el.bind(this);
		const u = this.me;
		const edit = () => this.editProfile(this.pfsCached()?.user);
		return [
			el("div", { class: "am-sme", onclick: edit }, this.avatar(u, 52), el("div", { class: "tx" }, el("b", { text: u.name || "You" }), el("small", { text: "Edit profile" })), this.ico("chev", 18)),
			this.pfsLabel("User settings"),
			this.pfsGroup(
				this.pfsRow({ icon: "user", title: "Account", sub: "Display name, about me and sign-in", onclick: () => this.pfsOpen("account") }),
				this.pfsRow({ icon: "palette", title: "Appearance", sub: "Who can see your profile", onclick: () => this.pfsOpen("appearance") }),
				this.pfsRow({ icon: "bell", title: "Sounds", sub: "Sound styles, volume and previews", onclick: () => this.pfsOpen("sounds") }),
				this.pfsRow({ icon: "translate", title: "Translation", sub: "Language and auto-translate", onclick: () => this.pfsOpen("translate") }),
				this.pfsRow({ icon: "users", title: "My bots", sub: "Create and manage bots", onclick: () => this.botsList() }),
			),
		];
	}

	pfsAccount() {
		const u = this.me;
		const cached = this.pfsCached()?.user || {};
		const email = ls.get("cached-logged-in-user")?.email;
		const about = String(cached.about ?? ls.get("am-me", {})?.about ?? "").trim();
		const edit = () => this.editProfile(this.pfsCached()?.user);
		const status = [];
		if (cached.first_seen) status.push(this.pfsRow({ title: "Member since", value: new Date(cached.first_seen).toLocaleDateString([], { month: "short", year: "numeric" }) }));
		if (cached.visibility) status.push(this.pfsRow({ title: "Profile", value: cached.visibility === "private" ? "Private" : "Public", onclick: () => this.pfsOpen("appearance") }));
		return [
			this.pfsLabel("Account information"),
			this.pfsGroup(
				this.pfsRow({ title: "Display name", value: u.name || "", onclick: () => this.pfsOpen("name") }),
				this.pfsRow({ title: "About me", value: about || "Not set", onclick: edit }),
				this.pfsRow({ title: "Picture and banner", onclick: edit }),
				email ? this.pfsRow({ title: "Email", value: email }) : null,
			),
			email ? this.pfsNote("Only you can see your email. It's never shown to anyone else on Acode Messages.") : null,
			this.pfsLabel("How you sign in"),
			this.pfsGroup(
				this.pfsRow({ title: "Acode account", value: "Connected" }),
				this.pfsRow({ icon: "users", title: "Switch account", sub: "Saved accounts on this device", value: String(this.accList().length), onclick: () => this.pfsOpen("accounts") }),
			),
			this.pfsNote("You sign in with your Acode account, so your password and login are managed in Acode (Profile → Login)."),
			status.length ? this.pfsLabel("Account status") : null,
			status.length ? this.pfsGroup(...status) : null,
		];
	}

	pfsName() {
		const el = this.el.bind(this);
		const cur = this.me.name || "";
		const $in = el("input", { class: "am-inp", placeholder: "Display name", maxlength: "32", autocapitalize: "off" });
		$in.value = cur;
		const $err = el("div", { class: "am-ferr" });
		const $go = el("button", { class: "am-go", text: "Save" });
		$go.onclick = async () => {
			const name = $in.value.trim();
			if (name === cur) return this.pfsBack();
			$go.disabled = true;
			$go.textContent = "Saving…";
			$err.textContent = "";
			try {
				const { user: nu } = await this.api("me", { method: "POST", body: JSON.stringify({ name }) });
				this.applyMe(nu);
				this.paintHome();
				this.refreshHome();
				this.pfsOpen("account", "back");
			} catch (e) {
				$err.textContent = /HTTP 404/.test(e.message) ? "Your server doesn't support profile editing yet. Update acode-messages-server first." : e.message;
				$go.disabled = false;
				$go.textContent = "Save";
			}
		};
		$in.addEventListener("keydown", (e) => e.key === "Enter" && $go.click());
		return [el("div", { class: "am-fl", text: "Display name" }), $in, el("div", { class: "am-sub", style: "margin:4px 18px 0", text: "Leave empty to use your Acode account name." }), $err, $go];
	}

	// "Who can see your profile" lives here now (it used to be a card on the profile).
	pfsAppearance() {
		const el = this.el.bind(this);
		const id = Number(this.me.id);
		const $box = el("div");
		const paint = (data) => {
			const cur = data?.user?.visibility;
			if (!cur) {
				this.put($box, el("div", { class: "am-snote", text: "Profile privacy isn't available on your server yet." }));
				return;
			}
			const $err = el("div", { class: "am-ferr", style: "margin:8px 0 0" });
			const $pick = this.visPicker(cur, async (v) => {
				$err.textContent = "";
				try {
					await this.api("me", { method: "POST", body: JSON.stringify({ visibility: v }) });
					data.user.visibility = v;
					ls.set(`am-prof:${id}`, data);
				} catch (e) {
					$pick.set(data.user.visibility);
					$err.textContent = e.message;
				}
			});
			this.put($box, el("div", { class: "am-card" }, el("h4", { text: "Who can see your profile" }), $pick, $err));
		};
		const cached = this.pfsCached();
		if (cached?.user?.visibility) paint(cached);
		else {
			this.put($box, el("div", { class: "am-card" }, this.sk("60%", 14, 6), el("div", { style: "height:10px" }), this.sk("85%", 14, 6)));
			this.api(`profile?user=${id}`, { cache: "no-store" })
				.then((d) => {
					ls.set(`am-prof:${id}`, d);
					if (this.pfsPage === "appearance") paint(d);
				})
				.catch(() => {
					if (this.pfsPage === "appearance") paint(null);
				});
		}
		return [$box];
	}

	// Settings → Sounds: the two switches, a style for each sound (with a play button to hear it) and the volume.
	pfsSounds() {
		const el = this.el.bind(this);
		const s = this.settings;
		const save = () => this.appSettings.update();

		// Soft / Classic for one sound. Tapping a row picks it (and plays it); the round play button only plays it.
		const picker = (kind) => {
			const key = kind === "send" ? "sendSoundStyle" : "receiveSoundStyle";
			const rows = {};
			const paint = () => {
				const cur = this.soundStyle(kind);
				for (const id in rows) rows[id].classList.toggle("on", id === cur);
			};
			for (const [id, st] of Object.entries(this.soundStyles())) {
				const $play = el("button", { class: "am-btn am-sp-play", "aria-label": `Play ${st.name}` }, this.ico("play", 18));
				$play.onclick = (e) => {
					e.stopPropagation();
					this.previewSound(kind, id);
				};
				rows[id] = el(
					"div",
					{
						class: "am-sr tap am-snd",
						onclick: () => {
							s[key] = id;
							save();
							paint();
							this.previewSound(kind, id);
						},
					},
					el("span", { class: "am-sp-rd" }),
					el("div", { class: "tx" }, el("b", { text: st.name }), el("small", { text: st.sub })),
					$play,
				);
			}
			paint();
			return this.pfsGroup(...Object.values(rows));
		};

		// Volume: 10% – 200%, 100% is the normal level. Letting go plays the send sound so you can judge it.
		const $pct = el("span", { class: "vl", text: `${Math.round(this.soundVol() * 100)}%` });
		const $range = el("input", { type: "range", min: "0.1", max: "2", step: "0.1" });
		$range.value = String(this.soundVol());
		$range.addEventListener("input", () => {
			s.soundVolume = Number($range.value);
			$pct.textContent = `${Math.round(Number($range.value) * 100)}%`;
		});
		$range.addEventListener("change", () => {
			save();
			this.previewSound("send", this.soundStyle("send"));
		});
		const volume = el("div", { class: "am-sr am-sp-vol" }, el("div", { class: "tx" }, el("b", { text: "Volume" }), $range), $pct);

		return [
			this.pfsLabel("Chat sounds"),
			this.pfsGroup(
				this.pfsSwitch("Send sound", "Play a short sound when a message is sent.", s.sendSound !== false, (on) => {
					s.sendSound = on;
					save();
					if (on) this.playSendSound();
				}),
				this.pfsSwitch("Receive sound", "Play a soft sound when someone else's message arrives in the chat you have open.", s.receiveSound !== false, (on) => {
					s.receiveSound = on;
					save();
					if (on) {
						this.rxAt = 0;
						this.primeSound();
						setTimeout(() => this.playReceiveSound(), 150); // the audio needs a moment to wake up after the tap
					}
				}),
			),
			this.pfsLabel("Send sound"),
			picker("send"),
			this.pfsLabel("Receive sound"),
			picker("receive"),
			this.pfsLabel("Volume"),
			this.pfsGroup(volume),
			this.pfsNote("Tap a sound to choose it and hear it, or tap the play button to just listen. Soft is the default; Classic is the original pair of sounds."),
		];
	}
}
